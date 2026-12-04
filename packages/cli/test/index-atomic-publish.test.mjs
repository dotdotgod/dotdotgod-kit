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
const lockPath = (root) => join(root, '.dotdotgod/graph.lock');
const generations = (root) => join(root, '.dotdotgod/graph/generations');
const manifest = (root) => JSON.parse(fs.readFileSync(manifestPath(root), 'utf8'));
const writeDoc = (root, title) => fs.writeFileSync(join(root, 'README.md'), `# ${title}\n`);
function fixture(t) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'ddg-publish-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return fs.realpathSync(dir);
}
function assertPublication(root, title) {
  const value = manifest(root);
  const files = Object.values(value.graph.shards).flatMap(Object.values);
  assert.equal(files.length, 6);
  for (const file of files) {
    assert.ok(file.startsWith(`.dotdotgod/graph/generations/${value.generation}/`));
    assert.ok(Array.isArray(JSON.parse(fs.readFileSync(join(root, file), 'utf8'))));
  }
  const graph = readIndex(root).graph;
  assert.deepEqual(graph.nodes.filter((node) => node.type === 'heading').map(({ title }) => title), [title]);
  const normalized = (value) => ['nodes', 'edges'].map((kind) => value[kind].map((row) => JSON.stringify(row)).sort());
  assert.deepEqual(normalized(graph), normalized(buildIndex(root, null).graph));
  return value.generation;
}

function child(t, root, script) {
  const processChild = spawn(process.execPath, ['--input-type=module', '-e', `
    import fs from 'node:fs';
    import { join } from 'node:path';
    import { syncBuiltinESMExports } from 'node:module';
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

const pauseStaged = `
  const write = fs.writeFileSync;
  fs.writeFileSync = (path, ...args) => {
    write(path, ...args);
    if (typeof path === 'string' && path.includes('/generations/') && path.endsWith('/other.json')) {
      mark('staged');
      wait('resume');
    }
  };
  syncBuiltinESMExports();
`;

test('two OS writers serialize staging and GC; the waiting writer does not republish', async (t) => {
  const root = fixture(t);
  writeDoc(root, 'old');
  const old = readFreshIndex(root).index.generation;
  writeDoc(root, 'new');
  const first = child(t, root, `${pauseStaged}
    const result = readFreshIndex(root);
    console.log(JSON.stringify([result.index.generation, result.metadata.cacheRefreshed]));
  `);
  await waitFor(root, 'staged');
  assert.equal(manifest(root).generation, old);
  assert.equal(readIndex(root).graph.nodes.find((node) => node.type === 'heading').title, 'old');
  const second = child(t, root, `
    if (refreshStructuralIndexIfStale(root, { nonblocking: true }) !== null) throw new Error('lock bypass');
    const open = fs.openSync;
    fs.openSync = (path, flags, ...args) => {
      if (flags === 'wx' && path.endsWith('/graph.lock')) mark('attempted');
      return open(path, flags, ...args);
    };
    syncBuiltinESMExports();
    const result = readFreshIndex(root);
    console.log(JSON.stringify([result.index.generation, result.metadata.cacheRefreshed]));
  `);
  await waitFor(root, 'attempted');
  assert.equal(fs.readdirSync(generations(root)).length, 2);
  mark(root, 'resume');
  const [generation, refreshed] = await first.result();
  assert.equal(refreshed, true);
  assert.deepEqual(await second.result(), [generation, false]);
  assert.equal(assertPublication(root, 'new'), generation);
  assert.equal(fs.existsSync(lockPath(root)), false);
});

test('revoked lease or changed inputs after staging preserve the last committed generation', async (t) => {
  const root = fixture(t);
  writeDoc(root, 'old');
  const old = readFreshIndex(root).index.generation;
  writeDoc(root, 'stale writer');
  const writer = child(t, root, `${pauseStaged}
    try { readFreshIndex(root); throw new Error('unexpected publish'); }
    catch (error) { if (!error.message.includes('Source changed')) throw error; }
  `);
  await waitFor(root, 'staged');
  writeDoc(root, 'newer writer');
  const newer = child(t, root, `console.log(JSON.stringify(readFreshIndex(root).index.generation));`);
  mark(root, 'resume');
  await writer.result();
  assert.equal(await newer.result(), assertPublication(root, 'newer writer'));
  assert.ok(fs.existsSync(join(generations(root), old)));
  const active = manifest(root).generation;
  writeDoc(root, 'revoked');
  let checks = 0;
  assert.equal(readFreshIndex(root, { nonblocking: true, checkReady: () => ++checks === 1 }), null);
  assert.equal(checks, 2);
  assert.equal(manifest(root).generation, active);
  assert.equal(fs.readdirSync(generations(root)).length, 2);
});

test('a killed publisher leaves a stale PID lock and no partial active generation', async (t) => {
  const root = fixture(t);
  writeDoc(root, 'old');
  const old = readFreshIndex(root).index.generation;
  writeDoc(root, 'recovered');
  const dead = child(t, root, `${pauseStaged} readFreshIndex(root);`);
  await waitFor(root, 'staged');
  dead.processChild.kill('SIGKILL');
  await dead.result('SIGKILL');
  assert.equal(manifest(root).generation, old);
  assert.equal(JSON.parse(fs.readFileSync(lockPath(root))).pid, dead.processChild.pid);
  for (const generation of fs.readdirSync(generations(root))) {
    if (generation !== old) fs.utimesSync(join(generations(root), generation), 1, 1);
  }
  const surviving = child(t, root, `readFreshIndex(root);`);
  await surviving.result();
  assertPublication(root, 'recovered');
  assert.deepEqual(fs.readdirSync(generations(root)).sort(), [old, manifest(root).generation].sort());
  assert.equal(fs.existsSync(lockPath(root)), false);
});

test('a lock-free reader retries twice when successive generations are pruned', async (t) => {
  const root = fixture(t);
  writeDoc(root, 'first');
  readFreshIndex(root);
  const reader = child(t, root, `
    const lstat = fs.lstatSync;
    let attempts = 0;
    fs.lstatSync = (path, ...args) => {
      if (typeof path === 'string' && /generations.*[/]nodes[/]docs[.]json$/.test(path) && attempts < 2) {
        mark('reading' + attempts);
        wait('readerGo' + attempts++);
      }
      return lstat(path, ...args);
    };
    syncBuiltinESMExports();
    const index = readIndex(root);
    console.log(JSON.stringify([attempts, index.generation, index.graph.nodes.find((node) => node.type === 'heading').title]));
  `);
  for (const attempt of [0, 1]) {
    await waitFor(root, `reading${attempt}`);
    const previous = manifest(root).generation;
    fs.utimesSync(join(generations(root), previous), 1, 1);
    writeDoc(root, `step ${attempt}`);
    readFreshIndex(root);
    assert.ok(!fs.existsSync(join(generations(root), previous)));
    mark(root, `readerGo${attempt}`);
  }
  assert.deepEqual(await reader.result(), [2, assertPublication(root, 'step 1'), 'step 1']);
});

test('rejects broken shard sets and rebuilds; never follows manifest/shard symlinks or traversals', (t) => {
  const root = fixture(t);
  const outside = fixture(t);
  const foreign = join(outside, 'docs.json');
  fs.writeFileSync(foreign, '[]');
  writeDoc(root, 'fixture');
  readFreshIndex(root);
  const corrupt = [
    (file) => fs.unlinkSync(file),
    (file) => fs.writeFileSync(file, '['),
    (file) => fs.writeFileSync(file, '[{"not":"a row"}]'),
    (file) => { fs.unlinkSync(file); fs.symlinkSync(foreign, file); },
    (file) => { fs.renameSync(dirname(file), join(outside, 'nodes')); fs.symlinkSync(join(outside, 'nodes'), dirname(file)); },
    (_file, value) => { value.graph.shards.nodes.docs = relative(root, foreign); fs.writeFileSync(manifestPath(root), JSON.stringify(value)); },
  ];
  const denied = [foreign, join(outside, 'nodes/docs.json')];
  const open = fs.openSync;
  t.mock.method(fs, 'openSync', (path, flags, ...args) => {
    if (typeof path === 'string' && (flags !== 'wx') && fs.existsSync(path)) assert.ok(!denied.includes(fs.realpathSync(path)), path);
    return open(path, flags, ...args);
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  for (const mutate of corrupt) {
    const value = manifest(root);
    mutate(join(root, value.graph.shards.nodes.docs), value);
    assert.equal(readIndex(root), null);
    assert.equal(readFreshIndex(root).metadata.fullRebuild, true);
    assertPublication(root, 'fixture');
  }
  assert.ok(fs.existsSync(foreign));
  assert.ok(fs.existsSync(join(outside, 'nodes/docs.json')));
  const stored = manifest(root);
  fs.renameSync(manifestPath(root), join(outside, 'manifest.json'));
  fs.symlinkSync(join(outside, 'manifest.json'), manifestPath(root));
  assert.equal(readIndex(root), null);
  assert.notEqual(readFreshIndex(root).index.generation, stored.generation);
  assert.equal(JSON.parse(fs.readFileSync(join(outside, 'manifest.json'))).generation, stored.generation);
});

test('refuses a graph/cache ancestor symlink before reads or writes', (t) => {
  const root = fixture(t);
  const outside = fixture(t);
  writeDoc(root, 'old');
  readFreshIndex(root);
  const realCache = dirname(manifestPath(root));
  fs.renameSync(realCache, join(outside, 'cache'));
  fs.symlinkSync(join(outside, 'cache'), realCache);
  assert.equal(readIndex(root), null);
  assert.throws(() => readFreshIndex(root), /Unsafe|real directory/);
  fs.unlinkSync(realCache);
  fs.renameSync(join(outside, 'cache'), realCache);
  fs.renameSync(join(realCache, 'graph'), join(outside, 'graph'));
  fs.symlinkSync(join(outside, 'graph'), join(realCache, 'graph'));
  assert.equal(readIndex(root), null);
  assert.throws(() => readFreshIndex(root), /Unsafe/);
  assert.equal(fs.readdirSync(join(outside, 'graph/generations')).length, 1);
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
  writeJson(manifestPath(root), { version: index.version, files: index.files, graph });
  assert.deepEqual(compactGraph(readIndex(root).graph), compactGraph(index.graph));
  assert.equal(readFreshIndex(root).metadata.fullRebuild, true);
  assertPublication(root, 'legacy');
  assert.ok(fs.existsSync(shardFile(root, 'nodes', 'docs')));
});
