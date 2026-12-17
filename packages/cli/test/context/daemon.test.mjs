import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, maxHeaderSize } from 'node:http';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as wait } from 'node:timers/promises';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const moduleUrl = new URL('../../src/context/daemon-client.mjs', import.meta.url).href;
async function until(probe) {
  for (let i = 0; i < 100; i++) {
    const value = await probe();
    if (value) return value;
    await wait(30);
  }
  assert.fail('Fixture did not reach expected state');
}

test('shared daemon serves concurrent attachments and replaces a stopped fixture', { skip: !['darwin', 'linux'].includes(process.platform) }, async t => {
  const home = mkdtempSync(join(process.platform === 'darwin' ? '/tmp' : tmpdir(), 'ddg-'));
  const dir = join(home, '.dotdotgod-daemon');
  const original = process.env.HOME;
  process.env.HOME = home;
  const { daemonConnection, daemonStatus } = await import(moduleUrl);
  const roots = [0, 1].map(() => realpathSync(mkdtempSync(join(home, 'project-'))));
  const originalToken = process.env.FIXTURE_TOKEN;
  let backgroundAuthorized = false;
  const provider = createServer(async (req, res) => {
    backgroundAuthorized ||= req.headers.authorization === 'Bearer fixture-one';
    let data = '';
    for await (const chunk of req) data += chunk;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ data: JSON.parse(data).input.map((_, index) => ({ index, embedding: [1, 0] })) }));
  });
  let daemonPid;
  let leases = [];
  const clients = [];
  try {
    assert.deepEqual(await daemonStatus(), { running: false });
    assert.equal(existsSync(dir), false);
    // Independent client processes actually contend on the startup lock.
    const starters = roots.map(root => spawn(process.execPath, ['--input-type=module', '-e', `
      const { daemonConnection } = await import(${JSON.stringify(moduleUrl)});
      const lease = await daemonConnection(${JSON.stringify(root)});
      console.log(lease.url);
    `], { stdio: ['ignore', 'pipe', 'inherit'] }));
    const endpoints = await Promise.all(starters.map(async child => {
      let data = '';
      child.stdout.on('data', chunk => { data += chunk; });
      assert.equal((await once(child, 'close'))[0], 0);
      return data.trim();
    }));
    assert.equal(endpoints[0], endpoints[1]);
    assert.match(endpoints[0], /^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
    daemonPid = (await daemonStatus()).pid;
    await until(async () => (await daemonStatus()).clients === 0);

    provider.listen(0, '127.0.0.1');
    await once(provider, 'listening');
    process.env.FIXTURE_TOKEN = 'fixture-one';
    mkdirSync(join(roots[0], 'docs'));
    writeFileSync(join(roots[0], 'docs', 'README.md'), '# Embedding fixture\n\nWorker authorization.\n');
    writeFileSync(join(roots[0], 'dotdotgod.config.json'), JSON.stringify({ embedding: {
      provider: 'openai-compatible', model: 'fixture', apiKeyEnv: 'FIXTURE_TOKEN', baseUrl: `http://127.0.0.1:${provider.address().port}/v1`,
    } }));
    const count = Number(process.env.DDG_TEST_CLIENTS || 3);
    leases = await Promise.all(Array.from({ length: count }, (_, i) => daemonConnection(roots[i === 1 ? 1 : 0])));
    assert.equal(new Set(leases.map(entry => entry.url)).size, 1);
    assert.equal(new Set(leases.map(entry => entry.headers.Authorization)).size, count);
    assert.equal(await leases[0].alive(), true);
    assert.equal((await fetch(leases[0].url)).status, 403);
    assert.equal((await fetch(leases[0].url, { headers: { ...leases[0].headers, Origin: 'https://example.org' } })).status, 403);
    await Promise.all(leases.map(async ({ url, headers }, i) => {
      const client = clients[i] = new Client({ name: 'fixture', version: '1' });
      await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers } }));
      await client.callTool({ name: 'session_resume', arguments: { sessionId: 'client-' + i } });
    }));
    await Promise.all(clients.map(async (client, i) => {
      const stats = (await client.callTool({ name: 'stats', arguments: {} })).structuredContent;
      assert.equal(stats.sessionId, 'client-' + i);
      assert.ok(stats.path.startsWith(roots[i === 1 ? 1 : 0] + '/'));
    }));
    const status = await daemonStatus();
    t.diagnostic(JSON.stringify(status));
    assert.equal(status.pid, daemonPid);
    assert.equal(status.projects, 2);
    assert.equal(status.clients, count);
    assert.ok(status.rss > 0);

    await until(() => backgroundAuthorized);
    process.env.FIXTURE_TOKEN = 'fixture-two';
    await assert.rejects(daemonConnection(roots[0]), { code: 'DDG_UNAVAILABLE' });
    writeFileSync(join(roots[1], 'pending.md'), '# Pending ingestion\n');
    const queued = await clients[1].callTool({ name: 'ingestion_job_start', arguments: {
      kind: 'index', input: { path: 'pending.md', scope: 'session' },
    } });
    assert.equal(queued.structuredContent?.ok, true);
    await Promise.all(leases.map(entry => entry.release()));
    await Promise.all(clients.map(client => client.close()));
    assert.equal((await daemonStatus()).projects, 0);
    assert.equal(await leases[0].alive(), false);
    const rotated = await daemonConnection(roots[0]);
    assert.equal(await rotated.alive(), true);
    await rotated.release();
    const config = join(roots[0], 'dotdotgod.config.json');
    for (const malformed of ['{', '{"embedding":{"provider":"invalid","model":"fixture"}}']) {
      writeFileSync(config, malformed);
      await assert.rejects(daemonConnection(roots[0]), { code: 'DDG_UNAVAILABLE' });
    }

    const before = await daemonConnection(roots[1]);
    process.kill(daemonPid, 'SIGTERM');
    const after = await daemonConnection(roots[1]);
    if (after.url === before.url) {
      // Attachment can win the race; wait for the old endpoint and then renew.
      await until(async () => !(await after.alive()));
    }
    const renewed = after.url === before.url ? await daemonConnection(roots[1]) : after;
    assert.notEqual((await daemonStatus()).pid, daemonPid);
    assert.equal(await before.alive(), false);
    assert.equal(await renewed.alive(), true);
    assert.notEqual(renewed.headers.Authorization, before.headers.Authorization);
    await renewed.release();
  } finally {
    await Promise.allSettled(clients.map(client => client.close()));
    const status = await daemonStatus();
    if (status.running) {
      assert.equal(lstatSync(dir).mode & 0o077, 0);
      process.kill(status.pid, 'SIGTERM');
      await until(async () => !(await daemonStatus()).running);
    }
    provider.close();
    provider.closeAllConnections();
    if (originalToken === undefined) delete process.env.FIXTURE_TOKEN;
    else process.env.FIXTURE_TOKEN = originalToken;
    if (original === undefined) delete process.env.HOME;
    else process.env.HOME = original;
    rmSync(home, { recursive: true, force: true });
  }
});

test('verified control socket transport failures allow fallback without removing the listener', { skip: !['darwin', 'linux'].includes(process.platform) }, async () => {
  const home = mkdtempSync(join(process.platform === 'darwin' ? '/tmp' : tmpdir(), 'ddg-'));
  const original = process.env.HOME;
  process.env.HOME = home;
  const dir = join(home, '.dotdotgod-daemon');
  const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url)));
  const socketPath = join(dir, version + '.sock');
  const originalPadding = process.env.DDG_TEST_DAEMON_PADDING;
  let failPath, failure, receivedPadding;
  const control = createServer(async (req, res) => {
    if (req.url === failPath && failure === 'reset') return req.socket.destroy();
    // Like the real daemon, drain attachment JSON before replying and closing the socket.
    // Otherwise a large environment body can hit EPIPE while the client is still writing it.
    const chunks = [];
    try { for await (const chunk of req) chunks.push(chunk); }
    catch { return; }
    if (req.url === failPath) {
      if (failure === 'denied') res.writeHead(403).flushHeaders();
      return;
    }
    if (req.url === '/status') return res.end(JSON.stringify({ running: true, pid: process.pid, clients: 0, projects: 0, rss: 1 }));
    if (req.url === '/connect') {
      receivedPadding = JSON.parse(Buffer.concat(chunks)).env.DDG_TEST_DAEMON_PADDING;
      return res.end(JSON.stringify({ port: 1, token: 'a'.repeat(64) }));
    }
    res.end(JSON.stringify({ alive: true }));
  });
  try {
    const { daemonConnection, daemonStatus } = await import(moduleUrl + '?transport-fixture');
    mkdirSync(dir, { mode: 0o700 });
    control.listen(socketPath);
    await once(control, 'listening');
    chmodSync(socketPath, 0o600);
    const inode = lstatSync(socketPath).ino;
    process.env.DDG_TEST_DAEMON_PADDING = 'x'.repeat(Math.max(160_000, maxHeaderSize + 1));
    const lease = await daemonConnection(home);
    assert.ok(receivedPadding === process.env.DDG_TEST_DAEMON_PADDING);
    failPath = '/status';
    failure = 'reset';
    await assert.rejects(daemonConnection(home), { code: 'DDG_UNAVAILABLE' });
    assert.deepEqual(await daemonStatus(), { running: false });
    failure = 'hang';
    await assert.rejects(daemonConnection(home), { code: 'DDG_UNAVAILABLE' });
    assert.equal(lstatSync(socketPath).ino, inode);
    failPath = '/alive';
    failure = 'reset';
    assert.equal(await lease.alive(), false);
    failure = 'denied';
    await assert.rejects(lease.alive(), /refused alive: 403/);
    failPath = '/connect';
    await assert.rejects(daemonConnection(home), /refused connect: 403/);
  } finally {
    control.closeAllConnections();
    await new Promise(resolve => control.close(resolve));
    if (originalPadding === undefined) delete process.env.DDG_TEST_DAEMON_PADDING;
    else process.env.DDG_TEST_DAEMON_PADDING = originalPadding;
    if (original === undefined) delete process.env.HOME;
    else process.env.HOME = original;
    rmSync(home, { recursive: true, force: true });
  }
});
