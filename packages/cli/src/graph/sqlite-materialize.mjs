import { addEdge, addNode } from './store.mjs';
import { comparePaths } from './sqlite-owners.mjs';

export const filesOf = (db) => db.prepare(`SELECT path, sha256, size, mtime_ms AS mtimeMs, mtime_ns AS mtimeNs,
  ctime_ns AS ctimeNs, ino, is_symlink AS isSymlink FROM structural_files`).all()
  .sort((a, b) => comparePaths(a.path, b.path)).map((row) => ({ ...row, isSymlink: Boolean(row.isSymlink) }));
export const countsOf = (db) => db.prepare(`SELECT (SELECT count(*) FROM structural_files) AS files,
  (SELECT count(DISTINCT node_id) FROM node_contributions) AS nodes,
  (SELECT count(DISTINCT edge_key) FROM graph_edges) AS edges`).get();
export const parseObject = (text) => {
  const data = JSON.parse(text);
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new TypeError('Expected graph JSON object');
  return data;
};

const rowOrder = (a, b) => comparePaths(a.owner_kind, b.owner_kind) || comparePaths(a.owner_path, b.owner_path) || a.seq - b.seq;
export function materialize(db) {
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
