import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { sqliteVectorSnapshot, updateVectorGraph } from '../../src/query/cache-session.mjs';
import { HNSW_EXACT_FALLBACK_MAX_COUNT, HNSW_THRESHOLD, HNSW_WAL_MAX_BYTES, HNSW_WAL_MAX_GENERATIONS, HNSW_WAL_MAX_INSERTS,
  HnswIndex, appendGraphDelta, checkpointGraph, graphPath, loadGraph, warmGraph } from '../../src/query/hnsw-index.mjs';
import { profileFingerprint } from '../../src/query/store.mjs';
import { openReadOnly, openWriter } from '../../src/storage/index-store.mjs';

const identity = { provider: 'local', model: 'checkpoint-fixture' };
const profile = profileFingerprint(identity);
const genKey = `hnsw_generation:${profile}`;
const countKey = `corpus_count:${profile}:docs`;
const vector = Float32Array.of(1, 0);

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'hnsw-checkpoint-'));
  const store = openWriter(root);
  t.after(() => { store.close(); rmSync(root, { recursive: true, force: true }); });
  const path = graphPath(root, profile);
  return { root, store, path, wal: path.replace(/\.bin$/, '.wal') };
}

for (const threshold of ['generations', 'inserts', 'bytes']) {
  test(`writer checkpoints at the WAL ${threshold} threshold without compacting tombstones`, (t) => {
    const { root, store, path, wal } = fixture(t);
    let graph = new HnswIndex(2);
    graph.insert(1, vector);
    graph.generation = 1;
    checkpointGraph(path, graph);
    store.setMeta(genKey, '1');
    store.sql('INSERT INTO hnsw_nodes VALUES (?,?,?,0)').run(profile, 1, 'removed');
    const update = (n = 0, removed = []) => store.transaction(() => {
      const rows = Array.from({ length: n }, (_, i) => ({ fingerprint: `${graph.generation}-${i}`, vector }));
      // Reserve id 1 for the node already in the seeded graph.
      const inserted = store.putVectors(profile, 2, rows);
      graph = updateVectorGraph(root, profile, store, 2, HNSW_THRESHOLD, inserted, removed, graph);
    });
    store.putVectors(profile, 2, [{ fingerprint: 'removed', vector }]);
    update(threshold === 'inserts' ? HNSW_WAL_MAX_INSERTS - 1 : 0, [{ id: 1 }]);
    assert.ok(existsSync(wal));
    assert.equal(graph.deltaBytes, statSync(wal).size);
    assert.equal(graph.walInserted, threshold === 'inserts' ? HNSW_WAL_MAX_INSERTS - 1 : 0);
    if (threshold === 'generations') {
      while (graph.generation - graph.baseGeneration < HNSW_WAL_MAX_GENERATIONS - 1) update(0, [{ id: 1 }]);
      assert.ok(existsSync(wal));
      update(0, [{ id: 1 }]);
    } else if (threshold === 'bytes') {
      // Complete a legacy-size WAL with unused bytes after its committed frame.
      appendFileSync(wal, Buffer.alloc(HNSW_WAL_MAX_BYTES - graph.deltaBytes));
      update(0, [{ id: 1 }]);
    } else update(1);
    assert.equal(existsSync(wal), false);
    assert.deepEqual([graph.baseGeneration, graph.deltaBytes, graph.walInserted], [graph.generation, 0, 0]);
    assert.equal(Number(store.meta(genKey)), graph.generation);
    const saved = loadGraph(path, graph.generation);
    assert.equal(saved.tombstoneCount, 1);
    assert.deepEqual(saved.links, graph.links);
    assert.equal(store.sql('SELECT deleted FROM hnsw_nodes WHERE profile_fp=? AND node_id=1').get(profile).deleted, 1);
  });
}

test('tombstone compaction removes deleted nodes from both the graph and SQLite', (t) => {
  const { root, store, path, wal } = fixture(t);
  const graph = new HnswIndex(2);
  for (let id = 1; id <= 501; id += 1) graph.insert(id, vector);
  graph.generation = 1;
  checkpointGraph(path, graph);
  store.setMeta(genKey, '1');
  const updated = store.transaction(() => {
    for (let id = 1; id <= 501; id += 1) store.sql('INSERT INTO hnsw_nodes VALUES (?,?,?,?)').run(profile, id, String(id), Number(id < 500));
    for (let id = 1; id < 500; id += 1) graph.markDeleted(id);
    return updateVectorGraph(root, profile, store, 2, HNSW_THRESHOLD, [], [{ id: 500 }], graph);
  });
  assert.equal(existsSync(wal), false);
  assert.equal(updated.baseGeneration, 2);
  assert.equal(loadGraph(path, 2).tombstoneCount, 0);
  assert.equal(loadGraph(path, 2).size, 1);
  assert.deepEqual(store.sql('SELECT node_id FROM hnsw_nodes WHERE profile_fp=?').all(profile).map(({ node_id }) => node_id), [501]);
});

test('writer reloads a base checkpointed at the same SQLite generation before appending', (t) => {
  const { root, store, path, wal } = fixture(t);
  const graph = new HnswIndex(2);
  graph.insert(1, vector);
  graph.generation = 1;
  checkpointGraph(path, graph);
  graph.deltaBytes = appendGraphDelta(path, 2, 2, [], [1]);
  graph.markDeleted(1);
  graph.generation = 2;
  store.setMeta(genKey, '2');
  checkpointGraph(path, loadGraph(path, 2));
  const updated = store.transaction(() => updateVectorGraph(root, profile, store, 2, HNSW_THRESHOLD, [], [{ id: 1 }], graph));
  assert.equal(updated.baseGeneration, 2);
  assert.equal(updated.deltaBytes, statSync(wal).size);
  assert.equal(loadGraph(path, 3).tombstoneCount, 1);
});

test('HNSW batches metadata, filters and deduplicates before parsing, and falls back to exact rank', (t) => {
  const { root, store, path } = fixture(t);
  const graph = new HnswIndex(2);
  const chunks = [
    ['blocked', 'docs/blocked.md', 'shared'],
    ['first', 'docs/first.md', 'shared'],
    ['later', 'docs/later.md', 'shared'],
    ['duplicate', 'docs/first.md', 'duplicate'],
    ['symbol-a', 'src/file.js', 'symbol-a', 'symbol'],
    ['symbol-b', 'src/file.js', 'symbol-b', 'symbol'],
    ['filtered', 'docs/filtered.md', 'filtered'],
    ['exact-only', 'docs/exact.md', 'exact-only'],
  ];
  const insert = store.sql('INSERT INTO chunks VALUES (?,?,?,?,?,?,?,?,?)');
  store.transaction(() => {
    const corpora = { docs: new Set(), code: new Set() };
    const vectorId = store.sql('SELECT id FROM vectors WHERE profile_fp=? AND fingerprint=?');
    for (const [id, path, fingerprint, kind = 'document'] of chunks) {
      const corpus = kind === 'symbol' ? 'code' : 'docs';
      insert.run(id, corpus, path, '', null, kind, fingerprint, '', JSON.stringify({ id, path, kind }));
      if (corpora[corpus].has(fingerprint)) continue;
      corpora[corpus].add(fingerprint);
      store.putVectors(profile, 2, [{ fingerprint, vector }]);
      if (id !== 'exact-only') graph.insert(vectorId.get(profile, fingerprint).id, vector);
    }
    for (const [corpus, fingerprints] of Object.entries(corpora)) store.commitCorpus(profile, corpus, fingerprints);
    store.setMeta(countKey, String(HNSW_THRESHOLD));
    store.setMeta(genKey, '1');
  });
  // A graph node without a committed chunk must not consume the candidate budget.
  graph.insert(1000, vector);
  graph.generation = 1;
  checkpointGraph(path, graph);

  const reader = openReadOnly(root);
  try {
    const allowed = (path) => path !== 'docs/blocked.md' && path !== 'docs/filtered.md';
    const snapshot = (limit) => sqliteVectorSnapshot(root, reader, identity, ['docs', 'code'], allowed, limit);
    const approximate = snapshot(3);
    const fallback = snapshot(4);
    const search = t.mock.method(HnswIndex.prototype, 'search');
    const sql = reader.sql.bind(reader);
    const plans = [];
    t.mock.method(reader, 'sql', (statement) => {
      const prepared = sql(statement);
      if (!statement.includes('c.meta_json')) return prepared;
      return { iterate(...args) {
        plans.push(sql(`EXPLAIN QUERY PLAN ${statement}`).all(...args).map(({ detail }) => detail));
        return prepared.iterate(...args);
      } };
    });
    const parse = t.mock.method(JSON, 'parse');
    const parsedIds = () => parse.mock.calls.map(({ result }) => result.id);
    const ids = (snapshot) => snapshot.rank(vector).map(({ id, vectorScore }) => {
      assert.equal(vectorScore, 1);
      return id;
    });

    assert.deepEqual(ids(approximate), ['first', 'symbol-a', 'symbol-b']);
    assert.equal(plans.length, 1);
    assert.match(plans[0][0], /SEARCH v USING INTEGER PRIMARY KEY/);
    assert.deepEqual(parsedIds(), ['first', 'symbol-a', 'symbol-b']);
    assert.deepEqual(search.mock.calls[0].arguments, [vector, 360, 360]);

    plans.length = 0;
    parse.mock.resetCalls();
    // Exact rank deduplicates documents by path before resolving their vector IDs.
    assert.deepEqual(ids(fallback), ['first', 'first', 'symbol-a', 'symbol-b', 'exact-only']);
    assert.equal(plans.length, 2, 'one HNSW batch and one exact batch, not a lookup per ranked row');
    assert.deepEqual(parsedIds(), ['first', 'first', 'symbol-a', 'symbol-b', 'exact-only']);
  } finally { reader.close(); }
});

function seedReader(store, path, wal) {
  const graph = new HnswIndex(2);
  graph.insert(1, vector);
  graph.generation = 1;
  checkpointGraph(path, graph);
  store.transaction(() => {
    const chunk = { id: 'fixture', path: 'docs/fixture.md', kind: 'document', fingerprint: 'fixture' };
    store.sql('INSERT INTO chunks VALUES (?,?,?,?,?,?,?,?,?)')
      .run(chunk.id, 'docs', chunk.path, '', null, chunk.kind, chunk.fingerprint, '', JSON.stringify(chunk));
    store.putVectors(profile, 2, [{ fingerprint: chunk.fingerprint, vector }]);
    store.commitCorpus(profile, 'docs', [chunk.fingerprint]);
    store.setMeta(countKey, String(HNSW_THRESHOLD));
    store.setMeta(genKey, '2');
  });
  const end = appendGraphDelta(path, 2, 2, [], []);
  appendFileSync(wal, Buffer.alloc(HNSW_WAL_MAX_BYTES + 1 - end));
}

test('lazy preparation is idempotent and cold oversized WAL uses SQLite until checkpointed', (t) => {
  const { root, store, path, wal } = fixture(t);
  seedReader(store, path, wal);
  const snapshot = (reader, options) => sqliteVectorSnapshot(root, reader, identity, ['docs'], () => true, 1, options);
  const load = t.mock.method(HnswIndex, 'load');
  const search = t.mock.method(HnswIndex.prototype, 'search');
  const reader = openReadOnly(root);
  try {
    const lazy = snapshot(reader, { lazyGraph: true });
    assert.equal(lazy.ready, true);
    assert.deepEqual(lazy.manifest, { dimensions: 2 });
    assert.equal(load.mock.callCount(), 0);
    assert.equal(lazy.rank(vector)[0].id, 'fixture');
    assert.equal(load.mock.callCount(), 0);
    assert.equal(search.mock.callCount(), 0);

    checkpointGraph(path, loadGraph(path, 2));
    lazy.prepareGraph();
    assert.equal(lazy.rank(vector)[0].id, 'fixture');
    assert.equal(search.mock.callCount(), 0, 'same snapshot does not retry preparation');

    const deferred = snapshot(reader, { lazyGraph: true });
    assert.equal(load.mock.callCount(), 1, 'only the fixture checkpoint loaded the graph');
    deferred.prepareGraph();
    deferred.prepareGraph();
    assert.equal(load.mock.callCount(), 2);
    assert.equal(deferred.rank(vector)[0].id, 'fixture');
    assert.equal(search.mock.callCount(), 1);

    store.setMeta('instance', 'replacement-instance');
    const fresh = openReadOnly(root);
    try {
      const eager = snapshot(fresh);
      assert.equal(load.mock.callCount(), 3, 'default prepares eagerly');
      assert.equal(eager.rank(vector)[0].id, 'fixture');
      assert.equal(search.mock.callCount(), 2);
    } finally { fresh.close(); }
  } finally { reader.close(); }
});

test('reader guard leaves warm graphs and corpora at the exact fallback count on HNSW', (t) => {
  const { root, store, path, wal } = fixture(t);
  seedReader(store, path, wal);
  store.setMeta(countKey, String(HNSW_EXACT_FALLBACK_MAX_COUNT));
  const load = t.mock.method(HnswIndex, 'load');
  const search = t.mock.method(HnswIndex.prototype, 'search');
  const rank = () => sqliteVectorSnapshot(root, store, identity, ['docs'], () => true, 1).rank(vector);
  assert.equal(rank()[0].id, 'fixture');
  assert.equal(load.mock.callCount(), 1);
  store.setMeta(countKey, String(HNSW_THRESHOLD));
  assert.equal(rank()[0].id, 'fixture');
  assert.equal(load.mock.callCount(), 1);
  assert.equal(search.mock.callCount(), 2);

  checkpointGraph(path, loadGraph(path, 2));
  const end = appendGraphDelta(path, 3, 2, [], []);
  appendFileSync(wal, Buffer.alloc(HNSW_WAL_MAX_BYTES + 1 - end));
  store.setMeta(genKey, '3');
  assert.equal(rank()[0].id, 'fixture');
  assert.equal(load.mock.callCount(), 2, 'replaced base makes the oversized WAL cold again');
  assert.equal(search.mock.callCount(), 2);
});

test('an older SQLite snapshot ranks against committed rows after a shared graph advances', (t) => {
  const { root, store, path, wal } = fixture(t);
  seedReader(store, path, wal);
  checkpointGraph(path, loadGraph(path, 2));
  const snapshot = (reader) => sqliteVectorSnapshot(root, reader, identity, ['docs'], () => true, 1);
  const old = openReadOnly(root);
  try {
    const prepared = snapshot(old);
    const search = t.mock.method(HnswIndex.prototype, 'search');
    assert.equal(prepared.rank(vector)[0].id, 'fixture');
    store.transaction(() => {
      appendGraphDelta(path, 3, 2, [], [1]);
      store.setMeta(genKey, '3');
      store.sql('DELETE FROM chunks').run();
    });
    // Use the same cache key with the newer SQLite generation to advance the shared graph.
    assert.ok(warmGraph(path, 3, store.meta('instance')));
    assert.equal(prepared.rank(vector)[0].id, 'fixture');
    assert.equal(search.mock.callCount(), 1);
  } finally { old.close(); }
});
