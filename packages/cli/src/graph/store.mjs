import { randomUUID } from 'node:crypto';
import { closeSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CACHE_DIR } from '../primitives.mjs';
import { missingPath, safeReadFlags } from '../index/files.mjs';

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
