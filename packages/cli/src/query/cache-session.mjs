import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, openSync, closeSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { isValidNormalizedVectorValues, profileFingerprint } from './store.mjs';
import { decodeVector, inspectIndexPath, openReadOnly, openWriter } from '../storage/index-store.mjs';
import { textFingerprint } from './markdown-chunks.mjs';
import { HNSW_THRESHOLD, HnswIndex, appendGraphDelta, checkpointGraph, discardUncommittedDelta, exactSearch,
  graphPath, loadGraph, readGraphGeneration, shouldCheckpointWal, vectorTier, warmGraph } from './hnsw-index.mjs';

// openReadOnly() pins a read transaction; both passes must use that handle.
export function readImpactDocsVectors(store, profileFp, liveHash, cachedCorpus) {
  const dbInstance = store.meta('instance');
  const examined = new Map();
  const matched = [];
  for (const row of store.sql(`SELECT c.path,c.id,c.heading,c.fingerprint,f.sha256,v.id AS vectorId,v.dimensions
    FROM chunks c JOIN files f ON f.path=c.path AND f.kind='doc'
    JOIN corpus_fingerprints cf ON cf.fingerprint=c.fingerprint AND cf.corpus=c.corpus
    JOIN vectors v ON v.profile_fp=cf.profile_fp AND v.fingerprint=cf.fingerprint
    WHERE c.corpus='docs' AND cf.profile_fp=?`).iterate(profileFp)) {
    if (!examined.has(row.path)) examined.set(row.path, liveHash(row.path));
    if (examined.get(row.path) === row.sha256) matched.push(row);
  }
  const identity = { dbInstance, profileFp, cacheable: Boolean(dbInstance) };
  if (!matched.length) {
    const reason = 'no-matching-docs';
    const digest = textFingerprint(JSON.stringify([profileFp, [...examined].sort()]));
    return { ...identity, reason, vectorToken: dbInstance ? `not-ready:${reason}:${dbInstance}:${digest}` : undefined };
  }
  const entries = matched.map(({ id, fingerprint, vectorId }) => `${id}\0${fingerprint}\0${vectorId}`).sort();
  const vectorToken = dbInstance ? textFingerprint(`${dbInstance}\0${profileFp}\0${entries.join('\0')}`) : undefined;
  if (vectorToken && cachedCorpus?.vectorToken === vectorToken) return { ...identity, vectorToken, corpus: cachedCorpus };
  const dimensions = matched[0].dimensions;
  if (!Number.isSafeInteger(dimensions) || dimensions < 1) throw new Error('Invalid stored vector dimensions.');
  const get = store.sql('SELECT vec_f32 FROM vectors WHERE id=?');
  const chunks = [];
  const vectors = new Float32Array(matched.length * dimensions);
  for (const { id, path, heading, vectorId, dimensions: rowDimensions } of matched) {
    const vector = decodeVector(get.get(vectorId));
    if (rowDimensions !== dimensions || vector.length !== dimensions || !isValidNormalizedVectorValues(vector, dimensions)) throw new Error('Invalid stored document vector.');
    vectors.set(vector, chunks.length * dimensions);
    chunks.push({ id, path, heading });
  }
  return { ...identity, vectorToken, corpus: { vectorToken, chunks, vectors, manifest: { dimensions } } };
}

export function sqliteVectorSnapshot(root, store, identity, corpora, allowed, limit, { lazyGraph = false } = {}) {
  const profile = profileFingerprint(identity);
  const args = [profile, corpora[0], corpora[1] ?? corpora[0]];
  const from = `FROM chunks c JOIN corpus_fingerprints f ON f.fingerprint=c.fingerprint AND f.corpus=c.corpus
    JOIN vectors v ON v.profile_fp=f.profile_fp AND v.fingerprint=f.fingerprint WHERE f.profile_fp=? AND f.corpus IN (?,?)`;
  const view = `SELECT c.path,c.corpus,c.meta_json,v.id,v.dimensions`;
  const all = store.sql(`${view} ${from}`);
  const count = corpora.reduce((sum, corpus) => sum + Number(store.meta(`corpus_count:${profile}:${corpus}`) ?? 0), 0);
  let first;
  if (count) for (const row of all.iterate(...args)) if (allowed(row.path, row.corpus)) { first = row; break; }
  if (!first) {
    const known = store.sql('SELECT 1 FROM vectors WHERE profile_fp=? LIMIT 1').get(profile);
    const other = store.sql('SELECT 1 FROM vectors LIMIT 1').get();
    return { ready: false, reason: known ? 'empty' : other ? 'profile-mismatch' : 'missing' };
  }
  const budget = Math.max(limit * 4, 120);
  const generation = Number(store.meta(`hnsw_generation:${profile}`) ?? 0);
  const instance = store.meta('instance');
  let graph;
  let prepared = false;
  const prepareGraph = () => {
    if (prepared) return;
    prepared = true;
    if (generation > 0 && vectorTier(count) === 'hnsw') {
      try { graph = warmGraph(graphPath(root, profile), generation, instance, count); }
      catch { /* Derived index unavailable; use committed SQLite vectors. */ }
    }
  };
  if (!lazyGraph) prepareGraph();
  return { ready: true, manifest: { dimensions: first.dimensions }, prepareGraph, rank(query) {
    prepareGraph();
    const materialize = (picks) => picks.map(({ row, score }) => ({
      ...JSON.parse(row.meta_json), vectorScore: Math.max(-1, Math.min(1, score)),
    }));
    function fetchRowsByIds(ids) {
      const rows = new Map();
      const distinct = [...new Set(ids)];
      for (let i = 0; i < distinct.length; i += 500) {
        const batch = distinct.slice(i, i + 500);
        // Keep vectors first so SQLite probes candidate rowids rather than scanning the corpus.
        const statement = store.sql(`SELECT v.id,c.id AS chunk_id,c.kind,c.path,c.corpus,c.meta_json
          FROM vectors v NOT INDEXED CROSS JOIN corpus_fingerprints f ON f.profile_fp=v.profile_fp AND f.fingerprint=v.fingerprint
          CROSS JOIN chunks c INDEXED BY chunks_fp ON c.fingerprint=f.fingerprint AND c.corpus=f.corpus
          WHERE f.profile_fp=? AND f.corpus IN (?,?) AND v.id IN (${batch.map(() => '?').join(',')})
          ORDER BY v.id,f.corpus,c.rowid`);
        for (const row of statement.iterate(...args, ...batch)) {
          if (!rows.has(row.id) && allowed(row.path, row.corpus)) rows.set(row.id, row);
        }
      }
      return rows;
    }
    // Another snapshot may have advanced this shared graph beyond our SQLite read transaction.
    if (graph?.generation === generation && graph.dimensions === first.dimensions) {
      const efSearch = Math.max(64, limit * 4, budget * 3);
      const raw = graph.search(query, efSearch, efSearch);
      const candidates = fetchRowsByIds(raw.map(({ id }) => id));
      const unique = new Set();
      const picks = [];
      let accepted = 0;
      for (const { id, score } of raw) {
        const row = candidates.get(id);
        if (!row) continue;
        if (accepted === budget) break;
        accepted += 1;
        const key = row.kind === 'symbol' ? row.chunk_id : row.path;
        if (unique.has(key)) continue;
        unique.add(key);
        picks.push({ row, score });
      }
      if (picks.length >= Math.min(limit, count)) return materialize(picks);
    }
    function* rows() {
      for (const row of store.sql(`SELECT c.path,c.corpus,v.id,v.vec_f32 ${from}`).iterate(...args)) {
        if (!allowed(row.path, row.corpus)) continue;
        yield { id: row.id, vector: decodeVector(row), key: row.corpus === 'docs' ? row.path : undefined };
      }
    }
    const ranked = exactSearch(query, rows(), budget);
    const candidates = fetchRowsByIds(ranked.map(({ id }) => id));
    return materialize(ranked.map(({ id, score }) => ({ row: candidates.get(id), score })));
  } };
}

// Called only inside the SQLite writer transaction that publishes this generation.
export function updateVectorGraph(root, profile, store, dimensions, total, inserted, removed, graph) {
  const generationKey = `hnsw_generation:${profile}`;
  if (!dimensions) return null;
  const previous = Number(store.meta(generationKey) ?? 0);
  if (!previous && (total === undefined
    ? !store.sql('SELECT 1 FROM vectors WHERE profile_fp=? LIMIT 1 OFFSET ?').get(profile, HNSW_THRESHOLD - 1)
    : total < HNSW_THRESHOLD)) return null;
  const path = graphPath(root, profile);
  try {
    // Idle maintenance can replace the base without changing SQLite's generation.
    if (!graph || graph.generation !== previous || graph.baseGeneration !== readGraphGeneration(path)) {
      graph = previous ? loadGraph(path, previous) : null;
      if (graph) discardUncommittedDelta(path, graph);
    }
  } catch { graph = null; }
  if (!graph) {
    graph = new HnswIndex(dimensions, Math.max(32, total ?? HNSW_THRESHOLD));
    store.sql('DELETE FROM hnsw_nodes WHERE profile_fp=?').run(profile);
    const put = store.sql('INSERT INTO hnsw_nodes VALUES (?,?,?,0)');
    for (const row of store.sql('SELECT rowid AS id, fingerprint, vec_f32 FROM vectors WHERE profile_fp=? ORDER BY rowid').iterate(profile)) {
      graph.insert(row.id, decodeVector(row));
      put.run(profile, row.id, row.fingerprint);
    }
    graph.generation = previous + 1;
    checkpointGraph(path, graph);
  } else {
    if (!inserted.length && !removed.length) return graph;
    const put = store.sql('INSERT OR REPLACE INTO hnsw_nodes VALUES (?,?,?,0)');
    const nodes = inserted.flatMap(({ fingerprint, vector }) => {
      const row = store.sql('SELECT rowid AS id FROM vectors WHERE profile_fp=? AND fingerprint=?').get(profile, fingerprint);
      if (!row) return [];
      const { id } = row;
      put.run(profile, id, fingerprint);
      graph.insert(id, vector);
      return { id, vector };
    });
    const deleted = removed.map(({ id }) => id);
    for (const id of deleted) {
      graph.markDeleted(id);
      store.sql('UPDATE hnsw_nodes SET deleted=1 WHERE profile_fp=? AND node_id=?').run(profile, id);
    }
    graph.generation = previous + 1;
    if (graph.compact()) {
      checkpointGraph(path, graph);
      store.sql('DELETE FROM hnsw_nodes WHERE profile_fp=? AND deleted=1').run(profile);
    } else if (shouldCheckpointWal(path, graph, nodes.length)) {
      checkpointGraph(path, graph);
    } else {
      graph.deltaBytes = appendGraphDelta(path, graph.generation, dimensions, nodes, deleted);
      graph.walInserted += nodes.length;
    }
  }
  store.setMeta(generationKey, String(graph.generation));
  return graph;
}

export async function vectorCacheSession(root, identity, action) {
  inspectIndexPath(root);
  const directory = join(root, '.dotdotgod', 'vectors');
  const entry = lstatSync(directory, { throwIfNoEntry: false });
  if (entry && !entry.isDirectory()) throw new Error('Vector directory must be a real directory.');
  mkdirSync(directory, { recursive: true });
  const lock = join(directory, 'build.lock');
  const token = randomUUID();
  const started = Date.now();
  let waited = false;
  while (true) {
    try {
      const fd = openSync(lock, 'wx');
      try { writeFileSync(fd, JSON.stringify({ pid: process.pid, token })); } finally { closeSync(fd); }
      break;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      waited = true;
      const entry = lstatSync(lock, { throwIfNoEntry: false });
      if (entry && !entry.isFile()) throw new Error('Vector lock must be a regular file.');
      if (Date.now() - started >= 30000) throw new Error('Vector cache lock timed out; another build may be running or the lock needs inspection.');
      try {
        const owner = JSON.parse(readFileSync(lock, 'utf8'));
        if (!Number.isInteger(owner.pid) || owner.pid < 1) throw new Error('Invalid lock owner.');
        try { process.kill(owner.pid, 0); }
        catch (probe) {
          if (probe.code !== 'ESRCH') throw probe;
          const recovery = `${lock}.recovery`;
          try { mkdirSync(recovery); }
          catch (claim) { if (claim.code === 'EEXIST') { await sleep(50); continue; } throw claim; }
          try {
            const current = JSON.parse(readFileSync(lock, 'utf8'));
            if (current.token === owner.token && current.pid === owner.pid) rmSync(lock);
          } finally { rmSync(recovery, { recursive: true, force: true }); }
          continue;
        }
      } catch (probe) { if (probe.code === 'ENOENT') continue; }
      await sleep(50);
    }
  }
  const profile = profileFingerprint(identity);
  let writer;
  let reader;
  let graph;
  let total;
  const updateGraph = (store, dimensions, inserted, removed) => {
    graph = updateVectorGraph(root, profile, store, dimensions, total, inserted, removed, graph);
  };
  const open = () => {
    if (!writer) {
      reader?.close(); reader = null;
      writer = openWriter(root);
      total = writer.sql('SELECT count(*) AS count FROM vectors WHERE profile_fp=?').get(profile).count;
    }
    return writer;
  };
  try {
    reader = openReadOnly(root);
    const profileExists = reader?.sql('SELECT 1 FROM vectors WHERE profile_fp=? LIMIT 1').get(profile);
    const hasVectors = profileExists || reader?.sql('SELECT 1 FROM vectors LIMIT 1').get();
    const session = {
      lookup(fingerprint) {
        const row = (writer ?? reader)?.vector(profile, fingerprint);
        return row ? { ...row, vector: decodeVector(row) } : undefined;
      },
      save(dimensions, rows) {
        const store = open();
        store.transaction(() => {
          const inserted = store.putVectors(profile, dimensions, rows);
          total += inserted.length;
          updateGraph(store, dimensions, inserted, []);
        });
      },
      commit(dimensions, rows, corpora, refresh, merge) {
        const store = open();
        refresh?.(store);
        store.transaction(() => {
          const inserted = rows.length ? store.putVectors(profile, dimensions, rows) : [];
          total += inserted.length;
          const candidates = new Set();
          for (const [corpus, fingerprints] of corpora) {
            if (!merge) {
              for (const { fingerprint } of store.sql(`SELECT fingerprint FROM corpus_fingerprints WHERE profile_fp=? AND corpus=?
                UNION SELECT fingerprint FROM pending_corpora WHERE profile_fp=? AND corpus=?`).iterate(profile, corpus, profile, corpus)) candidates.add(fingerprint);
              store.sql('DELETE FROM pending_corpora WHERE profile_fp=? AND corpus=?').run(profile, corpus);
            } else for (const fingerprint of fingerprints) store.sql('DELETE FROM pending_corpora WHERE profile_fp=? AND corpus=? AND fingerprint=?').run(profile, corpus, fingerprint);
            store.commitCorpus(profile, corpus, fingerprints, merge);
          }
          const removed = [];
          for (const fingerprint of candidates) {
            const result = store.dropUnreferencedVector(profile, fingerprint);
            if (result) removed.push(result);
          }
          total -= removed.length;
          updateGraph(store, dimensions ?? store.sql('SELECT dimensions FROM vectors WHERE profile_fp=? LIMIT 1').get(profile)?.dimensions ?? removed[0]?.dimensions ?? graph?.dimensions,
            inserted, removed);
        });
      },
    };
    return await action(session, { reason: profileExists ? 'valid' : hasVectors ? 'profile-mismatch' : 'missing',
      lockWaitMs: waited ? Date.now() - started : 0 });
  } finally {
    reader?.close();
    writer?.close();
    try { if (JSON.parse(readFileSync(lock, 'utf8')).token === token) rmSync(lock); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
}
