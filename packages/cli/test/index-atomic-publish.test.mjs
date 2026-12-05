import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { buildIndex, readFreshIndex, readIndex } from '../src/index/cache.mjs';
import { compactGraph, shardFile, writeJson } from '../src/graph/store.mjs';

const cacheModule = new URL('../src/index/cache.mjs', import.meta.url).href;
const manifestPath = (root) => join(root, '.dotdotgod/manifest.json');
const dbPath = (root) => join(root, '.dotdotgod/graph.sqlite');
const writeDoc = (root, title) => fs.writeFileSync(join(root, 'README.md'), `# ${title}\n`);
function fixture(t) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'ddg-publish-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return fs.realpathSync(dir);
}
function assertPublication(root, title) {
  const value = readIndex(root);
  assert.equal(value.shards, null);
  assert.equal(value.storageEngine, 'sqlite-wal');
  const { graph } = value;
  assert.deepEqual(graph.nodes.filter((node) => node.type === 'heading').map(({ title }) => title), [title]);
  const normalized = (value) => ['nodes', 'edges'].map((kind) => value[kind].map((row) => JSON.stringify(row)).sort());
  assert.deepEqual(normalized(graph), normalized(buildIndex(root, null).graph));
  return value.generation;
}

function child(t, root, script) {
  const processChild = spawn(process.execPath, ['--input-type=module', '-e', `
    import fs from 'node:fs';
    import { join } from 'node:path';
    import { DatabaseSync } from 'node:sqlite';
    import { buildIndex, readFreshIndex, readIndex, writeIndex, refreshStructuralIndexIfStale } from ${JSON.stringify(cacheModule)};
    const root = process.argv[1];
    const wait = (name) => {
      const end = Date.now() + 8000;
      while (!fs.existsSync(join(root, '.dotdotgod', name))) {
        if (Date.now() > end) throw new Error('timed out waiting for ' + name);
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
      }
    };
    const mark = (name) => fs.writeFileSync(join(root, '.dotdotgod', name), '');
    ${script}
  `, root], { stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  processChild.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
  processChild.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
  const closed = once(processChild, 'close');
  t.after(async () => { processChild.kill('SIGKILL'); await closed; });
  return { processChild, async result(expected = 0) {
    const [code, signal] = await closed;
    assert.equal(code ?? signal, expected, stderr + stdout);
    return stdout.trim() ? JSON.parse(stdout) : undefined;
  } };
}

async function waitFor(root, name) {
  const until = Date.now() + 7000;
  const path = join(root, '.dotdotgod', name);
  while (!fs.existsSync(path)) {
    assert.ok(Date.now() < until, `timed out waiting for ${name}`);
    await delay(5);
  }
}
const mark = (root, name) => fs.writeFileSync(join(root, '.dotdotgod', name), '');

const afterStaging = (action) => `
  const prepare = DatabaseSync.prototype.prepare;
  let staged = false;
  DatabaseSync.prototype.prepare = function (sql) {
    const statement = prepare.call(this, sql);
    if (!staged && sql === 'SELECT total_changes() AS count') {
      staged = true;
      ${action}
    }
    return statement;
  };
`;
const pauseStaged = afterStaging("mark('staged'); wait('resume');");

test('two OS writers serialize publication; the waiting writer does not republish', async (t) => {
  const root = fixture(t);
  writeDoc(root, 'old');
  const old = readFreshIndex(root).index.generation;
  writeDoc(root, 'new');
  const report = 'const result = readFreshIndex(root); console.log(JSON.stringify([result.index.generation, result.metadata.cacheRefreshed]));';
  const first = child(t, root, pauseStaged + report);
  await waitFor(root, 'staged');
  assert.equal(readIndex(root).generation, old);
  assert.equal(readIndex(root).graph.nodes.find((node) => node.type === 'heading').title, 'old');
  const second = child(t, root, `
    if (refreshStructuralIndexIfStale(root, { nonblocking: true }) !== null) throw new Error('lock bypass');
    const exec = DatabaseSync.prototype.exec;
    DatabaseSync.prototype.exec = function (sql) {
      if (sql === 'BEGIN IMMEDIATE') mark('attempted');
      return exec.call(this, sql);
    };
    ${report}
  `);
  await waitFor(root, 'attempted');
  mark(root, 'resume');
  const [generation, refreshed] = await first.result();
  assert.equal(refreshed, true);
  assert.deepEqual(await second.result(), [generation, false]);
  assert.equal(assertPublication(root, 'new'), generation);
});

test('revoked lease or changed inputs after staging preserve the last committed generation', async (t) => {
  const root = fixture(t);
  writeDoc(root, 'old');
  const old = readFreshIndex(root).index.generation;
  writeDoc(root, 'stale writer');
  const writer = child(t, root, pauseStaged + `
    console.log(JSON.stringify(refreshStructuralIndexIfStale(root, { nonblocking: true })));
  `);
  await waitFor(root, 'staged');
  writeDoc(root, 'newer writer');
  mark(root, 'resume');
  assert.equal(await writer.result(), null);
  assert.equal(readIndex(root).generation, old);
  const active = readFreshIndex(root).index.generation;
  assert.equal(assertPublication(root, 'newer writer'), active);
  writeDoc(root, 'revoked');
  const revoked = child(t, root, afterStaging('ready = false;') + `
    let ready = true;
    console.log(JSON.stringify(refreshStructuralIndexIfStale(root, { nonblocking: true, checkReady: () => ready })));
  `);
  assert.equal(await revoked.result(), null);
  assert.equal(readIndex(root).generation, active);
});

test('killing a staged writer leaves the committed generation readable and permits recovery', async (t) => {
  const root = fixture(t);
  writeDoc(root, 'old');
  const old = readFreshIndex(root).index.generation;
  writeDoc(root, 'recovered');
  const dead = child(t, root, pauseStaged + 'readFreshIndex(root);');
  await waitFor(root, 'staged');
  dead.processChild.kill('SIGKILL');
  await dead.result('SIGKILL');
  assert.equal(readIndex(root).generation, old);
  await child(t, root, 'readFreshIndex(root);').result();
  assert.notEqual(assertPublication(root, 'recovered'), old);
});

test('a staged writer cannot publish after the project path switches roots', async (t) => {
  const parent = fixture(t);
  const root = join(parent, 'project');
  const previous = join(parent, 'previous');
  fs.mkdirSync(root);
  writeDoc(root, 'old');
  const generation = readFreshIndex(root).index.generation;
  writeDoc(root, 'pending');
  const writer = child(t, root, pauseStaged + `
    console.log(JSON.stringify(refreshStructuralIndexIfStale(root, { nonblocking: true })));
  `);
  await waitFor(root, 'staged');
  fs.renameSync(root, previous);
  fs.mkdirSync(root);
  fs.mkdirSync(join(root, '.dotdotgod'));
  mark(root, 'resume');
  assert.equal(await writer.result(), null);
  assert.equal(readIndex(previous).generation, generation);
  assert.ok(!fs.existsSync(dbPath(root)));
});

test('refuses a cache ancestor symlink before reads or writes', (t) => {
  const root = fixture(t);
  const outside = fixture(t);
  writeDoc(root, 'old');
  readFreshIndex(root);
  const realCache = dirname(dbPath(root));
  fs.renameSync(realCache, join(outside, 'cache'));
  const foreign = join(outside, 'cache/graph.sqlite');
  const before = fs.readFileSync(foreign);
  fs.symlinkSync(join(outside, 'cache'), realCache);
  assert.throws(() => readIndex(root), { code: 'GRAPH_DB_UNSAFE' });
  assert.throws(() => readFreshIndex(root), { code: 'GRAPH_DB_UNSAFE' });
  assert.deepEqual(fs.readFileSync(foreign), before);
});

test('legacy compact shards are readable and upgrade without deleting legacy paths', (t) => {
  const root = fixture(t);
  writeDoc(root, 'legacy');
  const index = buildIndex(root, null);
  const graph = { nodes: index.graph.nodes.length, edges: index.graph.edges.length, shards: {} };
  for (const [kind, shards] of Object.entries(compactGraph(index.graph))) {
    graph.shards[kind] = {};
    for (const [name, rows] of Object.entries(shards)) {
      const path = shardFile(root, kind, name);
      writeJson(path, rows);
      graph.shards[kind][name] = relative(root, path);
    }
  }
  writeJson(manifestPath(root), { version: 15, files: index.files, graph });
  assert.deepEqual(compactGraph(readIndex(root).graph), compactGraph(index.graph));
  assert.equal(readFreshIndex(root).metadata.fullRebuild, true);
  assertPublication(root, 'legacy');
  assert.ok(fs.existsSync(shardFile(root, 'nodes', 'docs')));
});
