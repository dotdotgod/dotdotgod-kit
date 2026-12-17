import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer as createHttpServer, request } from 'node:http';
import { createServer } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { publishWindowsEndpoint, verifyWindowsAcl, windowsDirectory, windowsListener, windowsSocket } from '../../src/context/daemon-windows.mjs';
import { daemonConnection, daemonStatus } from '../../src/context/daemon-client.mjs';

const native = { skip: process.platform !== 'win32' };
const moduleUrl = new URL('../../src/context/daemon-client.mjs', import.meta.url).href;
const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url)));
const unavailable = { code: 'DDG_UNAVAILABLE' };

function fixture(t) {
  // Use the real local profile's ACL ancestry, not a potentially shared TEMP directory.
  const profile = mkdtempSync(join(homedir(), 'ddg-test-'));
  const original = process.env.USERPROFILE;
  process.env.USERPROFILE = profile;
  t.after(() => {
    if (original === undefined) delete process.env.USERPROFILE;
    else process.env.USERPROFILE = original;
    rmSync(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  });
  const dir = windowsDirectory();
  return { profile, dir, endpoint: join(dir, version + '.json') };
}

async function until(probe) {
  const deadline = Date.now() + 10_000;
  do {
    if (await probe()) return;
    await wait(100);
  } while (Date.now() < deadline);
  assert.fail('Windows daemon did not reach expected state');
}

async function listen(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server.address().port;
}

test('loopback control requires both peers to know the PSK before sending HTTP', async () => {
  let calls = 0;
  const { control, key } = windowsListener((req, res) => { calls++; res.end('ok'); });
  const port = await listen(control);
  try {
    const deadline = () => AbortSignal.timeout(5000);
    await assert.rejects(windowsSocket({ port, key: Buffer.alloc(32).toString('hex') }, deadline()), unavailable);
    assert.equal(calls, 0);
    const socket = await windowsSocket({ port, key: key.toString('hex') }, deadline());
    try {
      const req = request({ createConnection: () => socket, method: 'POST', headers: { Connection: 'close' } });
      req.end('fixture');
      const [res] = await once(req, 'response');
      res.resume();
      await once(res, 'end');
      assert.equal(res.statusCode, 200);
      assert.equal(calls, 1);
    } finally { socket.destroy(); }
  } finally { await new Promise(resolve => control.close(resolve)); }
});

test('Windows clients share one daemon, serve MCP, release leases and recover after termination', native, async t => {
  const { profile, dir, endpoint } = fixture(t);
  let pid;
  const client = new Client({ name: 'windows-fixture', version: '1' });
  try {
    assert.deepEqual(await daemonStatus(), { running: false });
    assert.equal(existsSync(dir), false);
    const start = () => new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['--input-type=module', '-e', `
        const { daemonConnection, daemonStatus } = await import(${JSON.stringify(moduleUrl)});
        await daemonConnection(process.env.USERPROFILE);
        console.log((await daemonStatus()).pid);
      `], { windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'] });
      let stdout = '';
      child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
      child.on('error', reject);
      child.on('close', code => code === 0 ? resolve(Number(stdout.trim())) : reject(new Error(`Starter exited: ${code}`)));
    });
    const starters = await Promise.allSettled([start(), start()]);
    pid = (await daemonStatus()).pid;
    assert.ok(pid > 0);
    assert.deepEqual(starters, [0, 1].map(() => ({ status: 'fulfilled', value: pid })));
    await until(async () => (await daemonStatus()).clients === 0);
    const [first, second] = await Promise.all([daemonConnection(profile), daemonConnection(profile)]);
    assert.equal(first.url, second.url);
    assert.notEqual(first.headers.Authorization, second.headers.Authorization);
    assert.equal((await daemonStatus()).clients, 2);
    assert.equal(await first.alive(), true);
    await client.connect(new StreamableHTTPClientTransport(new URL(first.url), { requestInit: { headers: first.headers } }));
    assert.ok((await client.listTools()).tools.some(tool => tool.name === 'stats'));
    await client.close();
    await first.release();
    assert.equal(await first.alive(), false);
    assert.equal(await second.alive(), true);
    await second.release();
    assert.equal((await daemonStatus()).clients, 0);

    const previous = readFileSync(endpoint, 'utf8');
    process.kill(pid, 'SIGTERM');
    await until(async () => !(await daemonStatus()).running);
    const renewed = await daemonConnection(profile);
    pid = (await daemonStatus()).pid;
    assert.ok(pid > 0);
    assert.ok(readFileSync(endpoint, 'utf8') !== previous, 'restart rotates the rendezvous secret');
    assert.equal(await renewed.alive(), true);
    await renewed.release();
  } finally {
    await client.close();
    const status = await daemonStatus();
    if (status.running) process.kill(status.pid, 'SIGTERM');
    await until(async () => !(await daemonStatus()).running);
  }
});

test('Windows rejects a fake server without sending HTTP or the attachment env', native, async t => {
  const { profile, dir, endpoint } = fixture(t);
  await verifyWindowsAcl(dir, { create: true });
  let connections = 0;
  let received = Buffer.alloc(0);
  const impostor = createServer(socket => {
    connections++;
    socket.once('data', bytes => { received = bytes; socket.end('HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n'); });
  });
  try {
    await publishWindowsEndpoint(dir, endpoint, await listen(impostor), Buffer.alloc(32, 42));
    process.env.DDG_WINDOWS_TEST_SECRET = 'attachment-environment-must-not-leak';
    await assert.rejects(daemonConnection(profile), unavailable);
    assert.equal(connections, 1);
    assert.equal(received[0], 0x16, 'only a TLS ClientHello reached the fake server');
    assert.equal(received.includes(process.env.DDG_WINDOWS_TEST_SECRET), false);
  } finally {
    delete process.env.DDG_WINDOWS_TEST_SECRET;
    await new Promise(resolve => impostor.close(resolve));
  }
});

test('Windows ACL diagnostics report the ancestor level and offending mask', native, async t => {
  const { profile, dir } = fixture(t);
  await verifyWindowsAcl(dir, { create: true });
  execFileSync(join(process.env.SystemRoot, 'System32', 'icacls.exe'), [profile, '/grant', '*S-1-5-7:(WD)'], { windowsHide: true });
  await assert.rejects(verifyWindowsAcl(dir), {
    ...unavailable, message: /^Shared MCP unavailable \(Windows ACL: ancestor writable level=1 mask=0x00[01]00002\)$/,
  });
});

test('Windows refuses to read a rendezvous file with a non-user ACL grant', native, async t => {
  const { profile, dir, endpoint } = fixture(t);
  await verifyWindowsAcl(dir, { create: true });
  let contacted = false;
  const listener = createHttpServer((_req, res) => res.end());
  listener.on('connection', () => { contacted = true; });
  try {
    assert.equal(await verifyWindowsAcl(dir, { file: endpoint }), false);
    await assert.rejects(verifyWindowsAcl(dir, { file: dir }), {
      ...unavailable, message: 'Shared MCP unavailable (Windows ACL: file path-type)',
    });
    await publishWindowsEndpoint(dir, endpoint, await listen(listener), Buffer.alloc(32, 42));
    execFileSync(join(process.env.SystemRoot, 'System32', 'icacls.exe'), [endpoint, '/grant', '*S-1-1-0:(R)'], { windowsHide: true });
    await assert.rejects(daemonConnection(profile), {
      ...unavailable, message: 'Shared MCP unavailable (Windows ACL: file ace-count)',
    });
    assert.deepEqual(await daemonStatus(), { running: false });
    assert.equal(contacted, false);
  } finally { await new Promise(resolve => listener.close(resolve)); }
});
