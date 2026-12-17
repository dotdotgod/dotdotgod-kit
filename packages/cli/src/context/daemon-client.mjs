import { spawn } from 'node:child_process';
import { lstatSync, mkdirSync, readFileSync } from 'node:fs';
import { request } from 'node:http';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { unavailable, verifyWindowsAcl, windowsDirectory, windowsEndpoint, windowsSocket } from './daemon-windows.mjs';

const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url)));
const windows = process.platform === 'win32';
// Resolve lazily so a missing or unsupported profile allows stdio fallback.
const runtimeDirectory = () => windows ? windowsDirectory() : join(homedir(), '.dotdotgod-daemon');
const endpointPath = dir => join(dir, version + (windows ? '.json' : '.sock'));
const absent = error => ['ENOENT', 'ECONNREFUSED'].includes(error.code);
const missing = () => Object.assign(new Error('Shared MCP socket absent'), { code: 'ENOENT' });

function checkPath(path, type, mask) {
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (!info) return false;
  if (!info[type]() || info.uid !== process.getuid() || (info.mode & mask)) {
    throw new Error('Invalid shared MCP runtime ownership or permissions');
  }
  return true;
}

async function control(action, body) {
  const dir = runtimeDirectory();
  const socketPath = endpointPath(dir);
  const endpoint = windows ? await windowsEndpoint(dir, socketPath) : undefined;
  if (!windows && (!checkPath(dir, 'isDirectory', 0o077) || !checkPath(socketPath, 'isSocket', 0o077))) throw missing();
  const signal = AbortSignal.timeout(5000);
  // Submit HTTP on the authenticated connection, never a new or pooled socket.
  const socket = windows ? await windowsSocket(endpoint, signal) : undefined;
  const transport = socket
    ? { createConnection: () => socket, headers: { Host: 'localhost', Connection: 'close' } }
    : { socketPath, agent: false };
  return new Promise((resolve, reject) => {
    const transportError = error => {
      if (windows) reject(unavailable());
      else if (['ECONNRESET', 'EPIPE'].includes(error.code)) {
        // A peer accepting connections isn't stale, even if it hangs or drops a request.
        try { reject(checkPath(socketPath, 'isSocket', 0o077) ? unavailable() : missing()); }
        catch (pathError) { reject(pathError); }
      } else reject(error.code === 'ABORT_ERR' && signal.aborted ? unavailable() : error);
    };
    const req = request({ ...transport, path: '/' + action, method: 'POST', signal }, res => {
      res.on('error', transportError);
      if (res.statusCode !== 200) {
        reject(res.statusCode === 503 ? unavailable() : new Error(`Shared MCP refused ${action}: ${res.statusCode}`));
        res.destroy();
        return;
      }
      let data = '';
      res.setEncoding('utf8');
      res.on('data', chunk => {
        data += chunk;
        if (data.length > 4096) req.destroy(new Error('Invalid shared MCP response'));
      });
      res.on('end', () => {
        try {
          resolve(JSON.parse(data));
        } catch (error) { reject(error); }
      });
    });
    req.on('error', transportError);
    const data = Buffer.from(body === undefined ? '' : JSON.stringify(body));
    req.setHeader('Content-Length', data.length);
    // Large single writes can fail with EPIPE on macOS Unix sockets.
    const chunkSize = 32 * 1024;
    let offset = 0;
    function send() {
      while (data.length - offset > chunkSize) {
        const chunk = data.subarray(offset, offset + chunkSize);
        offset += chunkSize;
        if (!req.write(chunk)) return req.once('drain', send);
      }
      req.end(data.subarray(offset));
    }
    send();
  });
}

async function status() {
  try {
    const result = await control('status');
    if (result?.running !== true || !['pid', 'clients', 'projects', 'rss'].every(key => Number.isSafeInteger(result[key]) && result[key] >= 0)
      || result.pid === 0 || result.rss === 0) throw new Error('Invalid shared MCP status');
    const { running, pid, clients, projects, rss } = result;
    return { running, pid, clients, projects, rss };
  } catch (error) {
    if (absent(error)) return { running: false };
    throw error;
  }
}

function supported() {
  return windows || (['darwin', 'linux'].includes(process.platform) && Buffer.byteLength(endpointPath(runtimeDirectory())) <= 103);
}

export async function daemonStatus() {
  try { if (supported()) return await status(); }
  catch { /* Passive inspection cannot affect the index status. */ }
  return { running: false };
}

let starting;
async function start() {
  const { HOME, PATH, TMPDIR, LANG, USERPROFILE, SystemRoot, TEMP, TMP, LOCALAPPDATA } = process.env;
  const env = windows ? { PATH, USERPROFILE, SystemRoot, TEMP, TMP, LOCALAPPDATA } : { HOME, PATH, TMPDIR, LANG };
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), 'serve'], {
    detached: true, windowsHide: true, cwd: runtimeDirectory(), stdio: 'ignore', env,
  });
  child.unref();
  let failed = false;
  child.on('error', () => { failed = true; });
  for (let i = 0; i < 80 && !failed; i++) {
    await wait(75);
    if ((await status()).running) return;
  }
  throw unavailable();
}

export async function daemonConnection(root) {
  if (typeof root !== 'string' || !isAbsolute(root)) throw new Error('Shared MCP root must be absolute');
  if (!supported()) throw unavailable();
  const dir = runtimeDirectory();
  if (windows) await verifyWindowsAcl(dir, { create: true });
  else if (!checkPath(dir, 'isDirectory', 0o077)) mkdirSync(dir, { recursive: true, mode: 0o700 });
  // Idle shutdown can win between readiness and attachment; no tool has been dispatched.
  for (let attempt = 0; attempt < 2; attempt++) {
    if (!(await status()).running) await (starting ??= start().finally(() => { starting = undefined; }));
    try {
      const result = await control('connect', { root, env: process.env, pid: process.pid });
      if (!Number.isInteger(result?.port) || result.port < 1 || result.port > 65535
        || typeof result.token !== 'string' || !/^[a-f0-9]{64}$/.test(result.token)) throw new Error('Invalid shared MCP attachment');
      const { port, token } = result;
      return {
        url: `http://127.0.0.1:${port}/mcp`, headers: { Authorization: `Bearer ${token}` },
        release: async () => {
          const result = await control('release', { token });
          if (result?.ok !== true) throw new Error('Invalid shared MCP release response');
          return result;
        },
        alive: async () => {
          try {
            const result = await control('alive', { token });
            if (typeof result?.alive !== 'boolean') throw new Error('Invalid shared MCP liveness response');
            return result.alive;
          } catch (error) {
            if (absent(error) || error.code === 'DDG_UNAVAILABLE') return false;
            throw error;
          }
        },
      };
    } catch (error) {
      if (!absent(error)) throw error;
    }
  }
  throw unavailable();
}

if (process.argv[1] === fileURLToPath(import.meta.url) && process.argv[2] === 'serve') {
  const dir = runtimeDirectory();
  const endpoint = endpointPath(dir);
  if (windows) await verifyWindowsAcl(dir);
  else {
    if (!checkPath(dir, 'isDirectory', 0o077)) throw new Error('Missing shared MCP runtime directory');
    process.umask(0o077);
  }
  const { DatabaseSync } = await import('node:sqlite');
  const lockPath = endpoint + '.lock';
  if (windows) {
    const lock = lstatSync(lockPath, { throwIfNoEntry: false });
    if (lock && (!lock.isFile() || lock.nlink !== 1 || !(await verifyWindowsAcl(dir, { file: lockPath })))) throw unavailable();
  } else checkPath(lockPath, 'isFile', 0o077);
  const lock = new DatabaseSync(lockPath);
  try {
    // Serialize status, stale socket removal and listen across launcher processes.
    lock.exec('PRAGMA busy_timeout=5000; BEGIN EXCLUSIVE');
    if (!(await status()).running) {
      const { serve } = await import('./daemon.mjs');
      await serve(endpoint);
    }
  } finally { lock.close(); }
}
