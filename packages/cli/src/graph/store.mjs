import { randomUUID } from 'node:crypto';
import { closeSync, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { SEMANTIC_RELATIONS } from '../memory/config.mjs';
import { CACHE_DIR, MANIFEST_FILE, rel } from '../primitives.mjs';
import { missingPath, safeReadFlags } from '../index/files.mjs';

const GRAPH_NODE_SHARDS = ['docs', 'packages', 'source'];
const GRAPH_EDGE_SHARDS = ['docs-links', 'packages', 'other'];

function graphNodeShard(node) {
  const path = node.path ?? '';
  if (path.startsWith('docs/') || node.type === 'heading') return 'docs';
  if (node.type === 'package' || node.type === 'script' || node.type === 'binary' || node.type === 'dependency' || node.type === 'package_resource') return 'packages';
  return 'source';
}

function graphEdgeShard(edge) {
  if (edge.relation === 'links_to' || edge.relation === 'routes_to' || edge.relation === 'contains_heading' || edge.relation === 'implemented_by' || edge.relation === 'verified_by' || edge.relation === 'related_doc' || edge.relation === 'design_decision' || edge.relation === 'verification_command' || edge.relation === 'defines_contract' || SEMANTIC_RELATIONS.has(edge.relation)) return 'docs-links';
  if (edge.relation === 'declares_package' || edge.relation === 'declares_script' || edge.relation === 'declares_bin' || edge.relation === 'depends_on' || edge.relation === 'includes_resource') return 'packages';
  return 'other';
}

function compactNode(node) {
  const { id, type, ...data } = node;
  return Object.keys(data).length > 0 ? [id, type, data] : [id, type];
}

function expandNode(row) {
  const [id, type, data = {}] = row;
  return { id, type, ...data };
}

function compactEdge(edge) {
  const { source, target, relation, ...data } = edge;
  return Object.keys(data).length > 0 ? [source, target, relation, data] : [source, target, relation];
}

function expandEdge(row) {
  const [source, target, relation, data = {}] = row;
  return { source, target, relation, ...data };
}

export function shardFile(root, kind, name, generation) {
  const graph = join(root, CACHE_DIR, 'graph');
  return join(generation ? join(graph, 'generations', generation) : graph, kind, `${name}.json`);
}

export function jsonSize(file) {
  return existsSync(file) ? statSync(file).size : 0;
}

export function writeJson(file, value) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value)}\n`);
}

export function compactGraph(graph) {
  const nodes = Object.fromEntries(GRAPH_NODE_SHARDS.map((name) => [name, []]));
  const edges = Object.fromEntries(GRAPH_EDGE_SHARDS.map((name) => [name, []]));
  for (const node of graph.nodes) nodes[graphNodeShard(node)].push(compactNode(node));
  for (const edge of graph.edges) edges[graphEdgeShard(edge)].push(compactEdge(edge));
  return { nodes, edges };
}

export function expandGraph(compact) {
  return {
    nodes: Object.values(compact?.nodes ?? {}).flat().map(expandNode),
    edges: Object.values(compact?.edges ?? {}).flat().map(expandEdge),
  };
}

const shardsByKind = { nodes: GRAPH_NODE_SHARDS, edges: GRAPH_EDGE_SHARDS };
const generationName = /^\d{13}-[a-f0-9-]{36}$/;
const graphDirectory = `${CACHE_DIR}/graph/generations`;
const manifestPath = `${CACHE_DIR}/${MANIFEST_FILE}`;
const invalidCache = (path) => new Error(`Unsafe or invalid graph cache path: ${path}`);

function cacheStat(root, path, directory = false, create = false) {
  let abs = root;
  const parts = path.split('/');
  if (!parts.every((part) => part && part !== '..' && part !== '.') || /[\\\\\0]/.test(path)) throw invalidCache(path);
  let entry = lstatSync(root);
  if (!entry.isDirectory()) throw invalidCache(root);
  for (let i = 0; i < parts.length; i++) {
    abs = join(abs, parts[i]);
    const dir = directory || i < parts.length - 1;
    if (dir && create) {
      try { mkdirSync(abs); }
      catch (error) { if (error.code !== 'EEXIST') throw error; }
    }
    entry = lstatSync(abs);
    if (!(dir ? entry.isDirectory() : entry.isFile())) throw invalidCache(path);
  }
  return entry;
}

function readCacheJson(root, path) {
  const entry = cacheStat(root, path);
  const fd = openSync(join(root, path), safeReadFlags);
  try {
    const opened = fstatSync(fd);
    if (!opened.isFile() || opened.ino !== entry.ino || opened.dev !== entry.dev) throw invalidCache(path);
    return JSON.parse(readFileSync(fd, 'utf8'));
  } finally { closeSync(fd); }
}

export function readGraphManifest(root) {
  try {
    const manifest = readCacheJson(root, manifestPath);
    return manifest && typeof manifest === 'object' && !Array.isArray(manifest) ? manifest : null;
  } catch (error) {
    if (error.code === 'EACCES' || error.code === 'EPERM') throw error;
    return null;
  }
}

// ENOENT is distinct from malformed/unsafe shards so a caller can retry a GC race.
export function readGraphShards(root, manifest) {
  const { generation, graph } = manifest;
  const shards = graph?.shards;
  if (generation !== undefined && (typeof generation !== 'string' || !generationName.test(generation) || !shards)) return null;
  if (!shards) return Array.isArray(graph?.nodes) && Array.isArray(graph?.edges) ? graph : null;
  const compact = { nodes: {}, edges: {} };
  try {
    for (const [kind, names] of Object.entries(shardsByKind)) {
      if (Object.keys(shards[kind] ?? {}).length !== names.length) return null;
      for (const name of names) {
        const path = rel(root, shardFile(root, kind, name, generation));
        if (shards[kind][name] !== path) return null;
        const rows = readCacheJson(root, path);
        const fields = kind === 'nodes' ? 2 : 3;
        if (!Array.isArray(rows) || !rows.every((row) => Array.isArray(row) && (row.length === fields || row.length === fields + 1) && row.slice(0, fields).every((value) => typeof value === 'string') && (row.length === fields || (row[fields] && typeof row[fields] === 'object' && !Array.isArray(row[fields]))))) return null;
        compact[kind][name] = rows;
      }
    }
    const expanded = expandGraph(compact);
    return expanded.nodes.length === graph.nodes && expanded.edges.length === graph.edges ? expanded : null;
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'EACCES' || error.code === 'EPERM') throw error;
    return null;
  }
}

const pause = new Int32Array(new SharedArrayBuffer(4));

function recoverLock(root, lockPath) {
  let owner;
  try { owner = readCacheJson(root, lockPath); }
  catch (error) {
    if (missingPath(error)) return true;
    if (error instanceof SyntaxError) return false; // Another process may still be writing the owner record.
    throw error;
  }
  if (!Number.isInteger(owner?.pid) || owner.pid < 1 || typeof owner.token !== 'string') return false;
  try { process.kill(owner.pid, 0); return false; }
  catch (error) {
    if (error.code === 'EPERM') return false;
    if (error.code !== 'ESRCH') throw error;
  }
  // Serialize stale-owner removal, and don't unlink a replacement lock.
  const recovery = join(root, `${lockPath}.recovery`);
  try { mkdirSync(recovery); }
  catch (error) { if (error.code === 'EEXIST') return false; throw error; }
  try {
    const current = readCacheJson(root, lockPath);
    if (current?.token === owner.token && current.pid === owner.pid) unlinkSync(join(root, lockPath));
  } catch (error) {
    if (!missingPath(error) && !(error instanceof SyntaxError)) throw error;
  } finally { rmdirSync(recovery); }
  return true;
}

export function acquireGraphLock(root, nonblocking, lockPath = `${CACHE_DIR}/graph.lock`) {
  cacheStat(root, CACHE_DIR, true, true);
  const lock = join(root, lockPath);
  const token = randomUUID();
  const deadline = performance.now() + 5000;
  for (;;) {
    let fd;
    try { fd = openSync(lock, 'wx', 0o600); }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (performance.now() >= deadline) throw new Error('Structural graph lock timed out.');
      if (recoverLock(root, lockPath)) continue;
      if (nonblocking) return null;
      Atomics.wait(pause, 0, 0, 10);
      continue;
    }
    try { writeFileSync(fd, JSON.stringify({ pid: process.pid, token, createdAt: Date.now() })); }
    catch (error) { unlinkSync(lock); throw error; }
    finally { closeSync(fd); }
    return () => {
      if (readCacheJson(root, lockPath).token === token) unlinkSync(lock);
    };
  }
}

function removeGeneration(root, path) {
  // Check the entire known layout before touching anything; unknown entries are never recursively removed.
  cacheStat(root, path, true);
  const checked = [];
  for (const kind of readdirSync(join(root, path))) {
    if (!Object.hasOwn(shardsByKind, kind)) return;
    const dir = `${path}/${kind}`;
    cacheStat(root, dir, true);
    const files = readdirSync(join(root, dir)).map((name) => {
      if (!shardsByKind[kind].some((expected) => name === `${expected}.json`)) throw invalidCache(`${dir}/${name}`);
      const file = `${dir}/${name}`;
      cacheStat(root, file);
      return file;
    });
    checked.push({ dir, files });
  }
  for (const { dir, files } of checked) {
    for (const file of files) { cacheStat(root, file); unlinkSync(join(root, file)); }
    cacheStat(root, dir, true);
    rmdirSync(join(root, dir));
  }
  cacheStat(root, path, true);
  rmdirSync(join(root, path));
}

function pruneGenerations(root, active) {
  cacheStat(root, graphDirectory, true);
  const cutoff = Date.now() - 60_000;
  const old = readdirSync(join(root, graphDirectory)).filter((name) => name !== active && generationName.test(name)).sort().reverse();
  let retained = 1;
  for (const generation of old) {
    const path = `${graphDirectory}/${generation}`;
    try {
      const stat = cacheStat(root, path, true);
      if (stat.mtimeMs >= cutoff && retained < 4) { retained++; continue; }
      removeGeneration(root, path);
    } catch { /* GC is best effort; leave unsafe or inaccessible entries alone. */ }
  }
}

// Caller holds graph.lock through staging, the pre-commit check, rename and GC.
export function publishGraph(root, index, check) {
  const generation = `${Date.now()}-${randomUUID()}`;
  const base = `${graphDirectory}/${generation}`;
  const tmp = `${CACHE_DIR}/manifest.${process.pid}.${randomUUID()}.tmp`;
  let committed = false;
  let staged = false;
  let temporary = false;
  try {
    cacheStat(root, graphDirectory, true, true);
    mkdirSync(join(root, base));
    staged = true;
    const compact = compactGraph(index.graph);
    const graphShards = { nodes: {}, edges: {} };
    let shardBytes = 0;
    for (const [kind, names] of Object.entries(shardsByKind)) {
      cacheStat(root, `${base}/${kind}`, true, true);
      for (const name of names) {
        const file = shardFile(root, kind, name, generation);
        const content = `${JSON.stringify(compact[kind][name])}\n`;
        graphShards[kind][name] = rel(root, file);
        writeFileSync(file, content, { flag: 'wx' });
        shardBytes += Buffer.byteLength(content);
      }
    }
    const { stats, ...data } = index;
    const manifest = { ...data, generation, graph: { ...graphStats(index.graph), compactSchema: true, shards: graphShards } };
    const contents = `${JSON.stringify(manifest)}\n`;
    if (!check()) return null;
    // Renaming replaces a corrupt manifest leaf without following it.
    cacheStat(root, CACHE_DIR, true);
    const fd = openSync(join(root, tmp), 'wx');
    temporary = true;
    try { writeFileSync(fd, contents); } finally { closeSync(fd); }
    renameSync(join(root, tmp), join(root, manifestPath));
    committed = true;
    pruneGenerations(root, generation);
    const manifestBytes = Buffer.byteLength(contents);
    return { ...manifest, indexSizeBytes: manifestBytes + shardBytes, manifestBytes, shardBytes };
  } finally {
    if (!committed) {
      if (temporary) { cacheStat(root, tmp); unlinkSync(join(root, tmp)); }
      if (staged) removeGeneration(root, base);
    }
  }
}

export function graphStats(graph) {
  return { nodes: graph.nodes.length, edges: graph.edges.length };
}

function graphNodeIndex(graph) {
  if (!graph._nodeIndex) {
    Object.defineProperty(graph, '_nodeIndex', {
      value: new Map(graph.nodes.map((node) => [node.id, node])),
      enumerable: false,
      writable: true,
    });
  }
  return graph._nodeIndex;
}

function graphEdgeIndex(graph) {
  if (!graph._edgeIndex) {
    Object.defineProperty(graph, '_edgeIndex', {
      value: new Set(graph.edges.map((edge) => JSON.stringify(edge))),
      enumerable: false,
      writable: true,
    });
  }
  return graph._edgeIndex;
}

function definedEntries(data) {
  return Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined));
}

export function addNode(graph, id, type, data = {}) {
  const index = graphNodeIndex(graph);
  const existing = index.get(id);
  if (existing) {
    Object.assign(existing, definedEntries(data));
    return;
  }
  const node = { id, type, ...definedEntries(data) };
  graph.nodes.push(node);
  index.set(id, node);
}

export function addEdge(graph, source, target, relation, data = {}) {
  const edge = { source, target, relation, ...data };
  const key = JSON.stringify(edge);
  const index = graphEdgeIndex(graph);
  if (index.has(key)) return;
  graph.edges.push(edge);
  index.add(key);
}
