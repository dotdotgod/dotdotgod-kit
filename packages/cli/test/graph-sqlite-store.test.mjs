import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { buildGraph } from '../src/graph/extract.mjs';
import { graphDbPath, publishStructuralGraph, readStructuralGraph } from '../src/graph/sqlite-store.mjs';
import { defaultMemoryConfig, memoryConfigSummary, readMemoryConfig } from '../src/memory/config.mjs';
import { addOutlineGraph } from '../src/symbols/graph.mjs';

const frozen = process.env.DDG_FROZEN_CLI;
const oracleExtract = frozen ? (await import(pathToFileURL(join(frozen, 'src/graph/extract.mjs')))).buildGraph : buildGraph;
const oracleOutlines = frozen ? (await import(pathToFileURL(join(frozen, 'src/symbols/graph.mjs')))).addOutlineGraph : addOutlineGraph;
const digest = (value) => createHash('sha256').update(value).digest('hex');
const json = (value) => JSON.parse(JSON.stringify(value));
function write(root, path, value) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), value);
}
function fixture(t) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'graph-owners-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}
function snapshot(root, paths, outlines = [], config = defaultMemoryConfig(), policy = 'policy', committed = policy) {
  const content = new Map(paths.sort().map((path) => [path, readFileSync(join(root, path), 'utf8')]));
  const memoryConfig = memoryConfigSummary(config);
  const files = [...content].map(([path, text]) => {
    const stat = statSync(join(root, path), { bigint: true });
    return { path, sha256: digest(text), size: Number(stat.size), mtimeMs: Math.round(Number(stat.mtimeNs) / 1e6),
      mtimeNs: String(stat.mtimeNs), ctimeNs: String(stat.ctimeNs), ino: String(stat.ino), isSymlink: false };
  });
  return { files, content, config, memoryConfig, memoryConfigHash: digest(JSON.stringify(memoryConfig)),
    outlinePolicy: policy, committedOutlinePolicy: committed, archiveBodiesIncluded: true,
    outlineStateHash: digest(JSON.stringify(outlines.map(({ path, hash, status }) => [path, hash, status]))),
    readOutlines: () => outlines, checkInputs: () => files.every(({ path, sha256 }) => digest(readFileSync(join(root, path))) === sha256),
    gitCheckpoint: { fixture: true } };
}
function outline(root, path, names, imports = []) {
  return { path, hash: digest(readFileSync(join(root, path))), status: 'parsed',
    symbols: names.map((name) => ({ id: `symbol:${path}#${name}`, name, path })), imports: imports.map((specifier) => ({ specifier, line: 1 })) };
}
function compare(root, input) {
  const graph = oracleExtract(root, input.files.map(({ path }) => join(root, path)), input.config, input.content);
  if (input.outlinePolicy === input.committedOutlinePolicy) {
    const hashes = new Map(input.files.map(({ path, sha256 }) => [path, sha256]));
    oracleOutlines(graph, { files: input.readOutlines().filter(({ path, hash, status }) => status === 'parsed' && hashes.get(path) === hash) });
  }
  const read = readStructuralGraph(root);
  assert.equal(read.state, 'sqlite', read.error?.stack);
  assert.deepEqual(read.index.graph, json(graph));
  assert.deepEqual(read.index.files, input.files);
  assert.deepEqual(read.index.gitCheckpoint, input.gitCheckpoint);
  assert.deepEqual(read.index.localIndexCandidates, input.localIndexCandidates ?? []);
  assert.deepEqual(read.index.stats, { nodes: graph.nodes.length, edges: graph.edges.length });
  return read.index.graph;
}
function publish(root, input, compareGraph = true) {
  const result = publishStructuralGraph(root, () => input);
  assert.ok(result);
  if (compareGraph) compare(root, input);
  return result;
}

test('source-owned evidence, live external targets, shared nodes, and ordered duplicate edges match full extraction', (t) => {
  const root = fixture(t);
  const spec = 'docs/spec/A.md', pkgA = 'a/package.json', pkgB = 'b/package.json';
  const targets = ['./b.ts', './outside.txt'];
  write(root, spec, '# Spec\n[one](../README.md#top)\n[two](../README.md#top)\n```json dotdotgod\n' + JSON.stringify({
    kind: 'spec', implementedBy: targets, contracts: [{ id: 'C', title: 'Contract', implementedBy: targets }],
  }) + '\n```\n');
  write(root, 'docs/README.md', '# Top\n');
  write(root, pkgA, '{"name":"shared","dependencies":{"dep":"1"},"devDependencies":{"dep":"2"}}');
  write(root, pkgB, '{"name":"shared","dependencies":{"dep":"2","other":"3"}}');
  // U+10000 sorts before U+E000 in JS, but after it in SQLite BINARY order.
  const unicode = ['\uE000.ts', '\u{10000}.ts', 'outline:a.ts'];
  for (const path of [...unicode, 'a.ts']) write(root, path, 'export const x = 1;');
  const outlines = [outline(root, 'a.ts', ['x'])];
  const paths = [spec, 'docs/README.md', pkgA, pkgB, 'a.ts', ...unicode];
  const update = () => publish(root, snapshot(root, [...paths], outlines));
  update();
  const db = new DatabaseSync(graphDbPath(root), { readOnly: true });
  try {
    const query = db.prepare("SELECT source_node_id, target_path, normalized_target, target_existed, anchor FROM file_references WHERE target_path='./b.ts' ORDER BY seq");
    assert.deepEqual(json(query.all()), [
      { source_node_id: `file:${spec}`, target_path: './b.ts', normalized_target: 'b.ts', target_existed: 0, anchor: null },
      { source_node_id: `contract:${spec}#C`, target_path: './b.ts', normalized_target: 'b.ts', target_existed: 0, anchor: null },
    ]);
  } finally { db.close(); }
  write(root, 'b.ts', 'export const b = 1;');
  paths.push('b.ts');
  assert.deepEqual(update().incremental.touchedOwners.sort(), [['file', 'b.ts'], ['file', spec]].sort());
  write(root, 'outside.txt', 'not in structural inventory');
  assert.equal(readStructuralGraph(root, { withGraph: false }).targetsChanged, true);
  const raced = snapshot(root, [...paths], outlines);
  const base = readStructuralGraph(root).base;
  assert.equal(publishStructuralGraph(root, () => ({ ...raced, checkInputs: () => rmSync(join(root, 'outside.txt')) }), { base }), null);
  assert.deepEqual(readStructuralGraph(root).base, base);
  write(root, 'outside.txt', 'not in structural inventory');
  const external = update();
  assert.equal(external.incremental.fileRowsWritten, 0);
  assert.deepEqual(external.incremental.touchedOwners, [['file', spec]]);
  assert.equal(readStructuralGraph(root, { withGraph: false }).targetsChanged, false);
  for (const path of ['b.ts', 'outside.txt', pkgB]) rmSync(join(root, path));
  paths.splice(paths.indexOf(pkgB), 1);
  paths.splice(paths.indexOf('b.ts'), 1);
  update();
  let { graph } = readStructuralGraph(root).index;
  assert.equal(graph.nodes.find(({ id }) => id === 'package:shared').path, pkgA);
  assert.equal(graph.edges.filter(({ relation }) => relation === 'links_to').length, 2);
  assert.equal(graph.edges.filter(({ target }) => target === 'dependency:dep').length, 2);
  paths.splice(paths.indexOf(pkgA), 1);
  update();
  graph = readStructuralGraph(root).index.graph;
  assert.ok(!graph.nodes.some(({ id }) => id === 'package:shared' || id === 'dependency:dep'));
  assert.deepEqual(readdirSync(join(root, '.dotdotgod')), ['graph.sqlite']);
});

test('eligible outline stale-drop/reparse and policy rebuild keep unrelated symbol owners physically untouched', (t) => {
  const root = fixture(t);
  const paths = ['a.ts', 'b.ts', 'docs/spec/A.md', ...Array.from({ length: 52 }, (_, i) => `heavy/${i}.ts`)];
  for (const path of paths) write(root, path, path.endsWith('.md') ? '# Old' : 'export const x = 1;');
  const a = outline(root, 'a.ts', ['a'], ['./b.js']);
  const b = outline(root, 'b.ts', ['b']);
  const heavy = paths.slice(3).map((path) => outline(root, path, Array.from({ length: 500 }, (_, i) => `sym${i}`), ['external']));
  const update = (target = b, expected = 'policy', committed = expected) => publish(root,
    snapshot(root, [...paths], [a, target, ...heavy].sort((x, y) => x.path < y.path ? -1 : 1), defaultMemoryConfig(), expected, committed), false);
  const initial = update();
  assert.ok(initial.stats.nodes + initial.stats.edges > 50_000);
  const db = new DatabaseSync(graphDbPath(root));
  t.after(() => db.close());
  // Abort even a single UPDATE/DELETE/INSERT on an unaffected heavy owner.
  for (const table of ['owner_digests', 'node_contributions', 'graph_edges', 'structural_files']) {
    const path = table === 'structural_files' ? 'path' : 'owner_path';
    for (const [verb, alias] of [['INSERT', 'NEW'], ['DELETE', 'OLD'], ['UPDATE', 'OLD']]) {
      db.exec(`CREATE TRIGGER ${table}_${verb} BEFORE ${verb} ON ${table} WHEN ${alias}.${path} LIKE 'heavy/%'
        BEGIN SELECT raise(ABORT,'rewrote unaffected owner'); END`);
    }
  }
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  write(root, 'docs/spec/A.md', '# New');
  const markdown = update();
  assert.deepEqual(markdown.incremental.touchedOwners, [['file', 'docs/spec/A.md']]);
  assert.equal(markdown.incremental.fileRowsWritten, 1);
  assert.ok(markdown.rowsWritten < 30 && markdown.walBytes > 0 && markdown.walBytes < initial.indexSizeBytes / 10);
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  write(root, 'b.ts', 'export const changed = 2;');
  const stale = update();
  assert.deepEqual(stale.incremental.touchedOwners.sort(), [['outline', 'a.ts'], ['outline', 'b.ts']]);
  assert.equal(stale.incremental.fileRowsWritten, 1);
  assert.ok(stale.rowsWritten < 30 && stale.walBytes > 0 && stale.walBytes < initial.indexSizeBytes / 10);
  const inputs = (target) => snapshot(root, [...paths], [a, target, ...heavy].sort((x, y) => x.path < y.path ? -1 : 1));
  assert.equal(compare(root, inputs(b)).edges.find(({ source, relation }) => source === 'file:a.ts' && relation === 'imports').resolved, false);
  const freshB = outline(root, 'b.ts', ['changed']);
  const restored = update(freshB);
  assert.equal(restored.incremental.fileRowsWritten, 0);
  assert.deepEqual(restored.incremental.touchedOwners.sort(), [['outline', 'a.ts'], ['outline', 'b.ts']]);
  assert.equal(compare(root, inputs(freshB)).edges.find(({ source, relation }) => source === 'file:a.ts' && relation === 'imports').target, 'file:b.ts');
  for (const { name } of db.prepare("SELECT name FROM sqlite_schema WHERE type='trigger'").all()) db.exec(`DROP TRIGGER ${name}`);
  const rebuild = update(freshB, 'new-policy', 'old-policy');
  assert.equal(rebuild.incremental.fullRebuild, true);
  assert.equal(readStructuralGraph(root).index.graph.edges.some(({ relation }) => relation === 'imports'), false);
  t.diagnostic(`full=${initial.rowsWritten} db=${initial.indexSizeBytes}; Markdown=${markdown.rowsWritten} WAL=${markdown.walBytes}; code=${stale.rowsWritten} WAL=${stale.walBytes}; outline-only=${restored.rowsWritten}`);
});

if (frozen && process.env.DDG_FROZEN_SYMBOLS) test('supplemental frozen full extraction on copied R0 TypeScript fixture', async (t) => {
  const { buildOutlines, outlineRecord } = await import(pathToFileURL(join(frozen, 'src/symbols/store.mjs')));
  const { outlinePolicy } = await import(pathToFileURL(join(frozen, 'src/symbols/discovery.mjs')));
  const { openReadOnly } = await import(pathToFileURL(join(frozen, 'src/storage/index-store.mjs')));
  const { collectIndexFiles } = await import(pathToFileURL(join(frozen, 'src/index/files.mjs')));
  const root = fixture(t);
  cpSync(process.env.DDG_FROZEN_SYMBOLS, root, { recursive: true, filter: (path) => !path.split('/').includes('.dotdotgod') });
  await buildOutlines(root);
  const config = readMemoryConfig(root);
  function input() {
    const store = openReadOnly(root);
    try {
      return snapshot(root, collectIndexFiles(root, config).map((path) => path.slice(root.length + 1)),
        store.files('code').map((file) => outlineRecord(store, file)), config, outlinePolicy(root), store.meta('outline_policy'));
    } finally { store.close(); }
  }
  const initial = publish(root, input());
  const keepWal = new DatabaseSync(graphDbPath(root));
  t.after(() => keepWal.close());
  keepWal.prepare('SELECT count(*) FROM meta').get();
  const doc = readdirSync(join(root, 'docs'), { recursive: true }).find((path) => path.endsWith('.md'));
  write(root, `docs/${doc}`, '# Edited by isolated test');
  const markdown = publish(root, input());
  const path = 'src/f0.ts';
  write(root, path, `${readFileSync(join(root, path), 'utf8')}\nexport const graphFixtureExtra = 0;\n`);
  keepWal.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  const stale = publish(root, input());
  await buildOutlines(root);
  const restored = publish(root, input());
  assert.equal(markdown.incremental.fileRowsWritten, 1);
  assert.equal(stale.incremental.fileRowsWritten, 1);
  assert.equal(restored.incremental.fileRowsWritten, 0);
  assert.ok(markdown.incremental.touchedOwners.every(([kind, path]) => kind === 'file' && path === `docs/${doc}`));
  assert.ok(restored.incremental.touchedOwners.every(([kind, owner]) => kind === 'outline' && owner === path));
  t.diagnostic(`R0 nodes=${initial.stats.nodes} edges=${initial.stats.edges}; SQLite rows initial/Markdown/stale/reparse=${[initial, markdown, stale, restored].map((x) => x.rowsWritten)}; initial DB=${initial.indexSizeBytes}, Markdown WAL=${markdown.walBytes}, code WAL=${stale.walBytes}`);
});
