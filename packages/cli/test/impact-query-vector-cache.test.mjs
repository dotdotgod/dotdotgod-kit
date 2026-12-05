import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { constants, copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { computeGraphImpact } from '../src/commands/graph.mjs';
import { buildVectorIndex } from '../src/commands/query.mjs';
import { ImpactRuntimeCache } from '../src/impact/runtime-cache.mjs';
import { buildVectorImpactOverlay } from '../src/impact/vector-overlay.mjs';
import { resolveEmbedder } from '../src/query/embedder.mjs';
import { importTransformers } from '../src/query/embedding-runtime.mjs';
import { embeddingProfileIdentity } from '../src/query/embedding-config.mjs';
import { profileFingerprint } from '../src/query/store.mjs';

const canary = 'private-seed-body-555de66f';
const precisionVector = [Math.sqrt(1 - 0.12345678901234 ** 2), 0.12345678901234];

function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'ddg-seed-vectors-')));
  const runtimeCache = new ImpactRuntimeCache();
  t.after(() => { runtimeCache.clear(); rmSync(root, { recursive: true, force: true }); });
  return { root, runtimeCache };
}

async function loopback(t, reply) {
  const calls = [];
  const provider = createServer(async (req, res) => {
    const parts = [];
    for await (const part of req) parts.push(part);
    const { input, model } = JSON.parse(Buffer.concat(parts));
    const call = { paths: input.map((text) => /Path: ([^\n]+)/.exec(text)?.[1]), model, url: req.url };
    calls.push(call);
    const embeddings = await reply(input, call);
    res.end(JSON.stringify(req.url.endsWith('/embeddings') ? { data: embeddings.map((embedding, index) => ({ embedding, index })) } : { embeddings }));
  });
  await new Promise((resolve) => provider.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => { provider.close(resolve); provider.closeAllConnections(); }));
  return { calls, profile: { provider: 'ollama', model: 'fixture', baseUrl: `http://127.0.0.1:${provider.address().port}`,
    inputFormat: { queryPrefix: 'Q|', documentPrefix: 'D|' } } };
}

function snapshot(root, name = '.dotdotgod') {
  const dir = join(root, name);
  return readdirSync(dir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
    .map(({ parentPath, name: file }) => readFileSync(join(parentPath, file)));
}

test('real loopback: independent seed reuse survives M2 misses, preserves ranking and retains no source', async (t) => {
  const { root, runtimeCache } = fixture(t);
  const { calls, profile } = await loopback(t, async (input) => input.map((text) =>
    text.startsWith('Q|') && !text.includes('edited') && !text.includes('Path: C.js') ? precisionVector : [0, 1]));
  mkdirSync(join(root, 'docs'));
  writeFileSync(join(root, 'dotdotgod.config.json'), JSON.stringify({ embedding: profile, indexing: { watch: false } }));
  writeFileSync(join(root, 'docs/A.md'), '# A\n\n[Unresolved](../missing.md)\n');
  writeFileSync(join(root, 'docs/B.md'), '# B\n');
  for (const file of 'ABCDEFU') writeFileSync(join(root, `${file}.js`), `// ${file === 'A' ? canary : file}\n`);
  await buildVectorIndex(root, { profile, embed: async (texts) => texts.map((text) => text.includes('docs/A.md') ? [1, 0] : [0, 1]) });
  const logs = ['log', 'warn', 'error'].map((name) => t.mock.method(console, name, () => {}));
  const responses = [];
  const run = (paths, cache) => computeGraphImpact(root, paths, { json: true, runtimeCache: cache });
  const check = async (seeds, misses) => {
    const paths = [...seeds].map((seed) => `${seed}.js`);
    const first = calls.length;
    const cached = await run(paths, runtimeCache);
    assert.deepEqual(calls.slice(first).map(({ paths }) => paths), misses.length ? [misses] : []);
    const cold = await run(paths);
    assert.deepEqual(calls.slice(-1)[0].paths, paths);
    assert.equal(cached.impact.semantic.status, 'available');
    assert.deepEqual(cached.impact, cold.impact, 'scores, ordering, diagnostics and warnings agree');
    responses.push(cached, cold);
  };
  await check('ABCDE', ['A.js', 'B.js', 'C.js', 'D.js', 'E.js']);
  await check('BCDEF', ['F.js']);
  await check('EDCBA', []);
  const previousGeneration = runtimeCache.root(root).index.generation;
  writeFileSync(join(root, 'U.js'), '// unrelated edit\n');
  await check('ABCDE', []);
  assert.notEqual(runtimeCache.root(root).index.generation, previousGeneration);
  writeFileSync(join(root, 'B.js'), '// edited seed\n');
  await check('ABCDE', ['B.js']);
  assert(calls.every(({ paths }) => paths.every(Boolean)), 'no document inputs reached the loopback provider');

  const { queryVectors } = runtimeCache.root(root);
  const fp = profileFingerprint(embeddingProfileIdentity(profile));
  const digest = createHash('sha256').update(`impact-seed-vec-v1\0${root}\0${fp}\0${2}\0Path: A.js\n\nText:\n// ${canary}\n`).digest('hex');
  const entry = queryVectors.get(digest);
  assert.deepEqual(Object.keys(entry).sort(), ['byteLength', 'expiresAt', 'vector']);
  assert(entry.vector instanceof Float64Array);
  assert.equal(entry.byteLength, 16);
  const normalized = precisionVector.map((component) => component / Math.sqrt(precisionVector[0] ** 2 + precisionVector[1] ** 2));
  assert.deepEqual([...entry.vector], normalized);
  for (const key of queryVectors.keys()) assert.match(key, /^[a-f\d]{64}$/);
  for (const value of [[...queryVectors], responses, logs.map((log) => log.mock.calls)]) assert(!JSON.stringify(value).includes(canary));
  const fingerprints = [canary, digest, ...normalized.map(String)];
  for (const component of normalized) {
    const recognizable = Buffer.alloc(8);
    recognizable.writeDoubleLE(component);
    fingerprints.push(recognizable, Buffer.from(recognizable).reverse());
  }
  for (const bytes of [...snapshot(root), Buffer.from(JSON.stringify([responses, logs.map((log) => log.mock.calls)]))]) {
    for (const fingerprint of fingerprints) assert(!bytes.includes(fingerprint));
    assert(!bytes.includes('queryCacheHits'));
  }

  for (const alias of ['alias.js', 'secret.js', './A.js', join(root, 'A.js'), '../' + root.split('/').at(-1) + '/A.js']) {
    if (alias === 'alias.js' || alias === 'secret.js') symlinkSync('A.js', join(root, alias));
    const first = calls.length;
    await run(['A.js', alias, 'B.js'], runtimeCache);
    assert.deepEqual(calls.slice(first).map(({ paths }) => paths), [['A.js']], `bypass every original spelling: ${alias}`);
    assert.equal(queryVectors.get(digest), entry, 'neither read nor write the aliased entry');
  }
});

const emptyIndex = { graph: { nodes: [], edges: [] } };

function preparedCorpus(profile, vector = [1, 0]) {
  return { status: 'ready', profile, corpus: { manifest: { dimensions: vector.length },
    chunks: [{ path: 'docs/target.md', id: 'target' }], vectors: Float32Array.from(vector) } };
}

test('identity is composed input plus provider/model/endpoint/prefix/dimensions/root, not corpus or ranking settings', async (t) => {
  const reply = (input) => input.map(() => [0, 1]);
  const { profile, calls } = await loopback(t, reply);
  const endpoint = await loopback(t, reply);
  const { root, runtimeCache } = fixture(t);
  const otherRoot = join(root, 'other');
  mkdirSync(otherRoot);
  const seed = 'a.js';
  for (const base of [root, otherRoot]) writeFileSync(join(base, seed), 'source');
  const graph = (title) => ({ graph: { nodes: [{ id: 'target', title }], edges: [{ source: `file:${seed}`, target: 'target', relation: 'depends_on' }] } });
  const run = (index = emptyIndex, corpus = preparedCorpus(profile), base = root, cache = runtimeCache) =>
    buildVectorImpactOverlay(base, index, [seed], { preparedCorpus: corpus, runtimeCache: cache });
  const miss = async (...args) => {
    const first = calls.length + endpoint.calls.length;
    const result = await run(...args);
    assert.equal(result.status, 'available');
    assert.equal(result.queryCacheMisses, 1);
    assert.equal(calls.length + endpoint.calls.length, first + 1);
    return result;
  };
  await miss();
  for (const variant of [{ provider: 'openai-compatible' }, { model: 'other' }, { baseUrl: endpoint.profile.baseUrl },
    { inputFormat: { ...profile.inputFormat, queryPrefix: 'different|' } }]) await miss(emptyIndex, preparedCorpus({ ...profile, ...variant }));
  assert.equal(calls.find(({ url }) => url.endsWith('/embeddings')).model, 'fixture');
  await miss(emptyIndex, preparedCorpus(profile), otherRoot);
  const changedGraph = graph('edited dependency metadata');
  await miss(changedGraph);
  assert.equal((await run(changedGraph)).queryCacheHits, 1);
  const graphForDimensions = graph('three-dimensions');
  // Before the provider switches dimensions, the same profile text still produces a 2-d vector.
  const dimensionProvider = await loopback(t, (input) => input.map(() => vector));
  let vector = [0, 1];
  const dimensionRun = () => run(graphForDimensions, preparedCorpus(dimensionProvider.profile, vector));
  assert.equal((await dimensionRun()).queryCacheMisses, 1);
  vector = [0, 1, 0];
  assert.equal((await dimensionRun()).queryCacheMisses, 1);
  assert.equal((await dimensionRun()).queryCacheHits, 1);
  assert.equal(dimensionProvider.calls.length, 2);

  const changedCorpus = preparedCorpus(profile, [0, 1]);
  changedCorpus.corpus.chunks.push({ path: 'docs/other.md', id: 'other' });
  changedCorpus.corpus.vectors = Float32Array.of(0, 1, 0.6, 0.8);
  const ranking = (threshold, topKPerFile) => ({ ...changedGraph, memoryConfig: { impactRanking: { semantic: { threshold, topKPerFile } } } });
  for (const [threshold, topK, count] of [[0.5, 2, 2], [0.9, 2, 1], [0.5, 1, 1]]) {
    const index = ranking(threshold, topK);
    const first = calls.length;
    const warm = await run(index, changedCorpus);
    assert.equal(warm.queryCacheHits, 1);
    assert.equal(warm.edges.length, count);
    assert.equal(calls.length, first);
    assert.deepEqual(warm.edges, (await run(index, changedCorpus, root, null)).edges);
  }
  writeFileSync(join(root, seed), '\0binary');
  const metadataOnly = await miss(changedGraph, changedCorpus);
  assert.deepEqual(metadataOnly.edges, (await run(changedGraph, changedCorpus, root, null)).edges);
  writeFileSync(join(root, seed), Buffer.alloc(64 * 1024 + 1, 'a'));
  assert.equal((await run(changedGraph, changedCorpus)).queryCacheHits, 1, 'identical metadata-only profile');
  symlinkSync(join(otherRoot, seed), join(root, 'alias.js'));
  const escape = await buildVectorImpactOverlay(root, emptyIndex, ['alias.js'], { preparedCorpus: changedCorpus, runtimeCache });
  assert.equal(escape.queryCacheMisses, 1);
  assert.equal((await buildVectorImpactOverlay(root, emptyIndex, ['alias.js'], { preparedCorpus: changedCorpus, runtimeCache })).queryCacheHits, 0);
  rmSync(join(root, 'alias.js'));
  symlinkSync(join(otherRoot, 'missing.js'), join(root, 'alias.js'));
  const dangling = () => buildVectorImpactOverlay(root, emptyIndex, ['alias.js'], { preparedCorpus: changedCorpus, runtimeCache });
  assert.equal((await dangling()).queryCacheMisses, 1);
  assert.equal((await dangling()).queryCacheHits, 0);
});

function controlledClock() {
  let now = 0;
  const timers = new Set();
  return { timers, now: () => now,
    setTimeout(fn, delay) {
      const timer = { at: now + delay, fn, unref() { this.unrefed = true; } };
      timers.add(timer);
      return timer;
    },
    clearTimeout(timer) { timers.delete(timer); },
    advance(ms) {
      now += ms;
      for (const timer of timers) if (timer.at <= now) { timers.delete(timer); timer.fn(); }
    },
  };
}

test('root LRU, per-vector and total-byte limits, and active idle expiry', (t) => {
  const { root } = fixture(t);
  const clock = controlledClock();
  const cache = new ImpactRuntimeCache(clock);
  t.after(() => cache.clear());
  const state = cache.root(root);
  const add = (key, dimensions = 2) => {
    const vector = new Float64Array(dimensions);
    vector[0] = 1;
    cache.retainQueryVector(state, state.lifecycleToken, String(key), vector);
  };
  for (let i = 0; i < 128; i += 1) add(i);
  assert(cache.lookupQueryVector(state, '0', 2));
  add(128);
  assert.equal(state.queryVectors.size, 128);
  assert.equal(state.queryVectorBytes, 128 * 16);
  assert(state.queryVectors.has('0'));
  assert(!state.queryVectors.has('1'));
  add('oversize', 8193);
  assert(!state.queryVectors.has('oversize'));
  for (let i = 0; i < 33; i += 1) add(`large-${i}`, 8192);
  assert.equal(state.queryVectors.size, 32);
  assert.equal(state.queryVectorBytes, 2 * 1024 * 1024);
  assert(!state.queryVectors.has('large-0'));
  assert.equal(clock.timers.size, 1);
  assert([...clock.timers].every(({ unrefed }) => unrefed));
  clock.advance(899_999);
  assert(cache.lookupQueryVector(state, 'large-1', 8192));
  clock.advance(1);
  assert.deepEqual([...state.queryVectors.keys()], ['large-1']);
  assert.equal(state.queryVectorBytes, 64 * 1024);
  clock.advance(899_999);
  assert.equal(state.queryVectors.size, 0, 'idle timer removed last entry without another lookup');
  assert.equal(state.queryVectorBytes, 0);
  assert.equal(clock.timers.size, 0);

  add('evicted');
  state.reports.set('test', {});
  state.anchors.set('test', {});
  const token = state.lifecycleToken;
  for (const name of ['other', 'third']) {
    const path = join(root, name);
    mkdirSync(path);
    cache.root(path);
  }
  assert.equal(clock.timers.size, 0);
  assert.equal(state.queryVectorBytes, 0);
  for (const map of [state.queryVectors, state.reports, state.anchors]) assert.equal(map.size, 0);
  assert.notEqual(cache.root(root), state);
  cache.retainQueryVector(state, token, 'late', Float64Array.of(1, 0));
  assert.equal(clock.timers.size, 0);
});

test('mixed batches restore positions even for oversized vectors, invalid or aborted batches never insert, and clear revokes late writes', { timeout: 5000 }, async (t) => {
  const { root, runtimeCache } = fixture(t);
  for (const name of ['A.js', 'B.js']) writeFileSync(join(root, name), name);
  let sent;
  const { profile, calls } = await loopback(t, (input) => sent(input));
  const opts = { runtimeCache, preparedCorpus: preparedCorpus(profile) };
  const run = (paths = ['A.js', 'B.js'], options = {}) => buildVectorImpactOverlay(root, emptyIndex, paths, { ...opts, ...options });
  sent = (input) => input.map(() => [1, 0]);
  await run(['A.js']);
  const state = runtimeCache.root(root);
  sent = (input) => input.map((text) => text.includes('A.js') ? [1, 0] : [1, 0, 0]);
  const invalid = await run(['./A.js', 'B.js', 'A.js']);
  assert.equal(invalid.status, 'unavailable');
  assert.equal(invalid.cacheable, false);
  assert.deepEqual(invalid.edges, []);
  assert.equal(state.queryVectors.size, 1);
  assert.deepEqual(calls.at(-1).paths, ['A.js', 'B.js']);

  const vector = Array(8193).fill(0);
  vector[0] = 1;
  sent = (input) => input.map(() => vector);
  const oversized = await run(['A.js', 'B.js'], { preparedCorpus: preparedCorpus(profile, vector) });
  assert.deepEqual(oversized.edges.map(({ source, score }) => [source, score]), [['file:A.js', 1], ['file:B.js', 1]]);
  assert.equal(state.queryVectors.size, 1);

  for (const abort of [true, false]) {
    const received = Promise.withResolvers();
    const release = Promise.withResolvers();
    t.after(release.resolve);
    sent = async (input) => {
      received.resolve();
      await release.promise;
      return input.map(() => [1, 0]);
    };
    const controller = new AbortController();
    const request = run(['B.js', 'A.js'], { signal: controller.signal });
    const result = abort ? assert.rejects(request, { name: 'AbortError' }) : request;
    await received.promise;
    assert.deepEqual(calls.at(-1).paths, ['B.js']);
    if (abort) controller.abort();
    else {
      const timer = state.queryVectorTimer.handle;
      runtimeCache.clear();
      assert.equal(state.queryVectorTimer, undefined);
      assert.equal(timer.hasRef(), false);
      assert.equal(state.queryVectorBytes, 0);
      assert.notEqual(runtimeCache.root(root), state);
    }
    release.resolve();
    const report = await result;
    if (abort) assert.equal(state.queryVectors.size, 1);
    else {
      assert.deepEqual(report.edges.map(({ source }) => source), ['file:B.js', 'file:A.js']);
      assert.equal(state.queryVectors.size, 0);
      assert.equal(runtimeCache.root(root).queryVectors.size, 0);
    }
  }
});

const offlineModel = process.env.DDG_TEST_ONNX_MODEL;
test('offline local ONNX: reordered and overlapping seeds match bypassed exact scoring', {
  skip: !offlineModel && 'set DDG_TEST_ONNX_MODEL to an existing Transformers.js model directory', timeout: 60_000,
}, async (t) => {
  const { root, runtimeCache } = fixture(t);
  const { env } = await importTransformers();
  const { allowRemoteModels, useFSCache } = env;
  env.allowRemoteModels = false;
  env.useFSCache = false;
  t.after(() => Object.assign(env, { allowRemoteModels, useFSCache }));
  const model = join(root, 'model');
  mkdirSync(join(model, 'onnx'), { recursive: true });
  for (const file of ['config.json', 'tokenizer.json', 'tokenizer_config.json', 'onnx/model.onnx']) {
    copyFileSync(join(offlineModel, file), join(model, file), constants.COPYFILE_FICLONE);
  }
  const profile = { provider: 'local', model };
  const { embed } = await resolveEmbedder(root, { profile });
  const [doc] = await embed(['## Graph impact // changed files, documents and imports'], 'document');
  const prepared = preparedCorpus(profile, doc);
  for (const seed of ['A.js', 'B.js', 'C.js']) writeFileSync(join(root, seed), '// Graph impact: relationships to changed documents and imports');
  const index = { ...emptyIndex, memoryConfig: { impactRanking: { semantic: { threshold: -1 } } } };
  const run = (paths, cache) => buildVectorImpactOverlay(root, index, paths, { preparedCorpus: prepared, runtimeCache: cache });
  for (const [paths, misses] of [[['A.js', 'B.js'], 2], [['B.js', 'C.js'], 1], [['C.js', 'B.js'], 0]]) {
    const warm = await run(paths, runtimeCache);
    assert.equal(warm.status, 'available');
    assert.equal(warm.queryCacheMisses, misses);
    assert.equal(warm.queryCacheHits, paths.length - misses);
    assert.equal(warm.edges.length, paths.length);
    assert.deepEqual(warm.edges, (await run(paths)).edges);
  }
});
