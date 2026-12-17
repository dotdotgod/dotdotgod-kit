import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer as httpsServer } from 'node:https';
import { connect, createServer } from 'node:net';
import tls from 'node:tls';
import { test } from 'node:test';
import { validateDecisionProfile } from '../src/decision/profile.mjs';
import { completeDecisionPrompt } from '../src/decision/transport.mjs';
import { createEmbedder } from '../src/query/embedder.mjs';
import { embeddingProfileIdentity, validateEmbeddingProfile } from '../src/query/embedding-config.mjs';

// Self-signed provider.invalid certificate and fixture-only key; never used outside loopback tests.
const key = `-----BEGIN PRIVATE KEY-----
MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQg4r3FhQnfHxJQctoy
t5qaFphFJItbKiQynTFNRP+k1n+hRANCAAQRbxKx8wZ6OkhxU4i9Hb48WL0d3cKQ
6Mf2mztKD+QRhTZDuIT7VmZ2xm47wZxwhqdfDtmUR55YIoCmOJ6Ldtpi
-----END PRIVATE KEY-----`;
const cert = `-----BEGIN CERTIFICATE-----
MIIBiTCCAS+gAwIBAgIUf9/nGZstMy+vxoUtHM6kq59S8DgwCgYIKoZIzj0EAwIw
GzEZMBcGA1UEAwwQcHJvdmlkZXIuaW52YWxpZDAgFw0yMDAxMDEwMDAwMDBaGA8y
MDgwMDEwMTAwMDAwMFowGzEZMBcGA1UEAwwQcHJvdmlkZXIuaW52YWxpZDBZMBMG
ByqGSM49AgEGCCqGSM49AwEHA0IABBFvErHzBno6SHFTiL0dvjxYvR3dwpDox/ab
O0oP5BGFNkO4hPtWZnbGbjvBnHCGp18O2ZRHnlgigKY4not22mKjTzBNMB0GA1Ud
DgQWBBQmd6/p1mUPLnzIOnx8Vkmcx7zMBzAPBgNVHRMBAf8EBTADAQH/MBsGA1Ud
EQQUMBKCEHByb3ZpZGVyLmludmFsaWQwCgYIKoZIzj0EAwIDSAAwRQIhAJvtVBWc
qdr+ZxVgEg8UuyjafwGEK4Ztd8hNcp+EndVTAiBOGYMEdXOaepOq27frAV+7WL65
5KAuNPLq27jTwZWniQ==
-----END CERTIFICATE-----`;
const remote = { provider: 'openai-compatible', model: 'fixture' };
const decision = { ...remote, mode: 'model' };
const proxyUrl = 'socks5h://127.0.0.1:40000';

test('proxy config accepts only credential-free SOCKS remote DNS on loopback with HTTPS providers', () => {
  for (const [validate, profile] of [[validateDecisionProfile, decision], [validateEmbeddingProfile, remote]]) {
    assert.equal(validate({ ...profile, proxy: proxyUrl }).proxy, proxyUrl);
    assert.throws(() => validate({ ...profile, provider: 'ollama', proxy: proxyUrl }), /requires an HTTPS/);
    assert.equal(validate({ ...profile, provider: 'ollama', baseUrl: 'https://provider.invalid', proxy: proxyUrl }).proxy, proxyUrl);
    for (const proxy of [null, 'socks5://127.0.0.1:40000', 'socks5h://localhost:40000', 'socks5h://192.0.2.1:40000',
      'socks5h://fixture-secret@127.0.0.1:40000', 'socks5h://@127.0.0.1:40000', 'socks5h://127.0.0.1',
      `${proxyUrl}?`, `${proxyUrl}#`, `${proxyUrl}/path`, 'socks5h://127.0.0.1:65536']) {
      assert.throws(() => validate({ ...profile, proxy }), { message: /^(decision|embedding)\.proxy must be a credentials-free/ });
    }
  }
  for (const provider of ['host', 'host-classifier']) {
    assert.throws(() => validateDecisionProfile({ ...decision, provider, proxy: proxyUrl }), /does not accept/);
  }
  assert.throws(() => validateDecisionProfile({ ...decision, baseUrl: 'https://169.254.169.254', proxy: proxyUrl }), /link-local/);
  assert.throws(() => validateEmbeddingProfile({ ...remote, provider: 'local', proxy: proxyUrl }), /does not accept/);
  assert.deepEqual(embeddingProfileIdentity({ ...remote, proxy: proxyUrl }), embeddingProfileIdentity(remote));
});

async function listen(t, server) {
  const sockets = new Set();
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => {
    for (const socket of sockets) socket.destroy();
    server.close(resolve);
  }));
  return server.address().port;
}

async function fixture(t, handle) {
  const port = await listen(t, httpsServer({ key, cert }, handle));
  const destinations = [];
  const proxyPort = await listen(t, createServer(client => {
    let greeting = true;
    let pending = Buffer.alloc(0);
    const handshake = bytes => {
      pending = Buffer.concat([pending, bytes]);
      if (greeting) {
        if (pending.length < 2 || pending.length < 2 + pending[1]) return;
        assert.deepEqual(pending.subarray(0, 2 + pending[1]), Buffer.from([5, 1, 0]));
        pending = pending.subarray(3);
        greeting = false;
        client.write(Buffer.from([5, 0]));
      }
      if (pending.length < 5) return;
      assert.deepEqual(pending.subarray(0, 4), Buffer.from([5, 1, 0, 3]));
      const end = 5 + pending[4];
      if (pending.length < end + 2) return;
      destinations.push([pending.toString('ascii', 5, end), pending.readUInt16BE(end)]);
      client.off('data', handshake);
      const upstream = connect(port, '127.0.0.1', () => {
        client.write(Buffer.from([5, 0, 0, 1, 127, 0, 0, 1, 0, 0]));
        client.pipe(upstream).pipe(client);
      });
      upstream.on('error', () => client.destroy());
      client.on('close', () => upstream.destroy());
    };
    client.on('data', handshake);
  }));
  return { baseUrl: `https://provider.invalid:${port}`, proxy: `socks5h://127.0.0.1:${proxyPort}`, destinations, port };
}

function trustFixture(t) {
  const originalConnect = tls.connect;
  t.mock.method(tls, 'connect', opts => originalConnect({ ...opts, ca: cert }));
}

function complete(profile) {
  return completeDecisionPrompt({ profile: validateDecisionProfile(profile), messages: [{ role: 'user', content: 'fixture prompt' }] });
}

test('decision and embedding tunnel POSTs using proxy-side DNS and verified TLS', { timeout: 5000 }, async t => {
  const requests = [];
  const { destinations, port, ...route } = await fixture(t, async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    requests.push([req.url, req.headers.authorization, JSON.parse(body)]);
    res.end(JSON.stringify(req.url.endsWith('/embeddings')
      ? { data: [{ index: 0, embedding: [3, 4] }] } : { choices: [{ message: { content: '{}' } }] }));
  });
  const direct = t.mock.method(globalThis, 'fetch', async () => assert.fail('unexpected direct request'));
  await assert.rejects(complete({ ...decision, ...route }), /request_failed/);
  assert.equal(requests.length, 0);
  trustFixture(t);
  assert.equal(await complete({ ...decision, ...route, apiKey: 'fixture-key' }), '{}');
  const embed = await createEmbedder(validateEmbeddingProfile({ ...remote, ...route, apiKey: 'fixture-key' }));
  assert.deepEqual(await embed(['input'], 'query'), [[0.6, 0.8]]);
  assert.deepEqual(destinations, Array(3).fill(['provider.invalid', port]));
  assert.deepEqual(requests.map(([path, auth]) => [path, auth]), [
    ['/chat/completions', 'Bearer fixture-key'], ['/embeddings', 'Bearer fixture-key'],
  ]);
  assert.deepEqual(requests[1][2], { model: 'fixture', input: ['query: input'] });
  assert.equal(direct.mock.callCount(), 0);
});

test('proxy failures and redirects fail closed; proxied decision responses retain their byte cap', { timeout: 5000 }, async t => {
  trustFixture(t);
  const paths = [];
  let behavior = 'redirect';
  const { destinations, port, ...route } = await fixture(t, (req, res) => {
    paths.push(req.url);
    if (behavior === 'redirect') res.writeHead(307, { location: '/not-followed' }).end();
    else res.end('x'.repeat(64 * 1024 + 1));
  });
  const deadPort = await listen(t, createServer(socket => socket.end()));
  const direct = t.mock.method(globalThis, 'fetch', async () => assert.fail('unexpected direct request'));
  await assert.rejects(complete({ ...decision, ...route, proxy: `socks5h://127.0.0.1:${deadPort}` }), /request_failed/);
  await assert.rejects(complete({ ...decision, ...route }), /request_failed/);
  const embed = await createEmbedder({ ...remote, ...route });
  await assert.rejects(embed(['input']), /redirects are not allowed/);
  behavior = 'oversize';
  await assert.rejects(complete({ ...decision, ...route }), /response_invalid/);
  assert.deepEqual(paths, ['/chat/completions', '/embeddings', '/chat/completions']);
  assert.equal(direct.mock.callCount(), 0);
});

test('cancellation closes a stalled SOCKS handshake', { timeout: 5000 }, async t => {
  const greeting = Promise.withResolvers();
  const disconnected = Promise.withResolvers();
  const port = await listen(t, createServer(socket => {
    socket.once('data', greeting.resolve);
    socket.once('close', disconnected.resolve);
  }));
  const controller = new AbortController();
  const embed = await createEmbedder({ ...remote, proxy: `socks5h://127.0.0.1:${port}` }, { signal: controller.signal });
  const result = embed(['input']);
  await greeting.promise;
  const reason = new Error('embedding cancelled');
  controller.abort(reason);
  await assert.rejects(result, error => error === reason);
  await disconnected.promise;
});
