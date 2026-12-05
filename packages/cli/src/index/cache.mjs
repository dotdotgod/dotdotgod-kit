import { createHash } from 'node:crypto';
import { lstatSync, realpathSync } from 'node:fs';
import { basename, join } from 'node:path';
import { parseCommon } from '../cli/usage.mjs';
import { CACHE_DIR, CACHE_VERSION, MANIFEST_FILE, rel } from '../primitives.mjs';
import { readMemoryConfig, memoryConfigSummary } from '../memory/config.mjs';
import { graphStats } from '../graph/store.mjs';
import { publishStructuralGraph, readStructuralGraph } from '../graph/sqlite-store.mjs';
import { assertIndexSource, cacheFile, configuredLocalIndexCandidates, discoverIndexPaths, eligibleIndexPaths, missingPath, safeSegments, StructuralInputRace, verifyIndexSource } from './files.mjs';
import { readGitProof } from './git-checkpoint.mjs';
import { buildGraph } from '../graph/extract.mjs';
import { buildOutlines, outlineRecord, readLegacyOutlines } from '../symbols/store.mjs';
import { DECLARATIONS, EXTRACTOR_ID, LANGUAGE_EXTENSIONS } from '../symbols/languages.mjs';
import { parserIdentity } from '../symbols/runtime.mjs';
import { addOutlineGraph } from '../symbols/graph.mjs';
import { incrementalIndexStatus, inspectIndexPath, openReadOnly } from '../storage/index-store.mjs';

const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const orderedKeys = (value) => Array.isArray(value) ? value.map(orderedKeys) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, orderedKeys(value[key])])) : value;
const schemaOf = (index) => index?.schemaVersion ?? index?.version ?? null;
const compatible = (index) => schemaOf(index) === CACHE_VERSION && index.version === CACHE_VERSION;
const extracts = (path) => path.endsWith('.md') || basename(path) === 'package.json';

function withOutlineState(root, run) {
  const store = openReadOnly(root);
  if (!store) {
    const legacy = inspectIndexPath(root).exists ? null : readLegacyOutlines(root);
    const rows = legacy?.files.map(({ path, hash, status }) => [path, hash, status]).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
    return run(legacy ? digest([legacy.policy, ...rows]) : 'none', legacy?.policy, () => legacy?.files ?? []);
  }
  try {
    const policy = store.meta('outline_policy');
    const rows = store.sql("SELECT path, sha256, status FROM files WHERE kind='code' ORDER BY path").all();
    return run(digest([policy, ...rows.map(({ path, sha256, status }) => [path, sha256, status])]), policy,
      () => store.files('code').filter((file) => file.status === 'parsed').map((file) => outlineRecord(store, file)));
  } finally { store.close(); }
}

function fileSnapshot(root, manifest, { incremental, publication, forceHashPaths = [], collectContent, config = readMemoryConfig(root) }) {
  const memoryConfig = memoryConfigSummary(config);
  const memoryConfigHash = digest(orderedKeys(memoryConfig));
  const old = new Map((Array.isArray(manifest?.files) ? manifest.files : []).map((file) => [file.path, file]));
  const local = eligibleIndexPaths(configuredLocalIndexCandidates(root, config), config);
  const checkpoint = manifest?.gitCheckpoint;
  const priorLocal = manifest?.localIndexCandidates;
  const fastOptions = incremental && compatible(manifest) && manifest.memoryConfigHash === memoryConfigHash && checkpoint &&
    Array.isArray(priorLocal) && priorLocal.every(safeSegments) ? { checkpoint, memberPaths: [...priorLocal, ...local] } : null;
  const fast = fastOptions && readGitProof(root, fastOptions);
  const proof = fast || (publication ? readGitProof(root) : null);
  const affected = fast && new Set([...fast.delta, ...checkpoint.symlinkCandidates, ...priorLocal, ...local]);
  // Seeds can verify existing members but cannot override a removal from discovery.
  const forced = new Set(forceHashPaths);
  const seeds = fast ? [...forced].filter((path) => old.has(path) && !affected.has(path)) : [];
  const paths = fast ? eligibleIndexPaths([...affected, ...seeds], config) : discoverIndexPaths(root, config, local);
  const members = fast && new Set([...fast.members, ...local, ...seeds]);
  const records = new Map();
  const content = new Map();
  const changed = [];
  const files = fast ? new Map(old) : new Map();
  const symlinks = new Set();
  for (const path of paths) {
    files.delete(path);
    if (fast && !members.has(path)) continue;
    const record = verifyIndexSource(root, path, config, { keepContent: collectContent && extracts(path), onSymlink: () => symlinks.add(path),
      previous: incremental && !fast && !forced.has(path) ? old.get(path) : undefined });
    records.set(path, record?.source);
    if (!record) continue;
    files.set(path, record.file);
    if (record.content !== undefined) content.set(path, record.content);
    if (old.get(path)?.sha256 !== record.file.sha256) changed.push(path);
  }
  return { config, memoryConfig, memoryConfigHash, records, content, changed, paths, local, proof, fastOptions: fast ? fastOptions : null, symlinks,
    files: [...files.keys()].sort().map((path) => files.get(path)), removed: [...old.keys()].filter((path) => !files.has(path)),
    gitCheckpoint: proof ? { ...proof.state, symlinkCandidates: [...symlinks].sort() } : null };
}

function refreshReason(manifest, snapshot, outlineStateHash, targetsChanged) {
  if (!manifest) return 'missing';
  if (!compatible(manifest)) return 'schema-mismatch';
  if (manifest.memoryConfigHash !== snapshot.memoryConfigHash) return 'config-changed';
  if (snapshot.removed.length) return 'content-removed';
  if (snapshot.changed.length) return 'content-changed';
  if (manifest.outlineStateHash !== outlineStateHash) return 'outline-changed';
  return targetsChanged ? 'targets-changed' : 'fresh';
}

function expectedOutlinePolicy(snapshot, committedPolicy) {
  if (!committedPolicy) return null;
  try {
    const { config, files } = snapshot;
    const ignores = files.filter(({ path, isSymlink }) => basename(path) === '.gitignore' && !isSymlink).map(({ path, sha256 }) => [path, sha256]);
    return digest({ areas: config.areas, ignores, extractor: EXTRACTOR_ID, declarations: DECLARATIONS, extensions: LANGUAGE_EXTENSIONS, parser: parserIdentity() });
  } catch { return null; } // The outline runtime is optional for structural extraction.
}

function snapshotContent(root, snapshot) {
  const hashes = new Map(snapshot.files.map(({ path, sha256 }) => [path, sha256]));
  return (path) => {
    const record = verifyIndexSource(root, path, snapshot.config, { keepContent: true });
    if (!record || record.file.sha256 !== hashes.get(path)) throw new StructuralInputRace(`Source changed before structural extraction: ${path}`);
    if (!snapshot.records.has(path)) snapshot.records.set(path, record.source);
    return record.content;
  };
}

export function buildIndex(root, previous = readIndex(root)) {
  root = realpathSync(root);
  const startedAt = Date.now();
  const snapshot = fileSnapshot(root, previous, { collectContent: true });
  const { config, files, content, memoryConfig, memoryConfigHash, changed, removed } = snapshot;
  return withOutlineState(root, (outlineStateHash, policy, readOutlines) => {
    const graph = buildGraph(root, files.map(({ path }) => join(root, path)), config, content);
    if (policy && policy === expectedOutlinePolicy(snapshot, policy)) {
      const hashes = new Map(files.map(({ path, sha256 }) => [path, sha256]));
      addOutlineGraph(graph, { files: readOutlines().filter((file) => file.status === 'parsed' && hashes.get(file.path) === file.hash) });
    }
    return { version: CACHE_VERSION, schemaVersion: CACHE_VERSION, generatedAt: new Date().toISOString(),
      archiveBodiesIncluded: archiveBodiesIncluded(config), memoryConfig, memoryConfigHash, outlineStateHash, files, graph, stats: graphStats(graph),
      gitCheckpoint: snapshot.gitCheckpoint, incremental: { enabled: true, fullRebuild: true, changedFiles: changed.length + removed.length,
        refreshReason: refreshReason(previous, snapshot, outlineStateHash), elapsedMs: Date.now() - startedAt } };
  });
}

export function readIndex(root) {
  const result = readStructuralGraph(realpathSync(root));
  if (result.error) throw result.error;
  return result.index ?? null;
}

const archiveBodiesIncluded = (config) => config.areas.some((area) => area.id === 'archive-body' && area.includeBodiesByDefault !== false);
const legacyPath = `${CACHE_DIR}/${MANIFEST_FILE}`;
const sameBase = (index, base) => Boolean(base && index?.instance === base.instance && index?.generation === base.generation);

function statusOf(root, result, snapshot, reason) {
  const { index, state } = result;
  const incrementalIndex = incrementalIndexStatus(root);
  const stale = [...snapshot.changed, ...snapshot.removed];
  const ok = reason === 'fresh';
  const structuralEngine = index?.storageEngine ?? (state === 'schema-mismatch' ? 'sqlite-wal' : null);
  return { incrementalIndex, indexEngine: incrementalIndex.present ? 'sqlite-wal' : null, structuralEngine,
    ok, status: ok ? 'fresh' : state === 'missing' ? 'missing' : result.error ? 'unavailable' : 'stale',
    cachePath: structuralEngine === 'json-legacy' ? legacyPath : rel(root, cacheFile(root)),
    indexedFiles: index?.files?.length ?? 0, currentFiles: snapshot.files.length, staleFiles: index ? stale.length : snapshot.files.length,
    ...(index ? { examples: stale.slice(0, 10), graph: index.graph ? graphStats(index.graph) : index.stats } : {}),
    ...(index?.indexSizeBytes == null ? {} : { indexSizeBytes: index.indexSizeBytes, shards: index.shards }),
    archiveBodiesIncluded: index?.archiveBodiesIncluded === true, schemaVersion: schemaOf(index) ?? result.cacheVersion ?? null,
    expectedSchemaVersion: CACHE_VERSION, schemaOk: state === 'sqlite', reason };
}

// Explicit verification is independent of stat hints; validate uses the full path lists.
export function verifyIndex(root, config) {
  root = realpathSync(root);
  const result = readStructuralGraph(root);
  const { index, state, error, targetsChanged } = result;
  const snapshot = fileSnapshot(root, index, { config });
  const reason = state === 'sqlite' ? withOutlineState(root, (hash) => refreshReason(index, snapshot, hash, targetsChanged))
    : state === 'legacy' ? 'schema-mismatch' : state;
  return { status: statusOf(root, result, snapshot, reason), changed: snapshot.changed, removed: snapshot.removed, error,
    indexedPaths: new Set(index?.files?.map(({ path }) => path)) };
}

export function getStatus(root) {
  return verifyIndex(root).status;
}

function assertPublishInputs(root, snapshot, outlineStateHash) {
  const config = readMemoryConfig(root);
  const local = eligibleIndexPaths(configuredLocalIndexCandidates(root, config), config);
  if (snapshot.memoryConfigHash !== digest(orderedKeys(memoryConfigSummary(config)))) throw new StructuralInputRace('Configuration changed during structural indexing.');
  if (outlineStateHash !== withOutlineState(root, (hash) => hash)) throw new StructuralInputRace('Outline index changed during structural indexing.');
  const proof = readGitProof(root, snapshot.fastOptions ?? undefined);
  if (digest(proof) !== digest(snapshot.proof) || digest(local) !== digest(snapshot.local) ||
    (!snapshot.fastOptions && digest(discoverIndexPaths(root, config, local)) !== digest(snapshot.paths))) {
    throw new StructuralInputRace('Git state or source membership changed during structural indexing.');
  }
  const symlinks = new Set();
  for (const [path, source] of snapshot.records) assertIndexSource(root, path, config, source, () => symlinks.add(path));
  if (digest([...symlinks].sort()) !== digest([...snapshot.symlinks].sort())) throw new StructuralInputRace('Source aliases changed during structural indexing.');
}

function refreshOnce(root, options, forcePublish, ready) {
  const startedAt = Date.now();
  const { cachedIndex, nonblocking, forceHashPaths } = options;
  if (!ready()) return null;
  const result = readStructuralGraph(root, { withGraph: false });
  if (result.error) throw result.error;
  const { index: previous, state, base, targetsChanged } = result;
  let snapshot, reason;
  if (state === 'sqlite' && !forcePublish) {
    snapshot = fileSnapshot(root, previous, { incremental: true, publication: true, forceHashPaths });
    reason = withOutlineState(root, (hash) => refreshReason(previous, snapshot, hash, targetsChanged));
    if (reason === 'fresh') {
      // A matching in-memory graph avoids expanding any SQLite graph rows.
      const current = sameBase(cachedIndex, base) && cachedIndex.graph ? { ...previous, graph: cachedIndex.graph }
        : readCommitted(root, base);
      if (!ready()) return null;
      const index = { ...current, files: snapshot.files };
      return { status: statusOf(root, { ...result, index }, snapshot, 'fresh'), index,
        metadata: { cacheRefreshed: false, elapsedMs: Date.now() - startedAt, refreshReason: 'fresh', schemaVersion: CACHE_VERSION } };
    }
  }
  const published = publishStructuralGraph(root, (locked) => {
    snapshot ??= fileSnapshot(root, locked, { publication: true, forceHashPaths, collectContent: true });
    return withOutlineState(root, (outlineStateHash, policy) => {
      reason = locked ? refreshReason(locked, snapshot, outlineStateHash, targetsChanged)
        : state === 'missing' ? 'missing' : 'schema-mismatch';
      const { config, files, memoryConfig, memoryConfigHash, gitCheckpoint, local, content } = snapshot;
      return { files, config, memoryConfig, memoryConfigHash, archiveBodiesIncluded: archiveBodiesIncluded(config),
        gitCheckpoint, localIndexCandidates: local, outlineStateHash, outlinePolicy: expectedOutlinePolicy(snapshot, policy), committedOutlinePolicy: policy ?? null,
        content, readContent: snapshotContent(root, snapshot), readOutlines: () => withOutlineState(root, (hash, _policy, outlines) => {
          if (hash !== outlineStateHash) throw new StructuralInputRace('Outline index changed during structural indexing.');
          return outlines();
        }), checkInputs: () => { assertPublishInputs(root, snapshot, outlineStateHash); } };
    });
  }, { base, nonblocking, checkReady: ready });
  if (!published) return null;
  const elapsedMs = Date.now() - startedAt;
  const incremental = { enabled: true, ...published.incremental, refreshReason: reason, elapsedMs };
  const manifest = { ...published, incremental };
  if (forcePublish) return { manifest };
  const current = readCommitted(root, published);
  if (!ready()) return null;
  const index = { ...manifest, graph: current.graph };
  const status = statusOf(root, { state: 'sqlite', index }, { ...snapshot, changed: [], removed: [] }, 'fresh');
  const { indexSizeBytes, walBytes } = published;
  const metadata = { cacheRefreshed: true, previousStatus: state === 'missing' ? 'missing' : 'stale', previousReason: reason,
    refreshReason: reason, changedFiles: incremental.changedFiles, fullRebuild: incremental.fullRebuild,
    indexedFiles: index.files.length, indexSizeBytes, walBytes, elapsedMs, indexElapsedMs: incremental.elapsedMs,
    schemaVersion: CACHE_VERSION, archiveBodiesIncluded: index.archiveBodiesIncluded };
  return { status, index, metadata, manifest };
}

function readCommitted(root, base) {
  const read = readStructuralGraph(root);
  if (read.error) throw read.error;
  if (!sameBase(read.index, base) || read.targetsChanged) {
    throw new StructuralInputRace('Structural graph changed during materialization.');
  }
  return read.index;
}

const pause = new Int32Array(new SharedArrayBuffer(4));
function refresh(requestedRoot, options, forcePublish = false) {
  const root = realpathSync(requestedRoot);
  const rootStat = lstatSync(root, { bigint: true });
  // Retries belong to the original root and must not retarget a replacement.
  let canceled = false;
  const ready = () => {
    if (canceled) return false;
    if (options.checkReady?.() === false) { canceled = true; return false; }
    try {
      const live = lstatSync(root, { bigint: true });
      canceled = rootStat.dev !== live.dev || rootStat.ino !== live.ino || realpathSync(requestedRoot) !== root;
    } catch (error) { if (!missingPath(error)) throw error; canceled = true; }
    return !canceled;
  };
  for (let attempt = 0; ; attempt++) {
    try {
      const result = refreshOnce(root, options, forcePublish, ready);
      if (result || options.nonblocking) return result;
      throw new StructuralInputRace('Structural graph publication was superseded or canceled.');
    } catch (error) {
      const busy = error.code === 'GRAPH_DB_BUSY';
      if (!busy && !(error instanceof StructuralInputRace)) throw error;
      if (options.nonblocking) return null;
      if (attempt || canceled) throw error;
      if (busy) Atomics.wait(pause, 0, 0, 10);
    }
  }
}

export function readFreshIndex(root, options = {}) {
  return refresh(root, options);
}

export function refreshStructuralIndexIfStale(root, options = {}) {
  return refresh(root, options);
}

// A detached build may predate another writer. Rebuild against the authoritative base under the lock.
export function writeIndex(root, _index) {
  return refresh(root, {}, true).manifest;
}

export async function runIndex(argv) {
  const options = parseCommon(argv);
  const preflight = readStructuralGraph(realpathSync(options.root), { withGraph: false });
  if (preflight.error && preflight.error.code !== 'GRAPH_DB_BUSY') throw preflight.error;
  const outlines = await buildOutlines(options.root);
  const { cachePath, storageEngine, schemaVersion, files, stats, indexSizeBytes, walBytes, shards, incremental, archiveBodiesIncluded, memoryConfig } = writeIndex(options.root);
  const result = { ok: true, cachePath, storageEngine, schemaVersion, indexedFiles: files.length,
    outlines: { refresh: outlines.refresh, unsupported: outlines.files.filter((file) => file.status === 'unsupported').map((file) => file.path), partial: outlines.files.filter((file) => file.status === 'partial').map((file) => file.path) },
    ...stats, indexSizeBytes, walBytes, shards, incremental, archiveBodiesIncluded, memoryConfig };
  if (options.json) console.log(JSON.stringify(result, null, 2));
  else console.log(`✅ index written (${result.indexedFiles} files, ${result.nodes} nodes, ${result.edges} edges, ${(result.indexSizeBytes / 1024).toFixed(1)} KiB, cache: ${result.cachePath})`);
}

export function runStatus(argv) {
  const options = parseCommon(argv);
  const status = getStatus(options.root);
  if (options.json) console.log(JSON.stringify(status, null, 2));
  else {
    console.log(`dotdotgod index status: ${status.status} (${status.indexedFiles}/${status.currentFiles} files, cache: ${status.cachePath})`);
    const index = status.incrementalIndex;
    if (index.present) console.log(`SQLite WAL: ${index.docsChunks} docs chunks, ${index.codeChunks} code chunks, ${index.vectorsCount} vectors, ${index.dirtyQueueCount} queued, HNSW ${index.hnswActiveNodes} active/${index.hnswTombstones} tombstoned${index.workerLease?.active ? `, worker PID ${index.workerLease.pid}` : ''}`);
  }
  process.exit(status.ok ? 0 : 1);
}

export function graphSummary(index) {
  const graph = index?.graph ?? { nodes: [], edges: [] };
  const byType = graph.nodes.reduce((acc, node) => ({ ...acc, [node.type]: (acc[node.type] ?? 0) + 1 }), {});
  const byRelation = graph.edges.reduce((acc, edge) => ({ ...acc, [edge.relation]: (acc[edge.relation] ?? 0) + 1 }), {});
  return { nodes: graph.nodes.length, edges: graph.edges.length, byType, byRelation };
}
