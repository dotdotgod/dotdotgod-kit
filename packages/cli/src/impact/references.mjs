import { accessSync, constants, readFileSync, realpathSync, statSync } from 'node:fs';
import { extname, relative, resolve, sep } from 'node:path';
import { extractAnchors } from '../docs/markdown.mjs';
import { fileNodeMetadata } from '../graph/metadata.mjs';

const WARNING_LIMIT = 20;
const edgeKey = (source, target, relation) => `${source}\0${target}\0${relation}`;

const ANCHOR_CACHE_LIMIT = 512;
const failureStatus = (error) => ['ENOENT', 'ENOTDIR'].includes(error.code) ? 'missing' : 'unavailable';
const statTuple = ({ size, mtimeNs, ctimeNs, ino }) => ({ size, mtimeNs, ctimeNs, ino });

function anchorStatProof(absolute, stat, canonicalRoot) {
  if (stat.mtimeNs % 1_000_000n === 0n && stat.ctimeNs % 1_000_000n === 0n) return false;
  const path = relative(canonicalRoot, absolute);
  if (path === '..' || path.startsWith(`..${sep}`)) return false;
  // Comparing real paths rejects both leaf and ancestor symlinks.
  try { return realpathSync(absolute) === absolute; }
  catch { return false; }
}

// Caller owns a per-root Map keyed by absolute path. Returned dependency Maps
// are request-local, keyed by project-relative path, and not report fields.
export function prepareImpactReferences(index, root, changedPaths, { anchorCache } = {}) {
  const graph = index?.graph ?? { nodes: [], edges: [] };
  const externalExistenceTargets = new Map();
  const externalAnchorTargets = new Map();
  const indexedAnchorTargets = new Map();
  const mutations = { missing: 0, deletedSeeds: 0, brokenAnchors: 0, externalAddedNodes: 0 };
  const evidence = { externalExistenceTargets, externalAnchorTargets, indexedAnchorTargets, hasUnavailableReference: false, mutations };
  if (!root) return { index, warnings: { items: [], total: 0, omitted: 0 }, ...evidence };
  // Normalize the root alias, not the reference: symlinked targets must be read live.
  root = resolve(root);
  try { root = realpathSync(root); } catch { /* Live stat below classifies failures. */ }
  const seeds = new Set(changedPaths.map((path) => `file:${path}`));
  const indexedPaths = new Set((index?.files ?? []).map((file) => file.path));
  const checks = new Map();
  const anchorChecks = new Map();
  const inspectExists = (path) => {
    if (checks.has(path)) return checks.get(path);
    let result;
    const absolute = resolve(root, path);
    try { result = { status: 'exists', stat: statSync(absolute, { bigint: true }) }; }
    catch (error) {
      anchorCache?.delete(absolute);
      result = { status: failureStatus(error) };
    }
    checks.set(path, result);
    if (result.status === 'unavailable') evidence.hasUnavailableReference = true;
    return result;
  };
  const inspectAnchors = (path, stat) => {
    if (anchorChecks.has(path)) return anchorChecks.get(path);
    const absolute = resolve(root, path);
    const tuple = statTuple(stat);
    let cacheable = anchorStatProof(absolute, stat, root);
    const entry = anchorCache?.get(absolute);
    anchorCache?.delete(absolute);
    let anchors;
    if (cacheable && entry && Object.keys(tuple).every((key) => tuple[key] === entry[key])) {
      try { accessSync(absolute, constants.R_OK); anchors = entry.anchors; }
      catch { cacheable = false; }
    }
    let status = 'exists';
    try { anchors ??= extractAnchors(readFileSync(absolute, 'utf8')); }
    catch (error) { status = failureStatus(error); }
    if (status === 'unavailable') evidence.hasUnavailableReference = true;
    if (anchorCache && anchors && cacheable) {
      anchorCache.set(absolute, { ...tuple, anchors });
      if (anchorCache.size > ANCHOR_CACHE_LIMIT) anchorCache.delete(anchorCache.keys().next().value);
    }
    const result = { status, anchors, cacheable: status === 'exists' && cacheable };
    anchorChecks.set(path, result);
    return result;
  };
  const references = graph.nodes.flatMap((node) => (node.references ?? []).map((reference) => ({ ...reference, source: node.id, sourcePath: node.path })));
  const managedEdges = new Set(references.map((ref) => edgeKey(ref.source, `file:${ref.targetPath}`, ref.relation)));
  const adjacency = new Map();
  const connect = (source, target) => {
    if (!adjacency.has(source)) adjacency.set(source, new Set());
    if (!adjacency.has(target)) adjacency.set(target, new Set());
    adjacency.get(source).add(target);
    adjacency.get(target).add(source);
  };
  for (const edge of graph.edges) connect(edge.source, edge.target);
  for (const ref of references) connect(ref.source, `file:${ref.targetPath}`);
  const reachable = new Set(seeds);
  const queue = [...seeds];
  for (let i = 0; i < queue.length; i += 1) for (const id of adjacency.get(queue[i]) ?? []) {
    if (!reachable.has(id)) { reachable.add(id); queue.push(id); }
  }
  const missing = new Set(graph.nodes.filter((node) => node.path && inspectExists(node.path).status === 'missing' && !seeds.has(node.id)).map((node) => node.id));
  const nodes = new Map(graph.nodes.filter((node) => !missing.has(node.id)).map((node) => [node.id, node]));
  const edges = graph.edges.filter((edge) => !missing.has(edge.source) && !missing.has(edge.target) && !managedEdges.has(edgeKey(edge.source, edge.target, edge.relation)));
  for (const path of changedPaths) {
    const id = `file:${path}`;
    if (inspectExists(path).status === 'missing') mutations.deletedSeeds += 1;
    if (!nodes.has(id)) {
      nodes.set(id, { id, type: 'file', ...fileNodeMetadata(path, null, index?.memoryConfig) });
      mutations.externalAddedNodes += 1;
    }
  }
  const warnings = new Map();
  for (const ref of references) {
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(ref.href)) continue;
    const targetId = `file:${ref.targetPath}`;
    const exists = inspectExists(ref.targetPath);
    const check = ref.anchor && exists.stat?.isFile() && extname(ref.targetPath) === '.md'
      ? inspectAnchors(ref.targetPath, exists.stat) : exists;
    let reason = check.status === 'missing' ? 'MISSING_FILE' : check.status === 'unavailable' ? 'REFERENCE_UNAVAILABLE' : undefined;
    if (!reason && ref.anchor && check.anchors) {
      try { if (!check.anchors.has(decodeURIComponent(ref.anchor))) reason = 'BROKEN_ANCHOR'; }
      catch { reason = 'BROKEN_ANCHOR'; }
    }
    if (reason) {
      if (reason === 'BROKEN_ANCHOR') mutations.brokenAnchors += 1;
      if (reachable.has(ref.source) && !missing.has(ref.source)) {
        // README routes repeat ordinary links; show the original reference once.
        const key = `${ref.source}\0${ref.href}\0${ref.data?.line ?? ''}\0${reason}`;
        if (!warnings.has(key)) warnings.set(key, { source: ref.sourcePath ?? ref.source, target: ref.href, targetPath: ref.targetPath, relation: ref.relation, reason, ...(ref.data?.line ? { line: ref.data.line } : {}) });
      }
      // Deleted seeds retain incoming evidence so their referring docs remain reviewable.
      // Uncertain access does not prove that a relation is broken.
      if (reason !== 'REFERENCE_UNAVAILABLE' && !(reason === 'MISSING_FILE' && seeds.has(targetId))) continue;
    }
    if (missing.has(ref.source)) continue;
    if (!nodes.has(targetId)) {
      nodes.set(targetId, { id: targetId, type: 'file', ...fileNodeMetadata(ref.targetPath, null, index?.memoryConfig) });
      mutations.externalAddedNodes += 1;
    }
    edges.push({ source: ref.source, target: targetId, relation: ref.relation, ...ref.data });
  }
  for (const [path, { status, stat }] of checks) {
    const anchor = anchorChecks.get(path);
    if (status === 'missing' || anchor?.status === 'missing') mutations.missing += 1;
    if (anchor) {
      const targets = indexedPaths.has(path) ? indexedAnchorTargets : externalAnchorTargets;
      targets.set(path, { ...statTuple(stat), status: anchor.status, cacheable: anchor.cacheable });
    } else if (!indexedPaths.has(path)) externalExistenceTargets.set(path, { status, ...(stat && statTuple(stat)) });
  }
  const items = [...warnings.values()].sort((a, b) => a.source.localeCompare(b.source) || (a.line ?? 0) - (b.line ?? 0) || a.target.localeCompare(b.target) || a.reason.localeCompare(b.reason));
  return { index: { ...index, graph: { nodes: [...nodes.values()], edges: edges.filter((edge) => nodes.has(edge.source) && nodes.has(edge.target)) } }, warnings: { items: items.slice(0, WARNING_LIMIT), total: items.length, omitted: Math.max(0, items.length - WARNING_LIMIT) }, ...evidence };
}
