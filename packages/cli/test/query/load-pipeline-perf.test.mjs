import assert from 'node:assert/strict';
import fs, { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { buildVectorIndex, QueryVectorCache, queryProject } from '../../src/commands/query.mjs';
import { loadProject } from '../../src/context/project.mjs';
import { embeddingProfileIdentity } from '../../src/query/embedding-config.mjs';
import { graphPath, HnswIndex, HNSW_THRESHOLD } from '../../src/query/hnsw-index.mjs';
import { profileFingerprint } from '../../src/query/store.mjs';
import { openWriter } from '../../src/storage/index-store.mjs';

const profile = { provider: 'ollama', model: 'fixture', baseUrl: 'http://127.0.0.1:1' };
const prepared = { scope: 'docs', indexPolicy: 'prepared-only' };
const response = () => Response.json({ embeddings: [[1, 0]] });

async function fixture(t, indexed = true) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'dotdotgod-load-pipeline-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'docs'));
  writeFileSync(join(root, 'docs/README.md'), '# Needle\n\nNeedle body.\n');
  writeFileSync(join(root, 'dotdotgod.config.json'), JSON.stringify({ embedding: profile }));
  if (indexed) await buildVectorIndex(root, { profile, embed: async (texts) => texts.map(() => [1, 0]) });
  return root;
}

test('focused load starts embedding before map, graph and FTS; warm load reuses only the vector', { timeout: 5000 }, async (t) => {
  const root = await fixture(t);
  const fp = profileFingerprint(embeddingProfileIdentity(profile));
  const graph = new HnswIndex(2);
  const store = openWriter(root);
  const proto = Object.getPrototypeOf(store);
  try {
    // Force the HNSW tier with a tiny graph; the readiness and FTS queries use real SQLite rows.
    graph.insert(store.sql('SELECT id FROM vectors LIMIT 1').get().id, new Float32Array([1, 0]));
    graph.generation = 1;
    graph.save(graphPath(root, fp));
    store.setMeta(`hnsw_generation:${fp}`, 1);
    store.setMeta(`corpus_count:${fp}:docs`, HNSW_THRESHOLD);
  } finally { store.close(); }

  const events = [];
  const reply = Promise.withResolvers();
  const ftsStarted = Promise.withResolvers();
  const fetch = t.mock.method(globalThis, 'fetch', () => { events.push('embed'); return reply.promise; });
  const load = HnswIndex.load;
  t.mock.method(HnswIndex, 'load', function (...args) { events.push('graph'); return load.apply(this, args); });
  const sql = proto.sql;
  t.mock.method(proto, 'sql', function (statement) {
    if (statement.includes('bm25(')) {
      events.push('fts');
      ftsStarted.resolve();
    }
    return sql.call(this, statement);
  });
  const readDir = fs.readdirSync;
  t.mock.method(fs, 'readdirSync', (directory, ...args) => {
    if (directory === join(root, 'docs')) events.push('map');
    return readDir(directory, ...args);
  });
  const open = fs.openSync;
  const configOpens = t.mock.fn();
  t.mock.method(fs, 'openSync', (path, ...args) => {
    if (path === join(root, 'dotdotgod.config.json')) configOpens();
    return open(path, ...args);
  });
  syncBuiltinESMExports();
  const cache = new QueryVectorCache();
  try {
    const pending = loadProject({ root, focus: 'Needle', queryVectorCache: cache });
    try {
      await Promise.race([ftsStarted.promise, pending.then(() => assert.fail('load returned before FTS'))]);
      assert.deepEqual(events, ['embed', 'map', 'graph', 'fts']);
    } finally { reply.resolve(response()); }
    const cold = await pending;
    assert.equal(cold.query.limit, 30);
    assert.deepEqual(cold.query.results[0].retrieval, ['keyword', 'vector']);
    assert.equal(configOpens.mock.callCount(), 1, 'readMemoryConfig opens this file once; profile resolution uses readFileSync');
    events.length = 0;
    const warm = await loadProject({ root, focus: 'Needle', queryVectorCache: cache });
    assert.deepEqual(warm, cold);
    assert.equal(fetch.mock.callCount(), 1);
    assert.ok(events.includes('fts'));
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
});

test('prepared readiness and keyword-only mode avoid embedding, and hybrid failures preserve FTS', async (t) => {
  const root = await fixture(t, false);
  const cache = new QueryVectorCache();
  const fetch = t.mock.method(globalThis, 'fetch', () => Promise.reject(new Error('fixture unavailable')));
  const options = { ...prepared, queryVectorCache: cache };
  const unavailable = await queryProject(root, 'Needle', options);
  assert.match(unavailable.warnings[0], /Prepared snapshot not ready/);
  assert.equal(fetch.mock.callCount(), 0);
  await buildVectorIndex(root, { profile, embed: async (texts) => texts.map(() => [1, 0]) });
  const keyword = await queryProject(root, 'Needle', { ...options, search: 'keyword' });
  assert.equal(fetch.mock.callCount(), 0);
  const fallback = await queryProject(root, 'Needle', options);
  assert.deepEqual(fallback.results, keyword.results);
  assert.match(fallback.warnings[0], /fixture unavailable/);
  await assert.rejects(queryProject(root, 'Needle', { ...options, search: 'vector' }), /fixture unavailable/);
  fetch.mock.mockImplementation(() => Response.json({ embeddings: [[1]] }));
  const invalid = await queryProject(root, 'Needle', options);
  assert.deepEqual(invalid.results, keyword.results);
  assert.match(invalid.warnings[0], /2-dimensional vector/);
  fetch.mock.mockImplementation(response);
  assert.deepEqual((await queryProject(root, 'Needle', options)).results[0].retrieval, ['keyword', 'vector']);
  assert.equal(fetch.mock.callCount(), 4, 'failed or invalid responses must not be cached');
});

test('a map failure cancels its in-flight embedding and preserves mapUnavailable', async (t) => {
  const root = await fixture(t);
  const docs = join(root, 'docs');
  const moved = join(root, 'moved');
  let requestSignal;
  const fetch = t.mock.method(globalThis, 'fetch', (_url, init) => {
    requestSignal = init.signal;
    renameSync(docs, moved);
    symlinkSync(moved, docs, 'dir');
    return new Promise((_, reject) => requestSignal.addEventListener('abort', () => reject(requestSignal.reason), { once: true }));
  });
  const result = await loadProject({ root, focus: 'Needle', queryVectorCache: new QueryVectorCache() });
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(requestSignal.aborted, true);
  assert.equal(result.ok, false);
  assert.equal(result.mapUnavailable.code, 'MAP_UNAVAILABLE');
  assert.equal(result.query, null);
});

test('prepared queries share normalized vector keys without colliding across queries or profiles', async (t) => {
  const root = await fixture(t);
  const otherProfile = { ...profile, model: 'other-fixture' };
  await buildVectorIndex(root, { profile: otherProfile, embed: async (texts) => texts.map(() => [1, 0]) });
  const fetch = t.mock.method(globalThis, 'fetch', response);
  const options = { ...prepared, search: 'vector', queryVectorCache: new QueryVectorCache() };
  const original = '  Project   Load\nPerf ';
  const cold = await queryProject(root, original, options);
  for (const query of ['project load perf', 'ＰＲＯＪＥＣＴ load perf']) {
    const warm = await queryProject(root, query, options);
    assert.equal(warm.query, query);
    assert.deepEqual(warm.results, cold.results);
  }
  assert.equal(fetch.mock.callCount(), 1);
  assert.ok(cold.results.length);
  assert.equal(cold.query, original);
  assert.deepEqual(JSON.parse(fetch.mock.calls[0].arguments[1].body).input, [`query: ${original}`]);

  await queryProject(root, 'project load', options);
  assert.equal(fetch.mock.callCount(), 2);
  await queryProject(root, 'project load perf', { ...options, profile: otherProfile });
  assert.equal(fetch.mock.callCount(), 3);
});

test('query vector cache expires, evicts least recent, rejects wrong dimensions and detaches in-flight writes', (t) => {
  let now = 0;
  t.mock.method(Date, 'now', () => now);
  const cache = new QueryVectorCache({ maxEntries: 2, ttlMs: 10 });
  const vector = new Float32Array([1, 0]);
  const generation = cache.generation;
  cache.set('profile-a\0query', vector, generation);
  cache.set('profile-b\0query', vector, generation);
  assert.equal(cache.get('profile-a\0query', 2), vector);
  cache.set('profile-c\0query', vector, generation);
  assert.equal(cache.get('profile-b\0query', 2), undefined);
  assert.equal(cache.get('profile-c\0query', 1), undefined);
  now = 10;
  assert.equal(cache.get('profile-a\0query', 2), undefined);
  cache.clear();
  cache.set('late', vector, generation);
  assert.equal(cache.get('late', 2), undefined);
});
