import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import test from 'node:test';
import { BackgroundIndexWorker } from '../src/context/index-worker.mjs';
import { readIndex } from '../src/index/cache.mjs';
import { openWriter, workerLease } from '../src/storage/index-store.mjs';

const cli = fileURLToPath(new URL('../bin/dotdotgod.mjs', import.meta.url));
const run = promisify(execFile);
const cache = new URL('../src/index/cache.mjs', import.meta.url).href;
const manifest = (root) => JSON.parse(fs.readFileSync(join(root, '.dotdotgod/manifest.json'), 'utf8'));
const headings = (index) => index.graph.nodes.filter(({ type }) => type === 'heading').map(({ title }) => title);

function fixture(t, config = {}) {
  const temp = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'ddg-structural-worker-')));
  const root = join(temp, 'repo');
  const home = join(temp, 'home');
  fs.mkdirSync(home);
  const write = (path, value) => {
    const file = join(root, path);
    fs.mkdirSync(dirname(file), { recursive: true });
    fs.writeFileSync(file, value);
  };
  write('dotdotgod.config.json', JSON.stringify({ impactRanking: { semantic: { enabled: false } }, ...config }));
  write('docs/README.md', '# Docs\n');
  write('AGENTS.md', '# Rules\n');
  const callbacks = new Map();
  const stopped = new Int32Array(new SharedArrayBuffer(4));
  const resolveEmbedder = t.mock.fn(async () => ({ embed: async (texts) => texts.map(() => [1, 0]) }));
  const worker = new BackgroundIndexWorker(root, {
    home, stopped, resolveEmbedder, tier1Ms: 15, tier2Ms: 20,
    watch(dir, _options, callback) {
      callbacks.set(dir, callback);
      return Object.assign(new EventEmitter(), { close() { callbacks.delete(dir); } });
    },
  });
  // Drive production ticks deterministically without waiting on the polling timer.
  const schedule = t.mock.method(worker, 'scheduleTierOne', () => {});
  worker.start();
  t.after(async () => {
    await worker.close();
    fs.rmSync(temp, { recursive: true, force: true });
  });
  return {
    root, home, worker, stopped, write, schedule, resolveEmbedder,
    event(path, event = 'change') { callbacks.get(root)(event, path); },
    async tick() { await sleep(worker.options.tier1Ms + 1); await worker.tick(worker.token); },
  };
}

function retrieval(worker) {
  return {
    files: worker.store.sql('SELECT path FROM files ORDER BY path').all().map(({ path }) => path),
    vectors: worker.store.sql('SELECT count(*) AS n FROM vectors').get().n,
    queue: worker.store.sql('SELECT count(*) AS n FROM dirty_queue').get().n,
  };
}

async function until(check, description) {
  const deadline = Date.now() + 4500;
  while (!check()) {
    assert.ok(Date.now() < deadline, `Timed out: ${description}`);
    await sleep(5);
  }
}

test('package, rules, ignored local memory, policy and directory events publish with an empty retrieval queue', async (t) => {
  const f = fixture(t, { embedding: { provider: 'openai-compatible', model: 'fixture', baseUrl: 'https://provider.invalid/v1' } });
  execFileSync('git', ['init', '--quiet', '--template='], { cwd: f.root, env: { ...process.env, HOME: f.home } });
  f.write('.gitignore', 'docs/plan/\n');
  f.write('docs/plan/TASKS.md', '# Plan\n');
  f.write('package.json', '{"name":"fixture"}');
  await f.tick();
  f.worker.embedDue = 0;
  await f.tick();
  await f.worker.tier2Pending;
  const baseline = { files: ['docs/README.md'], vectors: 1, queue: 0 };
  assert.deepEqual(retrieval(f.worker), baseline);
  assert.equal(f.resolveEmbedder.mock.callCount(), 1);
  let generation = manifest(f.root).generation;

  async function verify(path, edit, event = 'change') {
    edit();
    const scheduled = f.schedule.mock.callCount();
    f.event(path, event);
    assert.ok(f.schedule.mock.callCount() > scheduled, `scheduled ${path}`);
    assert.deepEqual(retrieval(f.worker), baseline);
    await f.tick();
    const next = manifest(f.root).generation;
    assert.notEqual(next, generation, path);
    generation = next;
    assert.deepEqual(retrieval(f.worker), baseline);
  }

  await verify('package.json', () => f.write('package.json', '{"name":"changed"}'));
  await verify('AGENTS.md', () => f.write('AGENTS.md', '# Revised rules\n'));
  assert.ok(headings(readIndex(f.root)).includes('Revised rules'));
  await verify('docs/plan/TASKS.md', () => f.write('docs/plan/TASKS.md', '# Revised plan\n'));
  assert.ok(headings(readIndex(f.root)).includes('Revised plan'));
  await verify('.gitignore', () => f.write('.gitignore', 'docs/plan/\nnotes/\n'));
  await verify('manual', () => f.write('manual/intro.txt', 'Structural only.'), 'rename');
  await verify('manual', () => fs.rmSync(join(f.root, 'manual'), { recursive: true }), 'rename');
  assert.ok(!readIndex(f.root).files.some(({ path }) => path === 'manual/intro.txt'));
  await f.tick();
  await f.worker.tier2Pending;
  assert.equal(manifest(f.root).generation, generation);
  assert.equal(f.worker.structuralDirty, false);
  assert.equal(f.resolveEmbedder.mock.callCount(), 1);
});

test('foreground in a separate process holds graph.lock while the worker defers and retries', { timeout: 12_000 }, async (t) => {
  const f = fixture(t, { indexing: { backgroundEmbeddings: false } });
  await f.tick();
  const old = manifest(f.root).generation;
  f.write('AGENTS.md', '# Published by foreground\n');
  f.event('AGENTS.md');
  const staged = join(f.home, 'staged');
  const resume = join(f.home, 'resume');
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
    import fs from 'node:fs';
    import { syncBuiltinESMExports } from 'node:module';
    import { readFreshIndex } from ${JSON.stringify(cache)};
    const [root, staged, resume] = process.argv.slice(1);
    const write = fs.writeFileSync;
    fs.writeFileSync = (path, ...args) => {
      write(path, ...args);
      if (typeof path !== 'string' || !path.includes('/generations/') || !path.endsWith('/other.json')) return;
      write(staged, '');
      const state = new Int32Array(new SharedArrayBuffer(4));
      const deadline = Date.now() + 6000;
      while (!fs.existsSync(resume)) {
        if (Date.now() > deadline) throw new Error('foreground was not resumed');
        Atomics.wait(state, 0, 0, 5);
      }
    };
    syncBuiltinESMExports();
    console.log(readFreshIndex(root).index.generation);
  `, f.root, staged, resume], { env: { ...process.env, HOME: f.home }, cwd: f.root, stdio: ['ignore', 'pipe', 'pipe'] });
  const closed = once(child, 'close');
  t.after(async () => { child.kill(); await closed; });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => { stdout += chunk; });
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  await until(() => fs.existsSync(staged), 'foreground stages shards');
  await f.tick();
  assert.equal(f.worker.structuralDirty, true);
  assert.equal(retrieval(f.worker).queue, 0);
  assert.equal(manifest(f.root).generation, old);
  assert.ok(headings(readIndex(f.root)).includes('Rules'));
  fs.writeFileSync(resume, '');
  assert.deepEqual(await closed, [0, null], stderr);
  const published = manifest(f.root);
  assert.notEqual(published.generation, old);
  assert.equal(published.generation, stdout.trim());
  const shards = Object.values(published.graph.shards).flatMap(Object.values);
  assert.equal(shards.length, 6);
  for (const path of shards) {
    assert.ok(path.startsWith(`.dotdotgod/graph/generations/${published.generation}/`));
    assert.ok(Array.isArray(JSON.parse(fs.readFileSync(join(f.root, path), 'utf8'))));
  }
  assert.ok(headings(readIndex(f.root)).includes('Published by foreground'));
  await f.tick();
  assert.equal(f.worker.structuralDirty, false);
  assert.equal(manifest(f.root).generation, published.generation, 'retry does not republish an already fresh index');
  f.write('AGENTS.md', '# Published by worker\n');
  f.event('AGENTS.md');
  await f.tick();
  const { stdout: cliOutput } = await run(process.execPath, [cli, 'graph', 'impact', f.root, '--changed', 'AGENTS.md', '--json'],
    { cwd: f.root, env: { ...process.env, HOME: f.home } });
  assert.notEqual(manifest(f.root).generation, published.generation);
  assert.ok(headings(readIndex(f.root)).includes('Published by worker'));
  assert.equal(JSON.parse(cliOutput).metadata.cacheRefreshed, false);
});

for (const reason of ['lease loss', 'root switch/shutdown']) {
  test(`staged work does not publish after ${reason}`, async (t) => {
    const f = fixture(t, { indexing: { backgroundEmbeddings: false } });
    await f.tick();
    const before = manifest(f.root).generation;
    f.write('AGENTS.md', '# Revoked work\n');
    f.event('AGENTS.md');
    let revoked = false;
    const write = fs.writeFileSync;
    const hook = t.mock.method(fs, 'writeFileSync', (path, ...args) => {
      write(path, ...args);
      if (revoked || typeof path !== 'string' || !path.includes('/generations/') || !path.endsWith('/other.json')) return;
      revoked = true;
      if (reason === 'lease loss') {
        const db = openWriter(f.root, undefined, { nonblocking: true });
        try {
          db.setMeta('worker_lease', JSON.stringify({ pid: process.pid, token: 'successor', expiresAt: Date.now() + 30_000 }));
        } finally { db.close(); }
      } else Atomics.store(f.stopped, 0, 1); // The same fence used by the server before switching roots or shutting down.
    });
    syncBuiltinESMExports();
    try { await f.tick(); }
    finally { hook.mock.restore(); syncBuiltinESMExports(); }
    assert.equal(revoked, true);
    assert.equal(manifest(f.root).generation, before);
    assert.deepEqual(fs.readdirSync(join(f.root, '.dotdotgod/graph/generations')), [before]);
    if (reason === 'lease loss') assert.equal(workerLease(f.worker.store).token, 'successor');
    await f.worker.close();
    assert.equal(f.worker.structuralDirty, false);
  });
}

test('watch off leaves structural freshness to foreground CLI impact', async (t) => {
  const f = fixture(t, { indexing: { watch: false } });
  const cliImpact = async () => JSON.parse((await run(process.execPath,
    [cli, 'graph', 'impact', f.root, '--changed', 'AGENTS.md', '--json'],
    { env: { ...process.env, HOME: f.home }, cwd: f.root })).stdout);
  assert.ok(!f.worker.token);
  assert.ok(!fs.existsSync(join(f.root, '.dotdotgod')));
  await cliImpact();
  f.write('AGENTS.md', '# Rules\n\n[Guide](docs/README.md#missing)\n');
  assert.ok(headings(readIndex(f.root)).includes('Rules'));
  const result = await cliImpact();
  assert.equal(result.metadata.cacheRefreshed, true);
  assert.ok(result.impact.warnings.items.some(({ reason }) => reason === 'BROKEN_ANCHOR'));
  assert.equal((await cliImpact()).metadata.cacheRefreshed, false);
  assert.ok(!fs.existsSync(join(f.root, '.dotdotgod/index.sqlite')));
});
