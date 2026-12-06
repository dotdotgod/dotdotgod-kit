import { resolve } from 'node:path';
import { readMemoryConfig, memoryConfigSummary, resolveMemoryArea } from '../memory/config.mjs';
import { resolveContainedPath } from '../memory/paths.mjs';
import { readFreshIndex } from '../index/cache.mjs';

export async function exportTraceability(root) {
  const config = readMemoryConfig(root);
  if (config.errors?.length) throw new Error(JSON.stringify(config.errors));
  const { index } = readFreshIndex(root);
  const nodes = new Map(index.graph.nodes.map(n => [n.id, n]));
  const colors = ['#b9a3ff', '#70c9a2', '#72b9e6', '#d6b879', '#e393a9', '#78c9cd'];
  const types = config.traceability.keys.map((k, i) => ({ ...k, color: colors[i % colors.length] }));
  const typesByRelation = new Map(types.map(t => [t.relation, t]));
  const isLocal = path => resolveMemoryArea(path, config)?.scope === 'local';
  const endpoint = (id) => {
    const path = nodes.get(id)?.path;
    if (!path || isLocal(path)) return null;
    try {
      const { canonicalId, stat } = resolveContainedPath(root, path);
      // A colon is not portable to Obsidian's vault-relative paths.
      if (stat.isFile() && !canonicalId.includes(':') && !isLocal(canonicalId)) return canonicalId;
    } catch { /* Unavailable or unsafe endpoint. */ }
    return null;
  };
  const edges = [];
  for (const edge of index.graph.edges) {
    const type = typesByRelation.get(edge.relation);
    if (!type) continue;
    const source = endpoint(edge.source);
    const target = endpoint(edge.target);
    if (!source || !target || source === target) continue;
    edges.push({ source, target, relation: type.relation, weight: type.weight, color: type.color });
  }
  return { version: 1, projectRoot: resolve(root), config: memoryConfigSummary(config), types,
    edges: [...new Map(edges.map(e => [`${e.source}\0${e.target}\0${e.relation}`, e])).values()] };
}
