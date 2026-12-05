import { randomUUID } from 'node:crypto';
import { closeSync, lstatSync, openSync, renameSync, unlinkSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { acquireGraphLock, addEdge, addNode, readGraphManifest, readGraphShards } from './store.mjs';
import { comparePaths, externalTargetsChanged, updateGraphOwners } from './sqlite-owners.mjs';

export const GRAPH_CACHE_VERSION = 16;
export const GRAPH_SCHEMA_VERSION = 1;
const APP_ID = 'dotdotgod-graph';
export const graphDbPath = (root) => join(root, '.dotdotgod', 'graph.sqlite');
const tables = ['structural_files', 'owner_digests', 'node_contributions', 'file_references', 'graph_edges'];
const schema = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE structural_files (
  path TEXT PRIMARY KEY, sha256 TEXT NOT NULL, size INTEGER NOT NULL,
  mtime_ms INTEGER NOT NULL, mtime_ns TEXT NOT NULL, ctime_ns TEXT NOT NULL,
  ino TEXT NOT NULL, is_symlink INTEGER NOT NULL DEFAULT 0 CHECK(is_symlink IN (0,1))
);
CREATE TABLE owner_digests (
  owner_kind TEXT NOT NULL CHECK(owner_kind IN ('file','outline')),
  owner_path TEXT NOT NULL, digest TEXT NOT NULL,
  PRIMARY KEY (owner_kind, owner_path)
);
CREATE TABLE node_contributions (
  owner_kind TEXT NOT NULL CHECK(owner_kind IN ('file','outline')),
  owner_path TEXT NOT NULL, node_id TEXT NOT NULL, seq INTEGER NOT NULL,
  type TEXT NOT NULL, data_json TEXT NOT NULL,
  PRIMARY KEY (owner_kind, owner_path, seq)
);
CREATE INDEX nc_node ON node_contributions(node_id);
CREATE TABLE file_references (
  owner_path TEXT NOT NULL, seq INTEGER NOT NULL, source_node_id TEXT NOT NULL,
  target_path TEXT NOT NULL, normalized_target TEXT NOT NULL, target_existed INTEGER NOT NULL CHECK(target_existed IN (0,1)),
  href TEXT NOT NULL, anchor TEXT, relation TEXT NOT NULL, data_json TEXT NOT NULL,
  PRIMARY KEY (owner_path, seq)
);
CREATE INDEX fr_norm_target ON file_references(normalized_target);
CREATE TABLE graph_edges (
  owner_kind TEXT NOT NULL CHECK(owner_kind IN ('file','outline')),
  owner_path TEXT NOT NULL, seq INTEGER NOT NULL, source TEXT NOT NULL,
  target TEXT NOT NULL, relation TEXT NOT NULL, data_json TEXT NOT NULL, edge_key TEXT NOT NULL,
  PRIMARY KEY (owner_kind, owner_path, seq)
);
CREATE INDEX ge_key ON graph_edges(edge_key);
`;

const stat = (path) => lstatSync(path, { throwIfNoEntry: false, bigint: true });
const sameFile = (a, b) => a && b && a.dev === b.dev && a.ino === b.ino;
const dbError = (code, message, cause) => Object.assign(new Error(message, { cause }), { code: `GRAPH_DB_${code}` });
const unsafe = (path) => dbError('UNSAFE', `Unsafe structural graph path: ${path}`);
const corrupt = (path, cause) => dbError('CORRUPT', `Invalid structural graph. Stop readers and writers, inspect and preserve/quarantine ${path} and its exact -wal and -shm sidecars if present, then run dotdotgod index.`, cause);
const busy = (error) => [5, 6].includes(error.errcode & 255);
const database = (path, options = {}) => new (process.getBuiltinModule('node:sqlite').DatabaseSync)(path, options);

function inspectPath(root, allowJournal = false) {
  const path = graphDbPath(resolve(root));
  const parents = [];
  for (let dir = dirname(path); ; dir = dirname(dir)) {
    parents.push(dir);
    if (dir === dirname(dir)) break;
  }
  for (const dir of parents.reverse()) {
    const entry = stat(dir);
    if (entry && !entry.isDirectory()) throw unsafe(dir);
  }
  const file = (name) => {
    const entry = stat(name);
    if (entry && !entry.isFile()) throw unsafe(name);
    return entry;
  };
  const main = file(path), wal = file(`${path}-wal`), shm = file(`${path}-shm`), journal = file(`${path}-journal`);
  if ((journal && !allowJournal) || (wal && !shm) || (!main && (wal || shm))) {
    throw dbError('SIDECARS', `Incomplete WAL or rollback journal at ${path}; graph unavailable, no recovery attempted.`);
  }
  return { path, main, wal, shm, indexSizeBytes: Number(main?.size ?? 0n) + Number(wal?.size ?? 0n) };
}

export const inspectGraphDbPath = (root) => inspectPath(root);

function identity(db, path) {
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='meta' AND type='table'").get()) {
    throw dbError('UNRECOGNIZED', `Not a dotdotgod structural graph: ${path}`);
  }
  const meta = Object.fromEntries(db.prepare('SELECT key, value FROM meta').all().map(({ key, value }) => [key, value]));
  if (meta.app_id !== APP_ID) throw dbError('UNRECOGNIZED', `Not a dotdotgod structural graph: ${path}`);
  const current = meta.schema_version === String(GRAPH_SCHEMA_VERSION) && meta.cache_version === String(GRAPH_CACHE_VERSION);
  if (current && (meta.authoritative !== '1' || !meta.instance || !meta.generation)) throw corrupt(path);
  return { meta, current, base: { instance: meta.instance ?? null, generation: meta.generation ?? null } };
}

const filesOf = (db) => db.prepare(`SELECT path, sha256, size, mtime_ms AS mtimeMs, mtime_ns AS mtimeNs,
  ctime_ns AS ctimeNs, ino, is_symlink AS isSymlink FROM structural_files`).all()
  .sort((a, b) => comparePaths(a.path, b.path)).map((row) => ({ ...row, isSymlink: Boolean(row.isSymlink) }));
const countsOf = (db) => db.prepare(`SELECT (SELECT count(*) FROM structural_files) AS files,
  (SELECT count(DISTINCT node_id) FROM node_contributions) AS nodes,
  (SELECT count(DISTINCT edge_key) FROM graph_edges) AS edges`).get();
const parseObject = (text) => {
  const data = JSON.parse(text);
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new TypeError('Expected graph JSON object');
  return data;
};

function descriptor(meta, files, stats) {
  return { version: GRAPH_CACHE_VERSION, schemaVersion: GRAPH_CACHE_VERSION, graphSchemaVersion: GRAPH_SCHEMA_VERSION,
    storageEngine: 'sqlite-wal', shards: null, cachePath: '.dotdotgod/graph.sqlite', instance: meta.instance,
    generation: meta.generation, generatedAt: meta.generated_at, archiveBodiesIncluded: meta.archive_bodies_included === '1',
    memoryConfig: parseObject(meta.memory_config_json), memoryConfigHash: meta.memory_config_hash, outlineStateHash: meta.outline_state_hash,
    outlinePolicy: JSON.parse(meta.outline_policy_json), committedOutlinePolicy: JSON.parse(meta.committed_outline_policy_json),
    gitCheckpoint: JSON.parse(meta.git_checkpoint_json), localIndexCandidates: JSON.parse(meta.local_index_candidates_json), stats, files };
}

const rowOrder = (a, b) => comparePaths(a.owner_kind, b.owner_kind) || comparePaths(a.owner_path, b.owner_path) || a.seq - b.seq;
function materialize(db) {
  const graph = { nodes: [], edges: [] };
  const refs = new Map();
  const referencesByNode = new Map();
  for (const row of db.prepare('SELECT * FROM file_references ORDER BY seq').iterate()) {
    if (!refs.has(row.owner_path)) refs.set(row.owner_path, new Map());
    const sources = refs.get(row.owner_path);
    if (!sources.has(row.source_node_id)) sources.set(row.source_node_id, []);
    sources.get(row.source_node_id).push({ targetPath: row.target_path, href: row.href,
      ...(row.anchor === null ? {} : { anchor: row.anchor }), relation: row.relation, data: parseObject(row.data_json) });
  }
  for (const row of db.prepare('SELECT * FROM node_contributions').all().sort(rowOrder)) {
    const data = parseObject(row.data_json);
    if (row.owner_kind === 'file') {
      const sources = refs.get(row.owner_path);
      if (sources?.has(row.node_id)) {
        const references = referencesByNode.get(row.node_id) ?? [];
        for (const ref of sources.get(row.node_id)) references.push(ref);
        referencesByNode.set(row.node_id, references);
        data.references = references;
        sources.delete(row.node_id);
      }
    }
    addNode(graph, row.node_id, row.type, data);
  }
  if ([...refs.values()].some((sources) => sources.size)) throw new TypeError('Orphan graph reference');
  for (const row of db.prepare('SELECT * FROM graph_edges').all().sort(rowOrder)) {
    const data = parseObject(row.data_json);
    if (row.edge_key !== JSON.stringify({ source: row.source, target: row.target, relation: row.relation, ...data })) throw new TypeError('Invalid graph edge key');
    addEdge(graph, row.source, row.target, row.relation, data);
  }
  return graph;
}

function readCurrent(db, path, meta, withGraph) {
  try {
    // Detect an incomplete schema even if missing tables happen to own zero rows.
    db.prepare('SELECT owner_kind, owner_path, digest FROM owner_digests LIMIT 0');
    const files = filesOf(db);
    const graph = withGraph ? materialize(db) : undefined;
    const stats = graph ? { nodes: graph.nodes.length, edges: graph.edges.length } : countsOf(db);
    if (String(files.length) !== meta.file_count || String(stats.nodes) !== meta.node_count || String(stats.edges) !== meta.edge_count ||
        !meta.generated_at || !meta.memory_config_hash || !meta.outline_state_hash || !['0', '1'].includes(meta.archive_bodies_included)) throw corrupt(path);
    return { ...descriptor(meta, files, { nodes: stats.nodes, edges: stats.edges }), ...(graph ? { graph } : {}) };
  } catch (error) {
    if (error.code?.startsWith('GRAPH_DB_') || busy(error) || [8, 10, 13, 14].includes(error.errcode & 255)) throw error;
    throw corrupt(path, error);
  }
}

function normalizeError(error, path) {
  if (error.code?.startsWith('GRAPH_DB_')) return error;
  if (busy(error)) return dbError('BUSY', `Structural graph busy: ${path}`, error);
  if ([1, 11, 26].includes(error.errcode & 255)) return corrupt(path, error);
  if (error.code === 'ERR_SQLITE_ERROR' || ['EACCES', 'EPERM'].includes(error.code)) return dbError('UNAVAILABLE', `Structural graph unavailable: ${path}`, error);
  return error;
}

function dbRead(info, run) {
  const { path, wal, shm, main } = info;
  // With no WAL, immutable mode reads the checkpoint without creating sidecars.
  let db;
  try {
    db = database(wal ? path : `${pathToFileURL(path).href}?immutable=1`, { readOnly: true });
    db.exec('PRAGMA trusted_schema=OFF; BEGIN');
    const id = identity(db, path);
    const after = inspectGraphDbPath(dirname(dirname(path)));
    if (!sameFile(main, after.main) || (!wal && after.wal) || (wal && (!sameFile(wal, after.wal) || !sameFile(shm, after.shm)))) {
      throw dbError('BUSY', `Structural graph changed while opening: ${path}`);
    }
    const result = run(db, id);
    // An immutable connection cannot pin the main file against checkpointing.
    const end = inspectGraphDbPath(dirname(dirname(path)));
    if (!sameFile(main, end.main) || (!wal && (end.wal || main.mtimeNs !== end.main.mtimeNs || main.ctimeNs !== end.main.ctimeNs))) {
      throw dbError('BUSY', `Structural graph changed during read: ${path}`);
    }
    return result;
  } catch (error) { throw normalizeError(error, path); }
  finally { db?.close(); }
}

function readLegacy(root) {
  // A v15 shard generation can be GC'd between the manifest and shard reads.
  for (let attempt = 0; attempt < 3; attempt++) {
    const manifest = readGraphManifest(root);
    if (manifest?.version !== 15 || (manifest.schemaVersion ?? manifest.version) !== 15) return null;
    try {
      const graph = readGraphShards(root, manifest);
      return graph ? { ...manifest, storageEngine: 'json-legacy', graph } : null;
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  return null;
}

// Discriminated read result. Legacy is consulted only while SQLite is absent.
// withGraph:false omits expansion, not baseline/count validation.
export function readStructuralGraph(root, { withGraph = true } = {}) {
  const path = graphDbPath(root);
  try {
    let info = inspectGraphDbPath(root);
    if (!info.main) {
      const index = readLegacy(root);
      info = inspectGraphDbPath(root);
      if (!info.main) return index ? { state: 'legacy', base: null, index } : { state: 'missing', base: null };
    }
    return dbRead(info, (db, { meta, current, base }) => current
      ? { state: 'sqlite', base, index: { ...readCurrent(db, info.path, meta, withGraph), indexSizeBytes: info.indexSizeBytes }, targetsChanged: externalTargetsChanged(root, db) }
      : { state: 'schema-mismatch', base, cacheVersion: Number(meta.cache_version) || null, graphSchemaVersion: Number(meta.schema_version) || null });
  } catch (failure) {
    const error = normalizeError(failure, path);
    const state = { GRAPH_DB_CORRUPT: 'corrupt', GRAPH_DB_BUSY: 'busy', GRAPH_DB_UNRECOGNIZED: 'unrecognized', GRAPH_DB_UNSAFE: 'unsafe' }[error.code] ?? 'unavailable';
    return { state, error };
  }
}

function verifyBase(expected, actual) {
  return expected === undefined || (expected === null ? actual === null
    : actual !== null && expected.instance === actual.instance && expected.generation === actual.generation);
}

function stage(root, db, previous, input, instance) {
  const files = [...input.files].sort((a, b) => comparePaths(a.path, b.path));
  const changes = updateGraphOwners(root, db, previous, input, files);
  const { files: fileCount, nodes, edges } = countsOf(db);
  const meta = {
    app_id: APP_ID, authoritative: '1', cache_version: String(GRAPH_CACHE_VERSION), schema_version: String(GRAPH_SCHEMA_VERSION),
    instance, generation: randomUUID(), generated_at: new Date().toISOString(),
    memory_config_json: JSON.stringify(input.memoryConfig), memory_config_hash: input.memoryConfigHash,
    outline_state_hash: input.outlineStateHash, outline_policy_json: JSON.stringify(input.outlinePolicy ?? null),
    committed_outline_policy_json: JSON.stringify(input.committedOutlinePolicy ?? null),
    git_checkpoint_json: JSON.stringify(input.gitCheckpoint ?? null), local_index_candidates_json: JSON.stringify(input.localIndexCandidates ?? []),
    archive_bodies_included: input.archiveBodiesIncluded ? '1' : '0',
    file_count: String(fileCount), node_count: String(nodes), edge_count: String(edges),
  };
  const putMeta = db.prepare('INSERT INTO meta VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value WHERE value<>excluded.value');
  for (const [key, value] of Object.entries(meta)) putMeta.run(key, value);
  const { checkTargets, ...metrics } = changes;
  return { publication: { ...descriptor(meta, files, { nodes, edges }), incremental: metrics,
    rowsWritten: db.prepare('SELECT total_changes() AS count').get().count }, checkTargets };
}

function checked(input, options, staged) {
  return input.checkInputs() !== false && staged.checkTargets() && options.checkReady?.() !== false;
}

function initial(root, path, options, makeInput) {
  if (!verifyBase(options.base, null)) return null;
  const input = makeInput(null);
  if (!input) return null;
  const tmp = join(dirname(path), `graph.${process.pid}.${randomUUID()}.sqlite.tmp`);
  const parent = stat(dirname(path));
  closeSync(openSync(tmp, 'wx', 0o600));
  const temporary = stat(tmp);
  let db, published = false;
  try {
    db = database(tmp);
    db.exec('PRAGMA journal_mode=DELETE; BEGIN IMMEDIATE');
    db.exec(schema);
    const staged = stage(root, db, null, input, randomUUID());
    if (!checked(input, options, staged)) return null;
    db.exec('COMMIT');
    // Build the data in DELETE mode, establish the WAL header before publication,
    // then close cleanly so no temporary sidecar is part of the rename.
    db.exec('PRAGMA journal_mode=WAL');
    db.close();
    db = null;
    if (!checked(input, options, staged)) return null;
    if (inspectGraphDbPath(root).main || !sameFile(parent, stat(dirname(path))) || !sameFile(temporary, stat(tmp))) return null;
    renameSync(tmp, path);
    published = true;
    return { ...staged.publication, indexSizeBytes: Number(stat(path).size), walBytes: 0 };
  } finally {
    db?.close();
    if (!published && sameFile(parent, stat(dirname(path))) && sameFile(temporary, stat(tmp))) unlinkSync(tmp);
  }
}

function established(root, info, options, makeInput) {
  const { path, main } = info;
  // Prove ownership without allowing SQLite to recover or modify unknown data.
  dbRead(info, () => {});
  let db = database(`${pathToFileURL(path).href}?mode=rw`);
  try {
    db.exec(`PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=${options.nonblocking ? 0 : 5000}`);
    if (!sameFile(main, inspectGraphDbPath(root).main)) return null;
    const wasWal = db.prepare('PRAGMA journal_mode').get().journal_mode === 'wal';
    // Retain the old DELETE-mode cache's exclusive lock after a successful
    // rebuild so the WAL header switch cannot race another writer.
    if (!wasWal) db.exec('PRAGMA locking_mode=EXCLUSIVE');
    db.exec('BEGIN IMMEDIATE');
    const { meta, current, base } = identity(db, path);
    if (!verifyBase(options.base, base) || options.checkReady?.() === false) return null;
    const previous = current ? readCurrent(db, path, meta, false) : null;
    const input = makeInput(previous);
    if (!input) return null;
    if (!current) {
      for (const table of tables) db.exec(`DROP TABLE IF EXISTS ${table}`);
      db.exec(schema);
    }
    const staged = stage(root, db, previous, input, meta.instance || randomUUID());
    if (!checked(input, options, staged) || !sameFile(main, inspectPath(root, !wasWal).main)) return null;
    db.exec('COMMIT');
    if (!wasWal) {
      db.exec('PRAGMA journal_mode=WAL');
      db.close();
      db = null;
    }
    const committed = inspectGraphDbPath(root);
    return { ...staged.publication, indexSizeBytes: committed.indexSizeBytes, walBytes: Number(committed.wal?.size ?? 0n) };
  } finally { db?.close(); }
}

// makeInput(previous) runs under the init lock or BEGIN IMMEDIATE, synchronously.
// Return null to skip publishing, or {files, config, memoryConfig, memoryConfigHash,
// archiveBodiesIncluded, gitCheckpoint, localIndexCandidates, outlineStateHash, outlinePolicy (expected),
// committedOutlinePolicy, readOutlines(), content: Map, readContent(path), checkInputs()}.
// File tuples use index/files names plus isSymlink. readContent must verify the tuple's
// hash. checkInputs must recheck source inventory/identity, config and outline state.
// base is readStructuralGraph().base; omit only when rescanning under the lock.
// Null return: stale base, not ready, changed inputs, no-op, or nonblocking contention.
export function publishStructuralGraph(root, makeInput, options = {}) {
  root = resolve(root);
  if (options.checkReady?.() === false) return null;
  const path = graphDbPath(root);
  try {
    let info = inspectGraphDbPath(root);
    if (info.main) return established(root, info, options, makeInput);
    const release = acquireGraphLock(root, options.nonblocking, '.dotdotgod/graph.init.lock');
    if (!release) return null;
    try {
      info = inspectGraphDbPath(root);
      if (!info.main) return initial(root, path, options, makeInput);
    } finally { release(); }
    return established(root, info, options, makeInput);
  } catch (failure) {
    const error = normalizeError(failure, path);
    if (options.nonblocking && error.code === 'GRAPH_DB_BUSY') return null;
    throw error;
  }
}
