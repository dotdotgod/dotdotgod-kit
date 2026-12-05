import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { rel } from '../primitives.mjs';
import { addOutlineGraph, resolveOutlineImport } from '../symbols/graph.mjs';
import { buildGraph } from './extract.mjs';

export const comparePaths = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const curated = (ref) => ref.data?.confidence === 'CURATED_TRACEABILITY';

function targetProbe() {
  const checked = new Map();
  const exists = (path) => {
    if (!checked.has(path)) checked.set(path, existsSync(path));
    return checked.get(path);
  };
  return { exists, unchanged: () => [...checked].every(([path, present]) => existsSync(path) === present) };
}

function fileOwner(root, path, input, targets) {
  const { config, content, readContent } = input;
  let text;
  if (path.endsWith('.md') || basename(path) === 'package.json') {
    text = content?.get(path) ?? readContent?.(path);
  }
  const graph = buildGraph(root, [join(root, path)], config, new Map([[path, text]]), targets.exists);
  const refs = [];
  for (const node of graph.nodes) {
    for (const ref of node.references ?? []) {
      const absolute = resolve(root, ref.targetPath);
      refs.push({ source: node.id, normalizedTarget: rel(root, absolute),
        existed: curated(ref) && targets.exists(absolute), ref });
    }
    delete node.references;
  }
  return { ...graph, refs };
}

const digestOwner = (owner) => createHash('sha256').update(JSON.stringify(owner)).digest('hex');

// A matching source hash and policy identify deterministic parsed outline contents.
// Import resolution can change independently of the owner's source hash.
function* outlineCandidates(input, previous, hashes, owners, full, changedPaths) {
  if (!full && !changedPaths && previous.outlineStateHash === input.outlineStateHash) return;
  const outlines = input.outlinePolicy && input.outlinePolicy === input.committedOutlinePolicy
    ? (input.readOutlines?.() ?? []).filter((row) => row.status === 'parsed' && hashes.get(row.path) === row.hash)
    : [];
  const eligible = new Set(outlines.map(({ path }) => path));
  for (const path of owners) if (!eligible.has(path)) yield [path, null];
  for (const file of outlines) {
    if (!full && owners.has(file.path) && previous.hashes.get(file.path) === file.hash &&
        !file.imports.some(({ specifier }) => resolveOutlineImport(file.path, specifier, owners) !== resolveOutlineImport(file.path, specifier, eligible))) continue;
    yield [file.path, addOutlineGraph({ nodes: [], edges: [] }, { files: [file] }, eligible)];
  }
}

// db is already in its write transaction. The caller supplies verified snapshot inputs.
export function updateGraphOwners(root, db, previous, input, files) {
  const hashes = new Map(files.map(({ path, sha256 }) => [path, sha256]));
  const fullRebuild = !previous || previous.memoryConfigHash !== input.memoryConfigHash ||
    previous.outlinePolicy !== input.outlinePolicy || previous.committedOutlinePolicy !== input.committedOutlinePolicy;
  const priorFiles = previous?.files ?? [];
  const old = new Map(priorFiles.map((file) => [file.path, file]));
  const removed = priorFiles.filter(({ path }) => !hashes.has(path)).map(({ path }) => path);
  const added = files.filter(({ path }) => !old.has(path)).map(({ path }) => path);
  const changed = files.filter(({ path, sha256 }) => old.get(path)?.sha256 !== sha256).map(({ path }) => path);
  const targets = targetProbe();
  const candidates = new Set(fullRebuild ? hashes.keys() : changed);
  if (!fullRebuild) {
    const dependents = db.prepare('SELECT DISTINCT owner_path FROM file_references WHERE normalized_target=?');
    for (const path of [...added, ...removed]) for (const row of dependents.all(path)) candidates.add(row.owner_path);
    for (const row of externalReferences(db)) {
      if (targets.exists(resolve(root, row.target_path)) !== Boolean(row.target_existed)) candidates.add(row.owner_path);
    }
  }

  const getDigest = db.prepare('SELECT digest FROM owner_digests WHERE owner_kind=? AND owner_path=?');
  const setDigest = db.prepare('INSERT INTO owner_digests VALUES (?,?,?)');
  const deleteOwned = ['owner_digests', 'node_contributions', 'graph_edges'].map((table) =>
    db.prepare(`DELETE FROM ${table} WHERE owner_kind=? AND owner_path=?`));
  const deleteRefs = db.prepare('DELETE FROM file_references WHERE owner_path=?');
  const insertNode = db.prepare('INSERT INTO node_contributions VALUES (?,?,?,?,?,?)');
  const insertEdge = db.prepare('INSERT INTO graph_edges VALUES (?,?,?,?,?,?,?,?)');
  const insertRef = db.prepare('INSERT INTO file_references VALUES (?,?,?,?,?,?,?,?,?,?)');
  const touchedOwners = [];
  function replace(kind, path, owner) {
    const prior = getDigest.get(kind, path)?.digest;
    const digest = owner ? digestOwner(owner) : undefined;
    if (prior === digest) return;
    touchedOwners.push([kind, path]);
    if (prior !== undefined) {
      for (const drop of deleteOwned) drop.run(kind, path);
      if (kind === 'file') deleteRefs.run(path);
    }
    if (!owner) return;
    setDigest.run(kind, path, digest);
    owner.nodes.forEach(({ id, type, ...data }, seq) => insertNode.run(kind, path, id, seq, type, JSON.stringify(data)));
    owner.edges.forEach((edge, seq) => {
      const { source, target, relation, ...data } = edge;
      insertEdge.run(kind, path, seq, source, target, relation, JSON.stringify(data), JSON.stringify(edge));
    });
    owner.refs?.forEach(({ source, normalizedTarget, existed, ref }, seq) =>
      insertRef.run(path, seq, source, ref.targetPath, normalizedTarget, Number(existed), ref.href, ref.anchor ?? null, ref.relation, JSON.stringify(ref.data)));
  }

  for (const path of removed) replace('file', path, null);
  for (const path of candidates) if (hashes.has(path)) replace('file', path, fileOwner(root, path, input, targets));
  const outlineOwners = new Set(db.prepare("SELECT owner_path FROM owner_digests WHERE owner_kind='outline'").all().map((row) => row.owner_path));
  const prior = { outlineStateHash: previous?.outlineStateHash, hashes: new Map(priorFiles.map(({ path, sha256 }) => [path, sha256])) };
  for (const [path, owner] of outlineCandidates(input, prior, hashes, outlineOwners, fullRebuild, changed.length + removed.length)) replace('outline', path, owner);

  const dropFile = db.prepare('DELETE FROM structural_files WHERE path=?');
  const putFile = db.prepare(`INSERT INTO structural_files VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(path) DO UPDATE SET
    sha256=excluded.sha256, size=excluded.size, mtime_ms=excluded.mtime_ms, mtime_ns=excluded.mtime_ns,
    ctime_ns=excluded.ctime_ns, ino=excluded.ino, is_symlink=excluded.is_symlink`);
  for (const path of removed) dropFile.run(path);
  let fileRowsWritten = removed.length;
  for (const file of files) {
    const { path, sha256, size, mtimeMs, mtimeNs, ctimeNs, ino, isSymlink = false } = file;
    const before = old.get(path);
    if (before && Object.keys(before).every((key) => before[key] === (key === 'isSymlink' ? isSymlink : file[key]))) continue;
    putFile.run(path, sha256, size, mtimeMs, mtimeNs, ctimeNs, ino, Number(isSymlink));
    fileRowsWritten++;
  }
  return { fullRebuild, changedFiles: changed.length + removed.length, fileRowsWritten, touchedOwners, checkTargets: targets.unchanged };
}

// Check targets outside the committed inventory even when source/outline identities are unchanged.
function externalReferences(db) {
  return db.prepare(`SELECT DISTINCT owner_path, target_path, target_existed FROM file_references AS r
    WHERE NOT EXISTS (SELECT 1 FROM structural_files WHERE path=r.normalized_target)
      AND json_extract(data_json,'$.confidence')='CURATED_TRACEABILITY'`).iterate();
}

export function externalTargetsChanged(root, db) {
  for (const row of externalReferences(db)) {
    if (existsSync(resolve(root, row.target_path)) !== Boolean(row.target_existed)) return true;
  }
  return false;
}
