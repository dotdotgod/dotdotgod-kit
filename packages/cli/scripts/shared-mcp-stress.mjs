#!/usr/bin/env node
import assert from 'node:assert/strict';
import { fork, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const launcher = new URL('../src/context/daemon-client.mjs', import.meta.url);
const script = fileURLToPath(import.meta.url);
const readyTimeout = 20_000;

async function inParallel(tasks) {
  const results = await Promise.allSettled(tasks);
  const failures = results.filter(result => result.status === 'rejected');
  if (failures.length) throw new AggregateError(failures.map(result => result.reason), 'Parallel stress batch failed');
  return results.map(result => result.value);
}

function sdkClient(lease) {
  const client = new Client({ name: 'shared-mcp-stress', version: '1' });
  const transport = new StreamableHTTPClientTransport(new URL(lease.url), {
    requestInit: { headers: lease.headers },
  });
  return { client, transport };
}

async function checkSession(client, root, sessionId) {
  const resume = await client.callTool({ name: 'session_resume', arguments: { sessionId } });
  assert.ok(!resume.isError && resume.structuredContent?.ok, 'session_resume failed');
  const stats = await client.callTool({ name: 'stats', arguments: {} });
  assert.ok(!stats.isError && stats.structuredContent?.ok, 'stats failed');
  assert.equal(stats.structuredContent.sessionId, sessionId);
  assert.equal(stats.structuredContent.path, join(root, '.dotdotgod', 'context', 'context.sqlite'));
}

async function abruptClient(root) {
  assert.ok(process.send && process.env.HOME === process.env.USERPROFILE && homedir() === process.env.HOME);
  assert.equal(root, join(homedir(), 'root-0'));
  process.once('disconnect', () => process.exit(1));
  const { daemonConnection } = await import(launcher);
  const lease = await daemonConnection(root);
  const { client, transport } = sdkClient(lease);
  await client.connect(transport);
  await checkSession(client, root, `abrupt-${process.pid}`);
  process.send('ready'); // Parent kills this process without close or release.
}

function childExit(child) {
  // Attach immediately, even if the child exits before a readiness check.
  return new Promise(resolve => {
    child.once('error', error => resolve({ error }));
    child.once('exit', (code, signal) => resolve({ code, signal }));
  });
}

async function stopChild(child, exited) {
  if (child.pid && child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  const result = await exited;
  if (result.error) throw result.error;
  return result;
}

async function stress(counts, duration, quick) {
  const home = realpathSync(mkdtempSync(join(process.platform === 'darwin' ? '/tmp' : tmpdir(), 'ddg-stress-')));
  const env = { HOME: home, USERPROFILE: home, TMPDIR: home, PATH: process.env.PATH, LANG: process.env.LANG };
  // daemonConnection forwards process.env to attachments; do not forward the user's credentials/config.
  for (const key of Object.keys(process.env)) delete process.env[key];
  for (const [key, value] of Object.entries(env)) if (value !== undefined) process.env[key] = value;
  const abort = new AbortController();
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => abort.abort(new Error(`Interrupted by ${signal}`)));
  let daemon;
  let daemonExited;
  let daemonStatus;
  const started = performance.now();
  let session = 0;
  let samples = 0;
  let peakRss = 0;

  async function until(label, probe, timeout = readyTimeout) {
    const deadline = performance.now() + timeout;
    do {
      abort.signal.throwIfAborted();
      const result = await probe();
      if (result) return result;
      await wait(50, undefined, { signal: abort.signal });
    } while (performance.now() < deadline);
    assert.fail(`Timed out: ${label}`);
  }

  try {
    assert.equal(homedir(), home);
    const runtime = join(home, '.dotdotgod-daemon');
    const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url)));
    assert.ok(Buffer.byteLength(join(runtime, `${version}.sock`)) <= 103, 'Temporary socket path is too long');
    const { daemonConnection, daemonStatus: status } = await import(launcher);
    daemonStatus = status;
    const { openReadOnly, workerLease } = await import('../src/storage/index-store.mjs');
    assert.deepEqual(await daemonStatus(), { running: false });
    mkdirSync(runtime, { mode: 0o700 });

    const createRoot = name => {
      const root = join(home, name);
      mkdirSync(join(root, 'docs'), { recursive: true });
      writeFileSync(join(root, 'docs', 'README.md'), `# Stress fixture ${name}\n`);
      writeFileSync(join(root, 'dotdotgod.config.json'), '{"indexing":{"backgroundEmbeddings":false}}\n');
      return root;
    };
    const roots = Array.from({ length: Math.min(counts.clients, 3) }, (_, i) => createRoot(`root-${i}`));
    const worker = root => {
      const store = openReadOnly(root);
      try { return store && workerLease(store); }
      finally { store?.close(); }
    };
    const workersReady = activeRoots => until('live index worker leases', () => activeRoots.every(root => {
      const lease = worker(root);
      return lease?.pid === daemon.pid && lease.expiresAt > Date.now();
    }));
    const ownedStatus = async () => {
      const current = await daemonStatus();
      if (current.running) assert.equal(current.pid, daemon.pid, 'Unexpected PID in isolated runtime');
      return current;
    };
    const sample = async (phase, clients, projects) => {
      const current = await ownedStatus();
      assert.ok(current.running, `${phase}: daemon stopped`);
      assert.equal(current.clients, clients, `${phase}: attachment count`);
      assert.equal(current.projects, projects, `${phase}: project worker count`);
      peakRss = Math.max(peakRss, current.rss);
      samples++;
      console.log(JSON.stringify({ phase, elapsedSeconds: Math.round((performance.now() - started) / 1000), ...current }));
    };
    const drained = async (phase, checkedRoots = roots) => {
      await sample(phase, 0, 0);
      for (const root of checkedRoots) {
        const store = openReadOnly(root);
        assert.ok(store, `Cannot verify worker lease: ${root}`);
        try { assert.equal(workerLease(store), null, `Worker lease not removed: ${root}`); }
        finally { store.close(); }
      }
    };
    const startDaemon = async () => {
      assert.deepEqual(await daemonStatus(), { running: false });
      // Launch the production entry point ourselves so no PID from status is ever a kill target.
      daemon = spawn(process.execPath, [fileURLToPath(launcher), 'serve'], {
        cwd: runtime, env: process.env, stdio: ['ignore', 'ignore', 'inherit'],
      });
      daemonExited = childExit(daemon);
      await until('owned daemon startup', async () => {
        assert.ok(daemon.pid && daemon.exitCode === null && daemon.signalCode === null, 'Daemon launcher exited');
        return (await ownedStatus()).running;
      });
    };
    const closeClient = async ({ client, lease }) => {
      try { await client.close(); }
      finally { await lease.release(); }
      assert.equal(await lease.alive(), false);
    };
    const openClient = async root => {
      abort.signal.throwIfAborted();
      const lease = await daemonConnection(root);
      const { client, transport } = sdkClient(lease);
      const connection = { client, lease };
      try {
        await client.connect(transport);
        await checkSession(client, root, `stress-${++session}`);
        return connection;
      } catch (error) {
        await closeClient(connection);
        throw error;
      }
    };

    async function concurrentWave(phase) {
      // Keep all sessions attached until their individual session/root checks and the load sample finish.
      const connections = [];
      try {
        await inParallel(Array.from({ length: counts.clients }, async (_, i) => {
          connections.push(await openClient(roots[i % roots.length]));
        }));
        assert.equal(new Set(connections.map(({ lease }) => lease.headers.Authorization)).size, counts.clients);
        await workersReady(roots);
        await sample(`${phase}-loaded`, counts.clients, roots.length);
      } finally {
        await inParallel(connections.map(closeClient));
      }
      await drained(`${phase}-drained`);
    }

    await startDaemon();
    await sample('cold', 0, 0);
    await concurrentWave('concurrent');
    for (let i = 0; i < counts['release-cycles']; i++) {
      await closeClient(await openClient(roots[i % roots.length]));
    }
    await drained('release-cycles');
    for (let i = 0; i < counts['project-changes']; i++) {
      const root = createRoot(`switch-${i}`);
      const connection = await openClient(root);
      try { await workersReady([root]); }
      finally { await closeClient(connection); }
      await drained(`project-change-${i + 1}`, [root]);
    }
    for (let i = 0; i < counts.recoveries; i++) {
      const root = roots[i % roots.length];
      // Capture a live SDK session and kill its server without sending release.
      const { client, lease: stale } = await openClient(root);
      const previous = daemon.pid;
      try {
        await workersReady([root]);
        await sample(`before-recovery-${i + 1}`, 1, 1);
        assert.equal((await stopChild(daemon, daemonExited)).signal, 'SIGKILL');
        assert.equal(await stale.alive(), false);
      } finally { await client.close(); }
      await startDaemon();
      assert.notEqual(daemon.pid, previous);
      const connection = await openClient(root);
      try {
        assert.equal(await stale.alive(), false);
        assert.notEqual(connection.lease.headers.Authorization, stale.headers.Authorization);
        await workersReady([root]);
      } finally { await closeClient(connection); }
      await drained(`recovery-${i + 1}`);
    }
    for (let i = 0; i < counts['abrupt-exits']; i += 10) {
      const size = Math.min(10, counts['abrupt-exits'] - i);
      const children = Array.from({ length: size }, () => {
        const child = fork(script, ['--abrupt-client', roots[0]], {
          execArgv: [], stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
        });
        const exited = childExit(child);
        let ready = false;
        child.once('message', message => { ready = message === 'ready'; });
        return { child, exited, ready: () => ready };
      });
      try {
        await until('abrupt clients attached', () => children.every(entry => {
          assert.ok(entry.child.pid && entry.child.exitCode === null && entry.child.signalCode === null, 'Abrupt client exited before ready');
          return entry.ready();
        }));
        await workersReady([roots[0]]);
        await sample(`before-abrupt-exits-${i + size}`, size, 1);
      } finally {
        await inParallel(children.map(async ({ child, exited }) => {
          assert.equal((await stopChild(child, exited)).signal, 'SIGKILL');
        }));
      }
      await until('dead-client lease/worker reclamation', async () => {
        const current = await ownedStatus();
        return current.running && !current.clients && !current.projects;
      });
      await drained(`abrupt-exits-${i + size}`);
    }

    const soakDeadline = performance.now() + duration * 1000;
    for (let wave = 1; performance.now() < soakDeadline; wave++) {
      await concurrentWave(`soak-${wave}`);
      const delay = Math.min(30_000, soakDeadline - performance.now());
      if (delay > 0) await wait(delay, undefined, { signal: abort.signal });
    }
    if (!quick) {
      await until('daemon idle exit', () => daemon.exitCode !== null || daemon.signalCode !== null, 70_000);
      assert.deepEqual(await daemonExited, { code: 0, signal: null });
      assert.deepEqual(await daemonStatus(), { running: false });
    }
  } finally {
    if (daemon) await stopChild(daemon, daemonExited);
    assert.ok(!(await daemonStatus?.())?.running, `Unowned daemon in ${home}; leaving fixture untouched`);
    rmSync(home, { recursive: true, force: true });
  }
  console.log(JSON.stringify({ result: 'passed', ...counts, soakSeconds: duration, samples, peakRss }));
}

async function main() {
  if (process.argv[2] === '--abrupt-client') return abruptClient(process.argv[3]);
  const defaults = { clients: [100, 6], 'release-cycles': [1000, 20], 'project-changes': [100, 4],
    recoveries: [50, 2], 'abrupt-exits': [100, 4] };
  const options = Object.fromEntries([...Object.keys(defaults), 'duration-seconds'].map(key => [key, { type: 'string' }]));
  for (const key of ['help', 'quick', 'soak']) options[key] = { type: 'boolean' };
  const { values } = parseArgs({ options });
  if (values.help) {
    console.log(`Usage: node packages/cli/scripts/shared-mcp-stress.mjs [--quick | --soak]\n` +
      `  Full (default): ${Object.entries(defaults).map(([key, [full]]) => `--${key} ${full}`).join(' ')}\n` +
      `  --quick: smaller counts and skip the 60s idle-exit check\n` +
      `  --soak: full run, then repeat the concurrent wave for 8h (RSS in bytes)\n` +
      `  --duration-seconds N: override the soak duration; counts above can also be overridden\n` +
      `  Requires macOS or Linux (the production daemon is not available on other platforms).`);
    return;
  }
  assert.ok(['darwin', 'linux'].includes(process.platform), 'Shared MCP is unsupported on this platform');
  assert.ok(!(values.quick && values.soak), 'Choose --quick or --soak');
  const integer = (key, fallback, min = 1) => {
    const value = Number(values[key] ?? fallback);
    assert.ok(Number.isSafeInteger(value) && value >= min, `--${key} requires an integer >= ${min}`);
    return value;
  };
  const counts = Object.fromEntries(Object.entries(defaults).map(([key, sizes]) => [key, integer(key, sizes[values.quick ? 1 : 0])]));
  await stress(counts, integer('duration-seconds', values.soak ? 8 * 60 * 60 : 0, 0), values.quick);
}

await main().catch(error => {
  console.error(error);
  process.exitCode = 1;
  if (process.connected) process.disconnect();
});
