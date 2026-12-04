import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { basename, join } from 'node:path';
import { parseCommon } from '../cli/usage.mjs';
import { CACHE_VERSION, rel } from '../primitives.mjs';
import { readMemoryConfig, memoryConfigSummary } from '../memory/config.mjs';
import { acquireGraphLock, addEdge, addNode, graphStats, publishGraph, readGraphManifest, readGraphShards } from '../graph/store.mjs';
import { assertIndexSource, cacheFile, collectIndexFiles, verifyIndexSource } from './files.mjs';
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

function fileSnapshot(root, manifest, { mode, forceHashPaths = [], collectContent, config = readMemoryConfig(root) }) {
  const memoryConfig = memoryConfigSummary(config);
  const memoryConfigHash = digest(orderedKeys(memoryConfig));
  const old = new Map((Array.isArray(manifest?.files) ? manifest.files : []).map((file) => [file.path, file]));
  const forced = new Set(forceHashPaths);
  const records = new Map();
  const missing = new Set();
  const content = new Map();
  const changed = [];
  const files = [];
  for (const abs of collectIndexFiles(root, config, { candidatesOnly: true })) {
    const path = rel(root, abs);
    const record = verifyIndexSource(root, path, config, old.get(path), { mode, force: forced.has(path), keepContent: collectContent && extracts(path) });
    if (!record) { missing.add(path); continue; }
    records.set(path, record.source);
    files.push(record.file);
    if (record.content !== undefined) content.set(path, record.content);
    if (old.get(path)?.sha256 !== record.file.sha256) changed.push(path);
    old.delete(path);
  }
  return { config, memoryConfig, memoryConfigHash, files, records, missing, content, changed, removed: [...old.keys()] };
}

function refreshReason(manifest, snapshot, outlineStateHash) {
  if (!manifest) return 'missing';
  if (!compatible(manifest)) return 'schema-mismatch';
  if (manifest.memoryConfigHash !== snapshot.memoryConfigHash) return 'config-changed';
  if (snapshot.removed.length) return 'content-removed';
  if (snapshot.changed.length) return 'content-changed';
  if (manifest.outlineStateHash !== outlineStateHash) return 'outline-changed';
  return 'fresh';
}

function nodeOwnedByPath(node, paths) {
  return paths.has(node.path) || paths.has(node.id?.replace(/^file:/, '')) || paths.has(node.id?.replace(/^test:/, ''));
}

function mergeIncrementalGraph(previousGraph, changedGraph, changedPaths) {
  if (!previousGraph) return changedGraph;
  const changedSet = new Set(changedPaths);
  const changedNodeIds = new Set(previousGraph.nodes.filter((node) => nodeOwnedByPath(node, changedSet)).map((node) => node.id));
  for (const node of changedGraph.nodes) if (nodeOwnedByPath(node, changedSet)) changedNodeIds.add(node.id);
  const graph = { nodes: [], edges: [] };
  for (const node of previousGraph.nodes) if (!changedNodeIds.has(node.id) && !nodeOwnedByPath(node, changedSet)) addNode(graph, node.id, node.type, Object.fromEntries(Object.entries(node).filter(([key]) => key !== 'id' && key !== 'type')));
  for (const edge of previousGraph.edges) if (!changedNodeIds.has(edge.source) && !changedNodeIds.has(edge.target)) addEdge(graph, edge.source, edge.target, edge.relation, Object.fromEntries(Object.entries(edge).filter(([key]) => key !== 'source' && key !== 'target' && key !== 'relation')));
  for (const node of changedGraph.nodes) addNode(graph, node.id, node.type, Object.fromEntries(Object.entries(node).filter(([key]) => key !== 'id' && key !== 'type')));
  for (const edge of changedGraph.edges) addEdge(graph, edge.source, edge.target, edge.relation, Object.fromEntries(Object.entries(edge).filter(([key]) => key !== 'source' && key !== 'target' && key !== 'relation')));
  return graph;
}

function buildFromSnapshot(root, previous, snapshot, reason, outlineStateHash, policy, readOutlineFiles, startedAt) {
  const { files, records, content, config, memoryConfig, memoryConfigHash, changed, removed } = snapshot;
  const fullRebuild = !previous?.graph || !compatible(previous) || previous.memoryConfigHash !== memoryConfigHash;
  const changedPaths = [...changed, ...removed];
  const selected = new Set(changed);
  const inputs = fullRebuild ? files : files.filter(({ path }) => selected.has(path));
  for (const file of inputs) {
    if (!extracts(file.path) || content.has(file.path)) continue;
    const record = verifyIndexSource(root, file.path, config, null, { mode: 'verify', keepContent: true });
    if (record?.file.sha256 !== file.sha256) throw new Error(`Source changed before structural extraction: ${file.path}`);
    content.set(file.path, record.content);
    records.set(file.path, record.source);
  }
  const extracted = buildGraph(root, inputs.map(({ path }) => join(root, path)), config, content);
  const rawGraph = fullRebuild ? extracted : mergeIncrementalGraph(previous.graph, extracted, changedPaths);
  const graph = { nodes: rawGraph.nodes.filter((node) => !['symbol', 'unresolved_import'].includes(node.type)), edges: rawGraph.edges.filter((edge) => !['declares_symbol', 'contains_symbol', 'imports'].includes(edge.relation)) };
  let currentPolicy;
  if (policy) {
    try {
      // Same identity as outlinePolicy(), using the verified policy-file hashes, not another discovery/read pass.
      const ignores = files.filter(({ path }) => (path === '.gitignore' || path.endsWith('/.gitignore')) && !records.get(path)?.symlink).map(({ path, sha256 }) => [path, sha256]);
      currentPolicy = digest({ areas: config.areas, ignores, extractor: EXTRACTOR_ID, declarations: DECLARATIONS, extensions: LANGUAGE_EXTENSIONS, parser: parserIdentity() });
    } catch { /* The outline runtime is optional for structural extraction. */ }
  }
  if (policy && policy === currentPolicy) {
    const hashes = new Map(files.map(({ path, sha256 }) => [path, sha256]));
    addOutlineGraph(graph, { files: readOutlineFiles().filter((file) => file.status === 'parsed' && hashes.get(file.path) === file.hash) });
  }
  const archiveBodiesIncluded = config.areas.some((area) => area.id === 'archive-body' && area.includeBodiesByDefault !== false);
  return { version: CACHE_VERSION, schemaVersion: CACHE_VERSION, generatedAt: new Date().toISOString(), archiveBodiesIncluded,
    memoryConfig, memoryConfigHash, outlineStateHash, files, graph, stats: graphStats(graph),
    incremental: { enabled: true, fullRebuild, changedFiles: changedPaths.length, refreshReason: reason, elapsedMs: Date.now() - startedAt } };
}

export function buildIndex(root, previous = readIndex(root)) {
  root = realpathSync(root);
  const startedAt = Date.now();
  const snapshot = fileSnapshot(root, previous, { mode: 'verify', collectContent: true });
  return withOutlineState(root, (hash, policy, outlines) => buildFromSnapshot(root, previous, snapshot, refreshReason(previous, snapshot, hash), hash, policy, outlines, startedAt));
}

export function readIndexFromManifest(root, manifest, { cachedIndex } = {}) {
  for (let attempt = 0; manifest && attempt <= 2; attempt++) {
    try {
      const graph = manifest.generation && cachedIndex?.generation === manifest.generation && cachedIndex.memoryConfigHash === manifest.memoryConfigHash && compatible(manifest)
        ? cachedIndex.graph : readGraphShards(root, manifest);
      return graph ? { ...manifest, graph } : null;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      if (attempt < 2) manifest = readGraphManifest(root);
    }
  }
  return null;
}

export function readIndex(root) {
  root = realpathSync(root);
  return readIndexFromManifest(root, readGraphManifest(root));
}

function statusOf(root, index, snapshot, reason, stats = index?.graph) {
  const incrementalIndex = incrementalIndexStatus(root);
  const stale = [...snapshot.changed, ...snapshot.removed];
  const ok = reason === 'fresh';
  return { incrementalIndex, indexEngine: incrementalIndex.present ? 'sqlite-wal' : null,
    ok, status: ok ? 'fresh' : index ? 'stale' : 'missing', cachePath: rel(root, cacheFile(root)),
    indexedFiles: index?.files?.length ?? 0, currentFiles: snapshot.files.length, staleFiles: index ? stale.length : snapshot.files.length,
    ...(index ? { examples: stale.slice(0, 10), graph: graphStats(stats) } : {}),
    archiveBodiesIncluded: index?.archiveBodiesIncluded === true, schemaVersion: schemaOf(index), expectedSchemaVersion: CACHE_VERSION,
    schemaOk: Boolean(index && compatible(index)), reason };
}

// Explicit verification is independent of stat hints; validate uses the full path lists.
export function verifyIndex(root, config) {
  root = realpathSync(root);
  const index = readIndex(root);
  const snapshot = fileSnapshot(root, index, { mode: 'verify', config });
  const reason = withOutlineState(root, (hash) => refreshReason(index, snapshot, hash));
  return { status: statusOf(root, index, snapshot, reason), changed: snapshot.changed, removed: snapshot.removed,
    indexedPaths: new Set(index?.files?.map(({ path }) => path)) };
}

export function getStatus(root) {
  return verifyIndex(root).status;
}

function assertPublishInputs(root, snapshot, paths, outlineStateHash) {
  for (const path of paths) assertIndexSource(root, path, snapshot.config, snapshot.records.get(path));
  if (snapshot.memoryConfigHash !== digest(orderedKeys(memoryConfigSummary(readMemoryConfig(root))))) throw new Error('Configuration changed during structural indexing.');
  if (outlineStateHash !== withOutlineState(root, (hash) => hash)) throw new Error('Outline index changed during structural indexing.');
}

function refresh(root, options, forcePublish = false) {
  root = realpathSync(root);
  const startedAt = Date.now();
  const { cachedIndex, nonblocking, checkReady, forceHashPaths } = options;
  const scan = (manifest) => fileSnapshot(root, manifest, { mode: forcePublish ? 'verify' : 'fast', forceHashPaths, collectContent: true });
  let manifest = readGraphManifest(root);
  let snapshot;
  let reason;
  let index;
  if (manifest && !forcePublish) {
    snapshot = scan(manifest);
    reason = withOutlineState(root, (hash) => refreshReason(manifest, snapshot, hash));
    if (reason === 'fresh') {
      index = readIndexFromManifest(root, manifest, { cachedIndex });
      if (index && index.generation === manifest.generation) {
        index.files = snapshot.files;
        return { status: statusOf(root, index, snapshot, 'fresh'), index,
          metadata: { cacheRefreshed: false, elapsedMs: Date.now() - startedAt, refreshReason: 'fresh', schemaVersion: CACHE_VERSION } };
      }
    }
  }
  if (checkReady && !checkReady()) return null;
  const release = acquireGraphLock(root, nonblocking);
  if (!release) return null;
  try {
    const authoritative = readGraphManifest(root);
    const sameBase = manifest?.generation && manifest.generation === authoritative?.generation && manifest.generatedAt === authoritative.generatedAt
      && manifest.version === authoritative.version && manifest.schemaVersion === authoritative.schemaVersion
      && manifest.memoryConfigHash === authoritative.memoryConfigHash && manifest.outlineStateHash === authoritative.outlineStateHash;
    if (!snapshot || !sameBase) snapshot = scan(authoritative);
    manifest = authoritative;
    const previous = readIndexFromManifest(root, manifest);
    const built = withOutlineState(root, (hash, policy, outlines) => {
      reason = refreshReason(previous, snapshot, hash);
      if (!forcePublish && reason === 'fresh') return null;
      return buildFromSnapshot(root, previous, snapshot, reason, hash, policy, outlines, startedAt);
    });
    if (!built) {
      // If the optimistic snapshot is reused, the writer window must not turn it into stale success.
      if (sameBase) assertPublishInputs(root, snapshot, [...snapshot.records.keys(), ...snapshot.missing], previous.outlineStateHash);
      index = { ...previous, files: snapshot.files };
      return { status: statusOf(root, index, snapshot, 'fresh'), index,
        metadata: { cacheRefreshed: false, elapsedMs: Date.now() - startedAt, refreshReason: 'fresh', schemaVersion: CACHE_VERSION } };
    }
    const published = publishGraph(root, built, () => {
      assertPublishInputs(root, snapshot, [...snapshot.records.keys(), ...snapshot.missing], built.outlineStateHash);
      return !checkReady || checkReady();
    });
    if (!published) return null;
    index = { ...built, generation: published.generation };
    const { indexSizeBytes, manifestBytes, shardBytes } = published;
    const status = statusOf(root, index, { ...snapshot, changed: [], removed: [] }, 'fresh');
    const metadata = { cacheRefreshed: true, previousStatus: previous ? 'stale' : 'missing', previousReason: reason,
      refreshReason: reason, changedFiles: built.incremental.changedFiles, fullRebuild: built.incremental.fullRebuild,
      indexedFiles: index.files.length, indexSizeBytes, manifestBytes, shardBytes, elapsedMs: Date.now() - startedAt,
      indexElapsedMs: built.incremental.elapsedMs, schemaVersion: CACHE_VERSION, archiveBodiesIncluded: index.archiveBodiesIncluded };
    return { status, index, metadata, manifest: published };
  } finally { release(); }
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
  const outlines = await buildOutlines(options.root);
  const { index, manifest } = refresh(options.root, {}, true);
  const result = { ok: true, cachePath: rel(options.root, cacheFile(options.root)), schemaVersion: CACHE_VERSION, indexedFiles: index.files.length, outlines: { refresh: outlines.refresh, unsupported: outlines.files.filter((file) => file.status === 'unsupported').map((file) => file.path), partial: outlines.files.filter((file) => file.status === 'partial').map((file) => file.path) }, nodes: index.graph.nodes.length, edges: index.graph.edges.length, indexSizeBytes: manifest.indexSizeBytes, shards: manifest.graph.shards, incremental: index.incremental, archiveBodiesIncluded: index.archiveBodiesIncluded === true, memoryConfig: index.memoryConfig };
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
