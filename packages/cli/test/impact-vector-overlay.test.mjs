import assert from 'node:assert/strict';
import fs, { mkdtempSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { computeGraphImpact } from '../src/commands/graph.mjs';
import { projectImpact } from '../src/context/project.mjs';
import { buildVectorIndex } from '../src/commands/query.mjs';
import { readFreshIndex } from '../src/index/cache.mjs';
import { ImpactRuntimeCache } from '../src/impact/runtime-cache.mjs';
import { buildVectorImpactOverlay, prepareVectorImpactCorpus as prepare } from '../src/impact/vector-overlay.mjs';
import { chunkMarkdown } from '../src/query/chunks.mjs';
import { embeddingProfileIdentity } from '../src/query/embedding-config.mjs';
import { profileFingerprint } from '../src/query/store.mjs';
import { indexPath, openReadOnly, openWriter } from '../src/storage/index-store.mjs';

const profile = { provider: 'local', model: 'fixture', inputFormat: { queryPrefix: 'Q|', documentPrefix: 'D|' } };
const fp = profileFingerprint(embeddingProfileIdentity(profile));
const seed = 'src/a.mjs';
const canary = 'request-only-canary-07aee30d';
const unit = [1, 0];
const orthogonal = [0, 1];
const index = (root) => readFreshIndex(root).index;
const build = (root, graph, options, seeds = [seed]) => buildVectorImpactOverlay(root, graph, seeds, options);
const query = async (texts) => texts.map(() => unit);

function fixture(t, docs = { 'A.md': '# A\n\nalpha\n', 'B.md': '# B\n\nbeta\n' }) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'ddg-impact-vector-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'docs'));
  mkdirSync(join(root, 'src'));
  for (const [name, text] of Object.entries(docs)) writeFileSync(join(root, 'docs', name), text);
  writeFileSync(join(root, seed), `// ${canary}\n`);
  writeFileSync(join(root, 'src/b.mjs'), '// second seed\n');
  writeFileSync(join(root, 'dotdotgod.config.json'), JSON.stringify({ embedding: profile }));
  return root;
}

function files(root) {
  return readdirSync(root, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
    .map(({ parentPath, name }) => join(parentPath, name)).sort();
}

function countEmbed() {
  let count = 0;
  return { get count() { return count; }, embed() { count += 1; return [unit]; } };
}

test('D1: cold configured CLI returns structural results; injected embed does not build either', async (t) => {
  const root = fixture(t);
  writeFileSync(join(root, 'docs/B.md'), '# B\n\n[Source](../src/a.mjs)\n');
  const fresh = index(root);
  const before = files(root);
  const calls = countEmbed();
  const cold = prepare(root, fresh, { embed: calls.embed, profile });
  assert.equal(cold.status, 'unavailable');
  assert.equal(cold.cacheable, false);
  assert.equal((await build(root, fresh, { profile, embed: calls.embed })).status, 'unavailable');
  const result = await computeGraphImpact(root, [seed], { json: true });
  assert.equal(result.impact.semantic.status, 'unavailable');
  assert(result.impact.semantic.diagnostics.reason);
  assert(result.related.some(({ id }) => id === 'file:docs/B.md'));
  assert.match((await projectImpact({ root, paths: [seed] })).summary, /docs\/B\.md/);
  assert.equal(calls.count, 0);
  assert.deepEqual(files(root), before);
});

test('one read-only snapshot closes before a single batched query; exact per-file maxima and ties', async (t) => {
  const root = fixture(t, { 'A.md': '# A\n\nlow\n\n## T1\n\none\n\n## T2\n\ntwo\n', 'B.md': '# B\n\nB\n', 'C.md': '# C\n\nC\n' });
  const prepared = await buildVectorIndex(root, { profile, embed: async (texts) => texts.map((text) => text.includes('low') ? [0.6, 0.8] : unit) });
  const winningId = prepared.chunks.filter(({ path, heading }) => path === 'docs/A.md' && heading !== 'A').map(({ id }) => id).sort()[0];
  const fresh = index(root);
  const before = files(join(root, '.dotdotgod')).map((path) => [path, readFileSync(path)]);
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
  const opens = [];
  const closes = [];
  const originalExec = DatabaseSync.prototype.exec;
  const originalClose = DatabaseSync.prototype.close;
  t.mock.method(DatabaseSync.prototype, 'exec', function (sql) {
    opens.push(sql);
    return originalExec.call(this, sql);
  });
  t.mock.method(DatabaseSync.prototype, 'close', function () {
    closes.push(this);
    return originalClose.call(this);
  });
  const log = t.mock.method(console, 'log', () => {});
  const warn = t.mock.method(console, 'warn', () => {});
  const errorLog = t.mock.method(console, 'error', () => {});
  const batches = [];
  const options = { profile, embed: async (texts) => {
    batches.push(texts);
    assert.deepEqual(opens, ['PRAGMA busy_timeout=0; BEGIN']);
    assert.equal(closes.length, 1, 'reader closed before the embedder runs');
    await Promise.resolve();
    return [unit, orthogonal];
  } };
  const state = prepare(root, fresh, options);
  assert(state.cacheable && state.vectorToken && state.dbInstance);
  assert.equal(batches.length, 0);
  const result = await build(root, fresh, { ...options, preparedCorpus: state }, ['./src/a.mjs', seed, 'src/b.mjs']);
  assert.equal(result.vectorToken, state.vectorToken);
  assert.equal(result.status, 'available');
  const { corpusChunks, embedded, reused } = JSON.parse(JSON.stringify(result.diagnostics));
  // A contributes three sections; B and C contribute one each.
  assert.deepEqual({ corpusChunks, embedded, reused }, { corpusChunks: 5, embedded: 0, reused: 5 });
  assert.equal(batches.length, 1);
  assert.deepEqual(batches[0].map((text) => text.split('\n')[0]), ['Q|Path: src/a.mjs', 'Q|Path: src/b.mjs']);
  assert(batches[0][0].includes(canary));
  assert.deepEqual(result.edges.map(({ source, target, score, weight }) => [source, target, score, weight]), [
    ['file:src/a.mjs', 'file:docs/A.md', 1, 2], ['file:src/a.mjs', 'file:docs/B.md', 1, 2], ['file:src/a.mjs', 'file:docs/C.md', 1, 2],
    ['file:src/b.mjs', 'file:docs/A.md', 0.8, 2 * Math.fround(0.8)],
  ]);
  assert.equal(result.edges[0].chunkId, winningId);
  assert.deepEqual(files(join(root, '.dotdotgod')).map((path) => [path, readFileSync(path)]), before);
  for (const [, bytes] of before) assert(!bytes.includes(canary));
  for (const value of [result, state, log.mock.calls, warn.mock.calls, errorLog.mock.calls]) assert(!JSON.stringify(value).includes(canary));
});

test('live SHA excludes a same-size backdated edit from indexed and unindexed docs; deletion and policy apply immediately', async (t) => {
  const root = fixture(t);
  await buildVectorIndex(root, { profile, embed: query });
  const first = prepare(root, index(root), { profile });
  const a = join(root, 'docs/A.md');
  const time = 1_700_000_000;
  utimesSync(a, time, time);
  index(root);
  const stamp = statSync(a, { bigint: true });
  writeFileSync(a, '# A\n\nALPHA\n');
  utimesSync(a, time, time);
  assert.equal(statSync(a, { bigint: true }).size, stamp.size);
  assert.equal(statSync(a, { bigint: true }).mtimeNs, stamp.mtimeNs);
  const current = index(root);
  const opts = { profile, embed: query, cachedCorpus: first.corpus };
  const read = fs.readFileSync;
  const reads = t.mock.method(fs, 'readFileSync', (file, ...args) => read(file, ...args));
  const docReads = () => reads.mock.calls.filter(({ arguments: [file] }) => String(file).startsWith(join(root, 'docs') + '/')).length;
  syncBuiltinESMExports();
  let indexed;
  let unindexed;
  try {
    indexed = await build(root, current, opts);
    assert.equal(docReads(), 0, 'use verified index.files hashes without rereading docs');
    unindexed = await build(root, { ...current, files: [] }, opts);
    assert.equal(docReads(), 2, 'hash live bytes for docs absent from the index');
  } finally {
    reads.mock.restore();
    syncBuiltinESMExports();
  }
  for (const result of [indexed, unindexed]) {
    assert.notEqual(result.vectorToken, first.vectorToken);
    assert.deepEqual(result.edges.map(({ target }) => target), ['file:docs/B.md']);
  }
  writeFileSync(join(root, 'dotdotgod.config.json'), JSON.stringify({ embedding: profile, load: { documentationSummary: { exclude: ['docs/B.md'] } } }));
  const excluded = prepare(root, index(root), { profile });
  assert.equal(excluded.status, 'unavailable');
  assert(excluded.cacheable);
  assert.match(excluded.vectorToken, /^not-ready:/);
  rmSync(a);
  const removed = prepare(root, index(root), { profile });
  assert.equal(removed.status, 'unavailable');
  assert.notEqual(removed.vectorToken, excluded.vectorToken);
  // Even matching in-root bytes must not restore a vector through a symlink.
  writeFileSync(join(root, 'outside.md'), '# A\n\nalpha\n');
  symlinkSync(join(root, 'outside.md'), a);
  assert.equal(prepare(root, index(root), { profile }).status, 'unavailable');
});

test('instance identity defeats same-profile/count/content/row-ID SQLite replacement and permits slab reuse otherwise', async (t) => {
  const root = fixture(t);
  const opts = { profile, embed: query };
  const fresh = index(root);
  const missing = prepare(root, fresh, opts);
  assert.equal(missing.cacheable, false);
  const seedStore = (winner) => buildVectorIndex(root, { profile, embed: async (texts) => texts.map((text) => text.includes(`docs/${winner}.md`) ? unit : orthogonal) });
  const rows = () => {
    const store = openReadOnly(root);
    try { return store.sql('SELECT id,profile_fp,fingerprint FROM vectors ORDER BY id').all(); }
    finally { store.close(); }
  };
  await seedStore('A');
  const before = rows();
  const first = prepare(root, fresh, opts);
  assert.notEqual(first.vectorToken, missing.vectorToken);
  assert.equal(prepare(root, fresh, { ...opts, cachedCorpus: first.corpus }).corpus, first.corpus);
  assert.equal((await build(root, fresh, { ...opts, preparedCorpus: first })).edges[0].target, 'file:docs/A.md');
  rmSync(indexPath(root));
  await seedStore('B');
  assert.deepEqual(rows(), before);
  const replacement = prepare(root, fresh, { ...opts, cachedCorpus: first.corpus });
  assert.notEqual(replacement.dbInstance, first.dbInstance);
  assert.notEqual(replacement.vectorToken, first.vectorToken);
  assert.notEqual(replacement.corpus, first.corpus);
  const warm = await build(root, fresh, { ...opts, preparedCorpus: replacement });
  assert.equal(warm.edges[0].target, 'file:docs/B.md');
  assert.deepEqual(warm, await build(root, fresh, opts));
  const store = openWriter(root);
  store.sql("DELETE FROM meta WHERE key='instance'").run();
  store.close();
  const anonymous = prepare(root, fresh, { ...opts, cachedCorpus: replacement.corpus });
  assert.equal(anonymous.status, 'ready');
  assert.equal(anonymous.cacheable, false);
  assert.equal(anonymous.vectorToken, undefined);
  assert.notEqual(anonymous.corpus, replacement.corpus);
});

test('legacy live chunk matches bypass both cache tiers; existing SQLite precludes legacy fallback', async (t) => {
  const root = fixture(t);
  const fresh = index(root);
  const directory = join(root, '.dotdotgod/vectors');
  mkdirSync(directory);
  const save = (winner) => writeFileSync(join(directory, 'snapshots.json'), JSON.stringify({ schema: 1, profile: fp, dimensions: 2,
    docs: ['A', 'B'].map((name) => {
      const path = `docs/${name}.md`;
      return { chunk: chunkMarkdown(path, readFileSync(join(root, path), 'utf8'))[0], vector: name === winner ? unit : orthogonal };
    }) }));
  let saved;
  for (const winner of ['A', 'B']) {
    save(winner);
    const snapshot = prepare(root, fresh, { profile, cachedCorpus: saved });
    assert.equal(snapshot.cacheable, false);
    assert.equal(snapshot.vectorToken, undefined);
    assert.notEqual(snapshot.corpus, saved);
    assert.equal((await build(root, fresh, { profile, embed: query, preparedCorpus: snapshot })).edges[0].target, `file:docs/${winner}.md`);
    saved = snapshot.corpus;
  }
  writeFileSync(join(root, 'docs/B.md'), '# B\n\nnew text\n');
  const batches = [];
  const result = await build(root, index(root), { profile, embed: async (texts) => {
    batches.push(texts);
    return query(texts);
  } });
  assert.deepEqual(batches.map((texts) => texts.map((text) => text.split('\n')[0])), [['Q|Path: src/a.mjs']]);
  assert.equal(result.status, 'available');
  assert.equal(result.edges.length, 0);
  const { corpusChunks, embedded, reused } = JSON.parse(JSON.stringify(result.diagnostics));
  // Only A's single chunk still matches the snapshot after B changed.
  assert.deepEqual({ corpusChunks, embedded, reused }, { corpusChunks: 1, embedded: 0, reused: 1 });
  writeFileSync(indexPath(root), '');
  assert.equal(prepare(root, fresh, { profile }).status, 'unavailable');
});

test('only committed docs of the selected profile are usable; no matches means no inference', async (t) => {
  const root = fixture(t);
  await buildVectorIndex(root, { profile, embed: query });
  const store = openWriter(root);
  store.transaction(() => {
    store.sql("INSERT INTO pending_corpora SELECT profile_fp,corpus,fingerprint FROM corpus_fingerprints WHERE corpus='docs'").run();
    store.commitCorpus(fp, 'docs', []);
  });
  store.close();
  const fresh = index(root);
  const calls = countEmbed();
  const opts = { profile, embed: calls.embed };
  const report = await build(root, fresh, opts);
  assert.equal(report.status, 'unavailable');
  assert.equal(report.cacheable, true);
  assert.match(report.vectorToken, /^not-ready:/);
  assert.equal(calls.count, 0);
  await buildVectorIndex(root, { profile, embed: query });
  assert.notEqual(prepare(root, fresh, opts).vectorToken, report.vectorToken);
  const wrongProfile = await build(root, fresh, { ...opts, profile: { ...profile, model: 'other' } });
  assert.equal(wrongProfile.status, 'unavailable');
  assert.equal(calls.count, 0);
});

test('bad batch/cardinality/dimensions/norm and echoed provider errors bypass caches and recover', async (t) => {
  const root = fixture(t);
  await buildVectorIndex(root, { profile, embed: query });
  const fresh = index(root);
  for (const response of [[unit], [unit, [1]], [unit, [NaN, 0]], [unit, [0.2, 0]], Array(2)]) {
    const result = await build(root, fresh, { profile, embed: async () => response }, [seed, 'src/b.mjs']);
    assert.equal(result.status, 'unavailable');
    assert.equal(result.cacheable, false);
    assert.deepEqual(result.edges, []);
  }
  const failure = await build(root, fresh, { profile, embed: async ([text]) => { throw new Error(text); } });
  assert.equal(failure.status, 'unavailable');
  assert.equal(failure.cacheable, false);
  assert(!JSON.stringify(failure).includes(canary));
  assert.equal((await build(root, fresh, { profile, embed: query })).status, 'available');
});

test('abort before and during inference rejects instead of returning a cacheable or structural success', { timeout: 3000 }, async (t) => {
  const root = fixture(t);
  await buildVectorIndex(root, { profile, embed: query });
  const fresh = index(root);
  const controller = new AbortController();
  const reason = new Error('cancel impact');
  const request = build(root, fresh, { profile, signal: controller.signal, embed: () => {
    controller.abort(reason);
    return new Promise(() => {});
  } });
  await assert.rejects(request, (error) => error === reason);
  const calls = countEmbed();
  await assert.rejects(build(root, fresh, { profile, signal: controller.signal, embed: calls.embed }), (error) => error === reason);
  assert.equal(calls.count, 0);
  const providerAbort = Object.assign(new Error('cancel impact'), { name: 'AbortError' });
  await assert.rejects(build(root, fresh, { profile, embed: async () => { throw providerAbort; } }), (error) => error === providerAbort);
});

test('injected callbacks and builders never read or write an existing query-vector entry', async (t) => {
  const root = fixture(t);
  const remote = { ...profile, provider: 'ollama', baseUrl: 'http://127.0.0.1:1' };
  await buildVectorIndex(root, { profile: remote, embed: async (texts) => texts.map((text) => text.includes('docs/A.md') ? unit : orthogonal) });
  const fresh = index(root);
  const runtimeCache = new ImpactRuntimeCache();
  t.after(() => runtimeCache.clear());
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ embeddings: [unit] }));
  const preparedCorpus = prepare(root, fresh, { profile: remote });
  const opts = { runtimeCache, preparedCorpus };
  assert.equal((await build(root, fresh, opts)).edges[0].target, 'file:docs/A.md');
  const { queryVectors } = runtimeCache.root(root);
  const entries = [...queryVectors];
  assert.equal(entries.length, 1);
  for (const [vector, winner] of [[orthogonal, 'B'], [unit, 'A']]) {
    const result = await build(root, fresh, { ...opts, embed: async () => [vector] });
    assert.equal(result.edges[0].target, `file:docs/${winner}.md`);
    assert.equal(result.queryCacheHits, undefined);
  }
  const built = await build(root, fresh, { ...opts, buildIndex: async () => ({ ...preparedCorpus.corpus,
    embedding: { profile: remote, embed: async () => [orthogonal] } }) });
  assert.equal(built.edges[0].target, 'file:docs/B.md');
  assert.equal(built.queryCacheHits, undefined);
  for (const bypass of [
    await build(root, fresh, { ...opts, preparedCorpus: { status: 'unavailable' } }),
    await build(root, { ...fresh, memoryConfig: { impactRanking: { semantic: { enabled: false } } } }, opts),
  ]) {
    assert.equal(bypass.queryCacheHits, undefined);
    assert.deepEqual(bypass.edges, []);
  }
  assert.deepEqual([...queryVectors], entries);
  assert.equal(queryVectors.get(entries[0][0]), entries[0][1]);
  assert.equal(fetch.mock.callCount(), 1);
});
