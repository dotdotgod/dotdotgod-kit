import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildIndex, getStatus, readFreshIndex } from '../src/index/cache.mjs';
import { defaultMemoryConfig } from '../src/memory/config.mjs';
import { openWriter } from '../src/storage/index-store.mjs';
import { outlinePolicy } from '../src/symbols/discovery.mjs';
import { buildOutlines } from '../src/symbols/store.mjs';
import { EXTRACTOR_ID } from '../src/symbols/languages.mjs';

function fixture(t) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'ddg-structural-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return fs.realpathSync(dir);
}
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const graphDb = (root) => join(root, '.dotdotgod/graph.sqlite');
const cli = fileURLToPath(new URL('../bin/dotdotgod.mjs', import.meta.url));
const run = (root, command, ...args) => spawnSync(process.execPath, [cli, command, root, '--json', ...args], { encoding: 'utf8' });

function patch(t, name, replacement) {
  t.mock.method(fs, name, replacement);
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
}

function countReads(t) {
  const reads = [];
  const paths = new Map();
  const open = fs.openSync;
  const read = fs.readFileSync;
  patch(t, 'openSync', (path, ...args) => {
    const fd = open(path, ...args);
    paths.set(fd, path);
    return fd;
  });
  patch(t, 'readFileSync', (file, ...args) => {
    reads.push(paths.get(file) ?? file);
    return read(file, ...args);
  });
  return reads;
}

function normalGraph(graph) {
  return Object.fromEntries(['nodes', 'edges'].map((kind) => [kind, graph[kind].map((row) => JSON.stringify(row)).sort()]));
}

test('fresh cache expands SQLite graph rows only without a matching in-memory index', (t) => {
  const prepare = DatabaseSync.prototype.prepare;
  let expansions = 0;
  t.mock.method(DatabaseSync.prototype, 'prepare', function (sql) {
    if (sql === 'SELECT * FROM node_contributions') expansions++;
    return prepare.call(this, sql);
  });
  const root = fixture(t);
  const seed = join(root, 'README.md');
  const other = join(root, 'other.txt');
  fs.writeFileSync(seed, '# Seed\n');
  fs.writeFileSync(other, 'unchanged');
  const { index, metadata } = readFreshIndex(root);
  assert.ok(index.generation);
  assert.equal(metadata.cacheRefreshed, true);
  const stat = fs.statSync(other, { bigint: true });
  assert.ok(stat.ctimeNs % 1_000_000n || stat.mtimeNs % 1_000_000n, 'fixture requires high-resolution stat');
  const reads = countReads(t);
  const options = { forceHashPaths: ['README.md', '../outside.md', '/not-a-candidate', '.env'] };
  fs.writeFileSync(join(root, '.env'), 'not indexable');
  expansions = 0;
  const cold = readFreshIndex(root, options);
  assert.equal(cold.metadata.cacheRefreshed, false);
  assert.equal(expansions, 1);
  assert.equal(reads.filter((path) => path === seed).length, 1);
  assert.equal(reads.filter((path) => path === other || path.endsWith('/.env')).length, 0);
  assert.equal(cold.index.files.find((file) => file.path === 'README.md').sha256, sha('# Seed\n'));
  reads.length = 0;
  const warm = readFreshIndex(root, { ...options, cachedIndex: cold.index });
  assert.equal(warm.index.graph, cold.index.graph);
  assert.equal(expansions, 1);
  assert.equal(reads.filter((path) => path === seed).length, 1);

  const db = new DatabaseSync(graphDb(root));
  try { db.exec("UPDATE meta SET value='replacement-instance' WHERE key='instance'"); } finally { db.close(); }
  const replacement = readFreshIndex(root, { ...options, cachedIndex: warm.index });
  assert.equal(replacement.index.generation, warm.index.generation);
  assert.notEqual(replacement.index.instance, warm.index.instance);
  assert.notEqual(replacement.index.graph, warm.index.graph);
  assert.equal(expansions, 2);
});

test('same-size and backdated mtime edits refresh, and coarse stat always hashes', (t) => {
  const root = fixture(t);
  const file = join(root, 'README.md');
  fs.writeFileSync(file, '# One\n');
  const time = new Date('2024-01-01Z');
  fs.utimesSync(file, time, time);
  const old = readFreshIndex(root).index;
  fs.writeFileSync(file, '# Two\n');
  fs.utimesSync(file, time, time);
  const next = readFreshIndex(root).index;
  assert.notEqual(next.generation, old.generation);
  assert.equal(next.files[0].sha256, sha('# Two\n'));
  assert.deepEqual(normalGraph(next.graph), normalGraph(buildIndex(root, null).graph));
  const lstat = fs.lstatSync;
  const fstat = fs.fstatSync;
  const coarse = (stat) => {
    if (typeof stat?.mtimeNs === 'bigint') {
      stat.mtimeNs -= stat.mtimeNs % 1_000_000n;
      stat.ctimeNs = 1_000_000n;
    }
    return stat;
  };
  patch(t, 'lstatSync', (...args) => coarse(lstat(...args)));
  patch(t, 'fstatSync', (...args) => coarse(fstat(...args)));
  // Seed the saved stat fields with the same coarse tuple to exercise precision, not a tuple mismatch.
  const db = new DatabaseSync(graphDb(root));
  try { db.exec("UPDATE structural_files SET ctime_ns='1000000'"); } finally { db.close(); }
  const reads = countReads(t);
  fs.writeFileSync(file, '# Six\n');
  fs.utimesSync(file, time, time);
  const refreshed = readFreshIndex(root);
  assert.equal(refreshed.index.files[0].sha256, sha('# Six\n'));
  assert.ok(reads.includes(file));
});

test('tracked in-root symlinks hash the eligible target; no bytes from external or secret targets', (t) => {
  const root = fixture(t);
  const external = fixture(t);
  fs.writeFileSync(join(external, 'SECRET.md'), '# Outside');
  fs.writeFileSync(join(root, '.env'), 'secret');
  fs.writeFileSync(join(root, 'README.md'), '# Inside');
  fs.symlinkSync(join(external, 'SECRET.md'), join(root, 'OUTSIDE.md'));
  fs.symlinkSync('.env', join(root, 'SECRET.md'));
  fs.symlinkSync('README.md', join(root, 'ALIAS.md'));
  assert.equal(spawnSync('git', ['init', '-q', root]).status, 0);
  assert.equal(spawnSync('git', ['-C', root, 'add', 'OUTSIDE.md', 'SECRET.md', 'ALIAS.md']).status, 0);
  const reads = countReads(t);
  const options = { forceHashPaths: ['OUTSIDE.md', 'SECRET.md', '.env'] };
  const { index } = readFreshIndex(root, options);
  assert.deepEqual(index.files.map((file) => file.path), ['ALIAS.md', 'README.md']);
  assert.ok(index.graph.nodes.some((node) => node.path === 'ALIAS.md' && node.title === 'Inside'));
  reads.length = 0;
  assert.equal(readFreshIndex(root, options).metadata.cacheRefreshed, false);
  assert.equal(reads.filter((path) => path === join(root, 'README.md')).length, 1);
  assert.ok(!reads.some((path) => /OUTSIDE\.md|SECRET\.md|\.env$/.test(path)));
});

test('permission uncertainty cannot publish a deletion; confirmed absence can', (t) => {
  const root = fixture(t);
  const file = join(root, 'package.json');
  fs.writeFileSync(file, '{"name":"original"}');
  const { index } = readFreshIndex(root);
  const saved = fs.readFileSync(graphDb(root));
  const lstat = fs.lstatSync;
  let denied = true;
  patch(t, 'lstatSync', (path, ...args) => {
    if (path === file && denied) throw Object.assign(new Error('EACCES injected'), { code: 'EACCES' });
    return lstat(path, ...args);
  });
  assert.throws(() => readFreshIndex(root), { code: 'EACCES' });
  assert.deepEqual(fs.readFileSync(graphDb(root)), saved);
  denied = false;
  fs.unlinkSync(file);
  const result = readFreshIndex(root);
  assert.notEqual(result.index.generation, index.generation);
  assert.equal(result.metadata.refreshReason, 'content-removed');
  assert.deepEqual(result.index.files, []);
});

test('a file mutation during the byte read retries and extracts only the verified bytes', (t) => {
  const root = fixture(t);
  const file = join(root, 'README.md');
  fs.writeFileSync(file, '# First');
  const read = fs.readFileSync;
  let reads = 0;
  patch(t, 'readFileSync', (path, ...args) => {
    const bytes = read(path, ...args);
    if (typeof path === 'number' && bytes.toString().startsWith('# ') && ++reads === 1) fs.writeFileSync(file, '# Final heading');
    return bytes;
  });
  const { index } = readFreshIndex(root);
  assert.equal(reads, 2);
  assert.equal(index.files[0].sha256, sha('# Final heading'));
  assert.ok(index.graph.nodes.some((node) => node.title === 'Final heading'));
  assert.ok(!index.graph.nodes.some((node) => node.title === 'First'));
});

test('config-only area and traceability changes rebuild unchanged source bytes', (t) => {
  const root = fixture(t);
  const path = 'docs/spec/README.md';
  fs.mkdirSync(join(root, 'docs/spec'), { recursive: true });
  fs.writeFileSync(join(root, path), '# Spec');
  const config = join(root, 'dotdotgod.config.json');
  const defaults = defaultMemoryConfig();
  const save = (priority) => fs.writeFileSync(config, JSON.stringify({ memory: { areas: defaults.areas.map((area) => area.id === 'spec' ? { ...area, priority } : area) } }));
  save(45);
  const first = readFreshIndex(root).index;
  save(62);
  const next = readFreshIndex(root);
  assert.equal(next.metadata.refreshReason, 'config-changed');
  assert.equal(next.metadata.fullRebuild, true);
  assert.notEqual(next.index.memoryConfigHash, first.memoryConfigHash);
  assert.equal(next.index.graph.nodes.find((node) => node.id === `file:${path}`).retrievalPriority, 62);
});

test('ignored curated target transitions refresh unchanged source and only touch the referring owner', (t) => {
  const root = fixture(t);
  assert.equal(spawnSync('git', ['init', '-q', root]).status, 0);
  fs.writeFileSync(join(root, '.gitignore'), 'ignored.txt\n');
  fs.mkdirSync(join(root, 'docs/spec'), { recursive: true });
  const spec = 'docs/spec/A.md';
  fs.writeFileSync(join(root, spec), '# Spec\n```json dotdotgod\n{"kind":"spec","implementedBy":["./ignored.txt"]}\n```\n');
  const first = readFreshIndex(root).index;
  for (const exists of [true, false]) {
    const target = join(root, 'ignored.txt');
    if (exists) fs.writeFileSync(target, 'outside structural inventory');
    else fs.unlinkSync(target);
    assert.equal(getStatus(root).reason, 'targets-changed');
    const { index, metadata } = readFreshIndex(root, { cachedIndex: first });
    assert.equal(metadata.refreshReason, 'targets-changed');
    assert.equal(metadata.changedFiles, 0);
    assert.equal(index.incremental.fileRowsWritten, 0);
    assert.deepEqual(index.incremental.touchedOwners, [['file', spec]]);
    assert.deepEqual(index.files, first.files);
    assert.deepEqual(normalGraph(index.graph), normalGraph(buildIndex(root, null).graph));
    assert.equal(getStatus(root).ok, true);
  }
});

test('root .gitignore preserves parsed imports and symbol declarations in the structural graph', async (t) => {
  const root = fixture(t);
  fs.writeFileSync(join(root, '.gitignore'), 'ignored/\n');
  fs.writeFileSync(join(root, 'target.mjs'), 'export function target() { return 1; }\n');
  fs.writeFileSync(join(root, 'caller.mjs'), "import { target } from './target.mjs';\nexport function caller() { return target(); }\n");
  const outlines = await buildOutlines(root);
  const caller = outlines.files.find(({ path }) => path === 'caller.mjs');
  assert.equal(caller.status, 'parsed');
  const symbol = caller.symbols.find(({ name }) => name === 'caller');
  assert.ok(symbol, 'fixture must contain a parsed caller declaration');

  const { graph } = readFreshIndex(root).index;
  assert.ok(graph.edges.some(({ source, target, relation, resolved }) =>
    source === 'file:caller.mjs' && target === 'file:target.mjs' && relation === 'imports' && resolved), 'missing resolved import edge');
  assert.ok(graph.edges.some(({ source, target, relation }) =>
    source === 'file:caller.mjs' && target === symbol.id && relation === 'declares_symbol'), 'missing symbol declaration edge');
});

test('legacy and committed WAL outline identities invalidate, but unrelated lease writes do not', (t) => {
  const root = fixture(t);
  const initial = readFreshIndex(root).index;
  assert.equal(initial.outlineStateHash, 'none');
  const policy = outlinePolicy(root);
  const legacy = join(root, '.dotdotgod/outlines.json');
  fs.writeFileSync(legacy, JSON.stringify({ schema: 1, extractor: EXTRACTOR_ID, policy, files: [] }));
  const migrated = readFreshIndex(root);
  assert.equal(migrated.metadata.refreshReason, 'outline-changed');
  fs.writeFileSync(legacy, JSON.stringify({ schema: 1, extractor: EXTRACTOR_ID, policy: 'changed', files: [] }));
  assert.notEqual(readFreshIndex(root).index.outlineStateHash, migrated.index.outlineStateHash);
  const writer = openWriter(root);
  t.after(() => writer.close());
  writer.setMeta('outline_policy', policy);
  const before = readFreshIndex(root).index;
  writer.setMeta('worker_lease', JSON.stringify({ pid: process.pid, until: 123 }));
  const lease = readFreshIndex(root);
  assert.equal(lease.index.outlineStateHash, before.outlineStateHash);
  assert.equal(lease.metadata.cacheRefreshed, false);
  writer.setMeta('outline_policy', 'new-policy-in-WAL');
  assert.notEqual(readFreshIndex(root).index.outlineStateHash, before.outlineStateHash);
});

test('status and validate --check-index independently hash bytes and leave cache files alone', (t) => {
  const root = fixture(t);
  fs.mkdirSync(join(root, 'docs'));
  fs.writeFileSync(join(root, 'docs/README.md'), '# One\n');
  const file = join(root, 'docs/README.md');
  const time = new Date('2020-01-01Z');
  fs.utimesSync(file, time, time);
  readFreshIndex(root);
  const snapshot = () => fs.readdirSync(join(root, '.dotdotgod'), { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => {
    const path = join(entry.parentPath, entry.name);
    return [path, sha(fs.readFileSync(path)), fs.statSync(path, { bigint: true }).mtimeNs];
  }).sort();
  const before = snapshot();
  fs.writeFileSync(file, '# Two\n');
  fs.utimesSync(file, time, time);
  // Make even the high-resolution tuple in SQLite match the changed file.
  const stat = fs.statSync(file, { bigint: true });
  const db = new DatabaseSync(graphDb(root));
  try {
    db.prepare('UPDATE structural_files SET ctime_ns=?, mtime_ns=?, ino=? WHERE path=?')
      .run(String(stat.ctimeNs), String(stat.mtimeNs), String(stat.ino), 'docs/README.md');
  } finally { db.close(); }
  const beforeVerify = snapshot();
  assert.equal(before.length, 1);
  assert.equal(getStatus(root).status, 'stale');
  const status = run(root, 'status');
  assert.equal(status.status, 1, status.stderr);
  assert.equal(JSON.parse(status.stdout).status, 'stale');
  const validation = run(root, 'validate', '--check-index');
  assert.equal(validation.status, 1, validation.stderr);
  assert.ok(JSON.parse(validation.stdout).errors.some((error) => error.code === 'INDEX_STALE' && error.file === 'docs/README.md'));
  assert.deepEqual(snapshot(), beforeVerify);
});
