import { homedir } from 'node:os';

export const DECISION_ERROR_CODES = Object.freeze([
  'config_invalid', 'provider_unsupported_on_host', 'host_auth_unavailable', 'request_timeout',
  'request_failed', 'response_invalid', 'prefetch_failed', 'state_error',
]);
export function formatDecisionError(errorCode) {
  return `dotdotgod decision: ${DECISION_ERROR_CODES.includes(errorCode) ? errorCode : 'state_error'}`;
}

const MAX_RESPONSE_BYTES = 64 * 1024;

export function buildDecisionPromptExcerpt(rawPrompt, { home = homedir(), maxRawChars = 4096, maxChars = 2000 } = {}) {
  const prefix = rawPrompt.slice(0, maxRawChars);
  return (home ? prefix.replaceAll(home, '~') : prefix)
    .replace(/-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]{0,40}PRIVATE KEY-----|$)/g, '[redacted]')
    .replace(/(\bBearer[ \t]+)[^\s"'`,;]+/gi, '$1[redacted]')
    .replace(/((?:api[-_]?key|token|password|passwd|secret)["']?[ \t]*[:=][ \t]*)(?:"(?:\\[^\r\n]|[^"\\\r\n])*\\?"?|'(?:\\[^\r\n]|[^'\\\r\n])*\\?'?|[^\s"'`,;]+)/gi, '$1[redacted]')
    .replace(/(?<![\w-])(?:sk[-_][\w-]+|gh[pousr]_[\w-]+|github_pat_[\w-]+|xox[baprs]-[\w-]+|(?:AKIA|ASIA)[A-Z0-9]{16}|eyJ[\w-]+\.[\w-]+\.[\w-]+)(?![\w-])/g, '[redacted]')
    .slice(0, maxChars);
}

export class DecisionError extends Error {}

export function parseJsonFence(rawText) {
  const invalid = () => new DecisionError('response_invalid');
  if (typeof rawText !== 'string') throw invalid();
  const trimmed = rawText.trim();
  const fence = /^(`{3,})(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n\1$/i.exec(trimmed);
  try { return JSON.parse(fence ? fence[2] : trimmed); } catch { throw invalid(); }
}


async function readProviderResponse(response) {
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    throw new DecisionError('request_failed');
  }
  const reader = response.body?.getReader();
  if (!reader) throw new DecisionError('response_invalid');
  const chunks = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_RESPONSE_BYTES) {
        void reader.cancel().catch(() => {});
        throw new DecisionError('response_invalid');
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))); }
  catch { throw new DecisionError('response_invalid'); }
}

async function completeHttp(profile, messages, responseSchema, signal, maxTokens) {
  const { model, provider, apiKeyEnv } = profile;
  const apiKey = apiKeyEnv ? process.env[apiKeyEnv] : profile.apiKey;
  if (apiKeyEnv && !apiKey) throw new DecisionError('request_failed');
  const ollama = provider === 'ollama';
  const baseUrl = profile.baseUrl ?? (ollama ? 'http://127.0.0.1:11434' : 'https://api.openai.com/v1');
  const body = ollama ? { stream: false, format: responseSchema, options: { temperature: 0, num_predict: maxTokens } }
    : { response_format: { type: 'json_object' }, temperature: 0, max_tokens: maxTokens };
  const response = await fetch(`${baseUrl}${ollama ? '/api/chat' : '/chat/completions'}`, {
    method: 'POST', redirect: 'error', signal,
    headers: { 'content-type': 'application/json', ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
    body: JSON.stringify({ model, messages, ...body }),
  });
  const json = await readProviderResponse(response);
  return ollama ? json?.message?.content : json?.choices?.[0]?.message?.content;
}

async function completeHost(hostComplete, { signal, ...options }) {
  signal.throwIfAborted();
  let abort;
  const aborted = new Promise((_, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
  });
  try {
    return await Promise.race([aborted, Promise.resolve().then(() => hostComplete({ ...options, signal }))]);
  } finally { signal.removeEventListener('abort', abort); }
}

export async function completeDecisionPrompt({ profile, messages, responseSchema, hostComplete, signal, budgetMs = 22_000, timeoutMs = profile.timeoutMs, maxTokens = 200 }) {
  const request = AbortSignal.any([
    AbortSignal.timeout(Math.min(budgetMs, 22_000)), AbortSignal.timeout(timeoutMs), ...(signal ? [signal] : []),
  ]);
  try {
    request.throwIfAborted();
    let raw;
    switch (profile.provider) {
      case 'host':
        if (!hostComplete) throw new DecisionError('provider_unsupported_on_host');
        raw = await completeHost(hostComplete, { model: profile.model, messages, signal: request, temperature: 0, maxTokens });
        break;
      case 'ollama':
      case 'openai-compatible':
        raw = await completeHttp(profile, messages, responseSchema, request, maxTokens);
        break;
      default: throw new DecisionError('config_invalid');
    }
    request.throwIfAborted();
    if (typeof raw !== 'string' || Buffer.byteLength(raw) > MAX_RESPONSE_BYTES) throw new DecisionError('response_invalid');
    return raw;
  } catch (error) {
    if (request.aborted) throw new DecisionError('request_timeout');
    if (error instanceof DecisionError) throw error;
    if (profile.provider === 'host' && (error?.errorCode === 'host_auth_unavailable' || error?.errorCode === 'response_invalid')) throw new DecisionError(error.errorCode);
    throw new DecisionError('request_failed');
  }
}
