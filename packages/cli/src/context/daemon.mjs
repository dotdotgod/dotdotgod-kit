import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { realpathSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, isAbsolute } from 'node:path';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createContextServer } from './server.mjs';
import { startBackgroundIndexer } from './index-worker.mjs';
import { closeLocalInferencePool } from '../query/embedder.mjs';
import { resolveEmbeddingProfile } from '../query/embedding-config.mjs';
import { readMemoryConfig } from '../memory/config.mjs';
import { publishWindowsEndpoint, windowsListener } from './daemon-windows.mjs';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const validToken = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 1024 * 1024) throw new Error('Oversize request');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

export async function serve(socketPath) {
  const clients = new Map();
  const projects = new Map();
  const draining = new Set();
  let idle;
  let closing = false;
  function scheduleIdle() {
    if (!closing && !clients.size && !draining.size && !idle) idle = setTimeout(shutdown, 60_000);
  }
  function startIndex(root, project) {
    project.worker ??= startBackgroundIndexer(root, project.credential);
    // The attachment owns maintenance even when its HTTP transport is replaced.
    return { close() {} };
  }

  async function releaseProject({ project, root }) {
    if (--project.refs) return;
    try { await project.worker?.close(); }
    finally { projects.delete(root); }
  }

  async function release(token) {
    const client = clients.get(token);
    if (!client) return;
    clients.delete(token);
    const pending = (async () => {
      try {
        await client.transportClosing;
        if (client.context) {
          try { await client.context.server.close(); }
          finally { await client.context.dispose(); }
        }
      } finally { await releaseProject(client); }
    })();
    draining.add(pending);
    try { await pending; }
    finally {
      draining.delete(pending);
      scheduleIdle();
    }
  }

  async function handle(req, res) {
    const token = req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
    const client = clients.get(token);
    if (!client || req.url !== '/mcp' || req.headers.origin !== undefined || req.headers.host !== '127.0.0.1:' + http.address()?.port) {
      return res.writeHead(403).end();
    }
    const body = req.method === 'POST' ? await readBody(req) : undefined;
    if (clients.get(token) !== client || client.transportClosing) return res.writeHead(404).end();
    if (!client.transport) {
      if (req.method !== 'POST' || req.headers['mcp-session-id'] || body?.method !== 'initialize') return res.writeHead(404).end();
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: randomUUID, enableJsonResponse: true });
      const context = createContextServer({ explicitRoot: client.root, env: client.env, startIndex: root => startIndex(root, client.project) });
      client.context = context;
      client.transport = transport;
      client.ready = context.server.connect(transport);
    }
    const transport = client.transport;
    await client.ready;
    if (clients.get(token) !== client || client.transportClosing) return res.writeHead(404).end();
    await transport.handleRequest(req, res, body);
    if (req.method === 'DELETE' && res.statusCode === 200 && client.transport === transport && !client.transportClosing) {
      const context = client.context;
      client.transport = client.context = undefined;
      client.transportClosing = context.dispose().finally(() => { client.transportClosing = undefined; });
      await client.transportClosing;
    }
  }
  const http = createServer((req, res) => {
    handle(req, res).catch(() => res.headersSent ? res.destroy() : res.writeHead(400).end());
  });

  async function command(req, res) {
    if (req.headers.origin !== undefined || req.headers.host !== 'localhost') return res.writeHead(403).end();
    if (req.method !== 'POST') return res.writeHead(405).end();
    if (closing) return res.writeHead(503).end();
    const send = value => res.end(JSON.stringify(value));
    if (req.url === '/status') return send({ running: true, pid: process.pid, clients: clients.size,
      projects: [...projects.values()].filter(project => project.worker).length, rss: process.memoryUsage.rss() });
    if (!['/connect', '/alive', '/release'].includes(req.url)) return res.writeHead(404).end();
    const input = await readBody(req);
    if (closing) return res.writeHead(503).end();
    if (!object(input)) return res.writeHead(400).end();
    if (req.url !== '/connect') {
      if (!validToken(input.token)) return res.writeHead(400).end();
      if (req.url === '/alive') return send({ alive: clients.has(input.token) });
      await release(input.token);
      return send({ ok: true });
    }
    const { env, pid } = input;
    if (typeof input.root !== 'string' || !isAbsolute(input.root) || !Number.isSafeInteger(pid) || pid <= 0 || pid > 2 ** 31 - 1
      || !object(env) || !Object.values(env).every(value => typeof value === 'string')) return res.writeHead(400).end();
    const root = realpathSync(input.root);
    if (!statSync(root).isDirectory()) return res.writeHead(400).end();
    process.kill(pid, 0);
    let name;
    try {
      const { indexing, errors } = readMemoryConfig(root);
      if (errors.length) return res.writeHead(503).end();
      const { profile } = resolveEmbeddingProfile(root);
      if (indexing.watch && indexing.backgroundEmbeddings) name = profile?.apiKeyEnv;
    } catch { return res.writeHead(503).end(); }
    const value = name !== undefined && Object.hasOwn(env, name) ? env[name] : undefined;
    let project = projects.get(root);
    if (project && (!project.refs || project.credential.name !== name || project.credential.value !== value)) return res.writeHead(503).end();
    const token = randomBytes(32).toString('hex');
    if (!project) projects.set(root, project = { credential: { name, value }, refs: 0 });
    project.refs++;
    clearTimeout(idle);
    idle = undefined;
    clients.set(token, { root, pid, project, env: { ...env, DOTDOTGOD_PROJECT_ROOT: root, PWD: root } });
    send({ token, port: http.address().port });
  }
  const controlHandler = (req, res) => {
    command(req, res).catch(() => res.headersSent ? res.destroy() : res.writeHead(400).end());
  };
  const windows = process.platform === 'win32' ? windowsListener(controlHandler) : undefined;
  const control = windows?.control ?? createServer(controlHandler);
  try {
    http.listen(0, '127.0.0.1');
    await once(http, 'listening');
    if (windows) control.listen(0, '127.0.0.1');
    else {
      rmSync(socketPath, { force: true });
      control.listen(socketPath);
    }
    await once(control, 'listening');
    if (windows) await publishWindowsEndpoint(dirname(socketPath), socketPath, control.address().port, windows.key);
  } catch (error) {
    control.close();
    http.close();
    throw error;
  }
  const timer = setInterval(() => {
    for (const [token, { pid }] of clients) {
      try { process.kill(pid, 0); }
      catch (error) { if (error.code === 'ESRCH') void release(token).catch(() => {}); }
    }
  }, 1000);
  function shutdown() {
    if (closing) return;
    closing = true;
    clearTimeout(idle);
    clearInterval(timer);
    // Remove the rendezvous record before closing the listener; a successor can then publish its own.
    if (windows) {
      try { rmSync(socketPath, { force: true }); } catch { /* A later start can replace a stale record. */ }
    }
    control.close();
    http.close();
    control.closeAllConnections();
    http.closeAllConnections();
    void Promise.allSettled([...draining, ...[...clients.keys()].map(release)]).then(closeLocalInferencePool).catch(() => {});
  }
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
  scheduleIdle();
}
