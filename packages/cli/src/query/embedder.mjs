import { AsyncLocalStorage } from 'node:async_hooks';
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { withProviderResponse } from '../provider-proxy.mjs';
import { DEFAULT_EMBEDDING_PROFILE, EMBEDDING_BASE_URLS, embeddingInputFormat, embeddingProfileIdentity, resolveEmbeddingProfile } from './embedding-config.mjs';
import { importTransformers, resolveTransformersModule } from './embedding-runtime.mjs';

const localPipelines = new Map();

function normalize(row) {
  if (!Array.isArray(row) || row.length === 0 || row.some((value) => !Number.isFinite(value))) throw new Error('Embedding provider returned an invalid vector.');
  const norm = Math.sqrt(row.reduce((sum, value) => sum + value * value, 0));
  if (!Number.isFinite(norm) || norm === 0) throw new Error('Embedding provider returned a zero-length vector.');
  return row.map((value) => value / norm);
}

async function localEmbedder(profile) {
  if (!localPipelines.has(profile.model)) {
    localPipelines.set(profile.model, importTransformers().then(async ({ env, pipeline }) => {
      env.allowLocalModels = true;
      return pipeline('feature-extraction', profile.model);
    }));
  }
  const model = await localPipelines.get(profile.model);
  return async (texts) => (await model(texts, { pooling: 'mean', normalize: true })).tolist().map(normalize);
}

const helperExited = () => new Error('Local embedding inference helper exited unexpectedly.');

function startLocalInference(profile, options, runtime, onFailure) {
  const entry = fileURLToPath(new URL('./local-inference.mjs', import.meta.url));
  const child = spawn(process.execPath, [entry, runtime, profile.model], { cwd: options.cwd, shell: false, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
  const stop = () => { if (!child.killed && child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); };
  let pending = Promise.withResolvers();
  let dead = false;
  let failure;
  const ready = pending.promise;
  const failed = (error = helperExited()) => {
    if (dead) return;
    dead = true;
    failure = error;
    pending?.reject(error);
    pending = null;
    onFailure?.(error);
  };
  child.on('message', (message) => {
    if (!pending) return;
    if (message?.type === 'error' && typeof message.message === 'string') failed(new Error(message.message));
    else if (message?.type === 'ready') pending.resolve();
    else if (message?.type === 'result' && Array.isArray(message.rows)) pending.resolve(message.rows);
    else failed(new Error('Local embedding inference helper returned an invalid response.'));
    pending = null;
  });
  child.on('error', () => failed());
  child.on('exit', () => failed());
  const closed = new Promise((resolve) => child.once('close', () => {
    failed();
    resolve();
  }));
  return {
    async open(signal) {
      await ready;
      signal?.throwIfAborted();
      if (dead) throw failure;
      return async (texts) => {
        signal?.throwIfAborted();
        if (dead) throw failure;
        pending = Promise.withResolvers();
        const { promise } = pending;
        child.send(texts, (error) => { if (error) failed(); });
        return (await promise).map(normalize);
      };
    },
    async close(error) { failed(error); stop(); await closed; },
  };
}

class LocalInferencePool {
  #workers = new Map();
  #closing = new Set();

  acquire(profile, options, runtime) {
    const { signal, localIdleMs = 180_000 } = options;
    // Relative model assets resolve in the helper working directory.
    const key = JSON.stringify([runtime, profile.model, resolve(options.cwd ?? process.cwd())]);
    let entry = this.#workers.get(key);
    if (!entry) {
      const worker = startLocalInference(profile, options, runtime, (error) => entry.stop(error));
      entry = {
        worker, waiting: new Set(), active: null, timer: undefined,
        stop: (error) => {
          if (this.#workers.get(key) !== entry) return;
          this.#workers.delete(key);
          clearTimeout(entry.timer);
          for (const waiter of entry.waiting) waiter.reject(error);
          entry.waiting.clear();
          const closing = worker.close(error);
          this.#closing.add(closing);
          void closing.then(() => this.#closing.delete(closing));
        },
      };
      this.#workers.set(key, entry);
    }
    clearTimeout(entry.timer);
    const waiter = Promise.withResolvers();
    const abort = () => {
      if (entry.active === waiter) entry.stop(signal.reason);
      else if (entry.waiting.delete(waiter)) waiter.reject(signal.reason);
    };
    if (entry.active) entry.waiting.add(waiter);
    else {
      entry.active = waiter;
      waiter.resolve();
    }
    signal?.addEventListener('abort', abort, { once: true });
    return {
      open: () => entry.active === waiter ? entry.worker.open(signal) : waiter.promise.then(() => entry.worker.open(signal)),
      close: () => {
        signal?.removeEventListener('abort', abort);
        if (this.#workers.get(key) !== entry || entry.active !== waiter) return;
        const next = entry.waiting.values().next().value;
        entry.active = next;
        if (next) {
          entry.waiting.delete(next);
          next.resolve();
        } else {
          entry.timer = setTimeout(() => entry.stop(helperExited()), localIdleMs).unref();
        }
      },
    };
  }

  async close() {
    for (const entry of this.#workers.values()) entry.stop(helperExited());
    await Promise.all(this.#closing);
  }
}

const localInferencePool = new LocalInferencePool();
export const closeLocalInferencePool = () => localInferencePool.close();

function localInferenceLease(profile, options) {
  const { signal } = options;
  signal?.throwIfAborted();
  const runtime = resolveTransformersModule(options);
  if (options.poolLocal) return localInferencePool.acquire(profile, options, runtime);
  const worker = startLocalInference(profile, options, runtime);
  const abort = () => { void worker.close(signal.reason); };
  signal?.addEventListener('abort', abort, { once: true });
  return {
    open: () => worker.open(signal),
    close: () => {
      signal?.removeEventListener('abort', abort);
      return worker.close();
    },
  };
}

// Lease one helper for all batches of each operation; MCP can retain it between calls.
export async function withEmbeddingOperation(options, run) {
  let local;
  try {
    return await run({ ...options, openLocal: (profile) => {
      local ??= localInferenceLease(profile, options);
      return local.open();
    } });
  } finally { await local?.close(); }
}

const embeddingEnv = new AsyncLocalStorage();
export const withEmbeddingEnv = (env, run) => embeddingEnv.run(env, run);

function credential(profile) {
  if (profile.apiKey) return profile.apiKey;
  if (!profile.apiKeyEnv) return null;
  const env = embeddingEnv.getStore() ?? process.env;
  const value = Object.hasOwn(env, profile.apiKeyEnv) && env[profile.apiKeyEnv];
  if (!value) throw new Error(`Embedding credential environment variable is not set: ${profile.apiKeyEnv}`);
  return value;
}

async function postJson(url, body, profile, { signal, beforeRequest } = {}) {
  signal?.throwIfAborted();
  beforeRequest?.();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000).unref();
  const requestSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
  try {
    const key = credential(profile);
    return await withProviderResponse(url, {
      method: 'POST', headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) },
      body: JSON.stringify(body), signal: requestSignal, ...(beforeRequest && { redirect: 'error' }),
    }, profile.proxy, readEmbeddingResponse);
  } catch (error) {
    signal?.throwIfAborted();
    if (controller.signal.aborted) throw new Error('Remote embedding request timed out.');
    throw error;
  } finally { clearTimeout(timer); }
}

async function readEmbeddingResponse(response) {
  if (!response.ok) {
    const category = response.status === 401 || response.status === 403 ? 'authentication' : response.status === 429 ? 'rate limit' : `HTTP ${response.status}`;
    const error = new Error(`Remote embedding ${category} failure.`);
    error.status = response.status;
    if (response.status === 400 || response.status === 413) {
      const body = (await response.text()).slice(0, 8192);
      error.tokenLimit = /(?:exceed\w*[\s\S]{0,120}tokens?|tokens?[\s\S]{0,120}(?:exceed|limit|too (?:long|many))|maximum context length)/i.test(body);
    }
    throw error;
  }
  try { return await response.json(); } catch { throw new Error('Remote embedding returned malformed JSON.'); }
}

function remoteEmbedder(profile, options) {
  if (profile.provider === 'ollama') return async (texts) => {
    const data = await postJson(`${profile.baseUrl ?? EMBEDDING_BASE_URLS.ollama}/api/embed`, { model: profile.model, input: texts }, profile, options);
    if (!Array.isArray(data.embeddings)) throw new Error('Ollama embedding response is missing embeddings.');
    return data.embeddings.map(normalize);
  };
  return async (texts) => {
    const data = await postJson(`${profile.baseUrl ?? EMBEDDING_BASE_URLS['openai-compatible']}/embeddings`, { model: profile.model, input: texts }, profile, options);
    if (!Array.isArray(data.data)) throw new Error('OpenAI-compatible embedding response is missing data.');
    const ordered = [...data.data].sort((a, b) => a.index - b.index).map((item) => item.embedding);
    return ordered.map(normalize);
  };
}

function withInputFormat(embed, profile) {
  const format = embeddingInputFormat(profile);
  return (texts, role) => {
    if (role !== undefined && role !== 'query' && role !== 'document') throw new Error('Embedding role must be query or document.');
    return embed(role === undefined ? texts : texts.map((text) => format[`${role}Prefix`] + text));
  };
}

export async function createEmbedder(profile, options = {}) {
  const embed = profile.provider === 'local' ? await (options.openLocal ?? localEmbedder)(profile) : remoteEmbedder(profile, options);
  async function embedBatch(texts) {
    if (texts.length === 0) return [];
    let rows;
    try { rows = await embed(texts); }
    catch (error) {
      if (!error.tokenLimit || texts.length === 1) throw error;
      const middle = Math.ceil(texts.length / 2);
      rows = [...await embedBatch(texts.slice(0, middle)), ...await embedBatch(texts.slice(middle))];
    }
    if (!Array.isArray(rows) || rows.length !== texts.length) throw new Error('Embedding provider returned an unexpected vector count.');
    const dimensions = rows[0]?.length;
    if (!dimensions || rows.some((row) => row.length !== dimensions)) throw new Error('Embedding provider returned inconsistent vector dimensions.');
    return rows;
  }
  return withInputFormat(embedBatch, profile);
}

export async function resolveEmbedder(root, options = {}) {
  const resolved = options.profile || options.embed ? { profile: options.profile ?? DEFAULT_EMBEDDING_PROFILE, source: options.source ?? 'injected', path: null } : resolveEmbeddingProfile(root, options);
  if (!resolved.profile) throw new Error('Embedding is not configured. Set embedding in project or global configuration to use vector search.');
  return { ...resolved, identity: embeddingProfileIdentity(resolved.profile), embed: options.embed ? withInputFormat(options.embed, resolved.profile) : await createEmbedder(resolved.profile, options) };
}
