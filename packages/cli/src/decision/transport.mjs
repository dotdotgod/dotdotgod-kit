import { homedir } from 'node:os';
import { withProviderResponse } from '../provider-proxy.mjs';
import { OLLAMA_BASE_URL, OPENAI_BASE_URL, SYSTEM_ONE_BASE_URL } from './profile.mjs';

export { isClassifierProvider } from './profile.mjs';

export const DECISION_ERROR_CODES = Object.freeze([
  'config_invalid', 'provider_unsupported_on_host', 'host_auth_unavailable', 'missing_api_key', 'request_timeout',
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

async function postDecision(profile, url, payload, signal) {
  const { apiKeyEnv } = profile;
  const apiKey = apiKeyEnv ? process.env[apiKeyEnv] : profile.apiKey;
  if (apiKeyEnv && !apiKey) throw new DecisionError('missing_api_key');
  return withProviderResponse(url, {
    method: 'POST', redirect: 'error', signal,
    headers: { 'content-type': 'application/json', ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
    body: JSON.stringify({ model: profile.model, ...payload }),
  }, profile.proxy, readProviderResponse);
}

async function completeHttp(profile, messages, responseSchema, signal, maxTokens) {
  const ollama = profile.provider === 'ollama';
  const baseUrl = profile.baseUrl ?? (ollama ? OLLAMA_BASE_URL : OPENAI_BASE_URL);
  const body = ollama ? { stream: false, format: responseSchema, options: { temperature: 0, num_predict: maxTokens } }
    : { response_format: { type: 'json_object' }, temperature: 0, max_tokens: maxTokens };
  const json = await postDecision(profile, `${baseUrl}${ollama ? '/api/chat' : '/chat/completions'}`, { messages, ...body }, signal);
  return ollama ? json?.message?.content : json?.choices?.[0]?.message?.content;
}

async function callHost(callback, { signal, ...options }) {
  signal.throwIfAborted();
  let abort;
  const aborted = new Promise((_, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
  });
  try {
    return await Promise.race([aborted, Promise.resolve().then(() => callback({ ...options, signal }))]);
  } finally { signal.removeEventListener('abort', abort); }
}

function decisionDeadline(signal, budgetMs, timeoutMs) {
  return AbortSignal.any([
    AbortSignal.timeout(Math.min(budgetMs, 22_000)), AbortSignal.timeout(timeoutMs), ...(signal ? [signal] : []),
  ]);
}

export async function completeDecisionPrompt({ profile, messages, responseSchema, hostComplete, signal, budgetMs = 22_000, timeoutMs = profile.timeoutMs, maxTokens = 200 }) {
  const request = decisionDeadline(signal, budgetMs, timeoutMs);
  try {
    request.throwIfAborted();
    let raw;
    switch (profile.provider) {
      case 'host':
        if (!hostComplete) throw new DecisionError('provider_unsupported_on_host');
        raw = await callHost(hostComplete, { model: profile.model, messages, signal: request, temperature: 0, maxTokens });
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

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const unit = value => Number.isFinite(value) && value >= 0 && value <= 1;

export function parseClassifierAnswers(answers, questions, wire) {
  const invalid = () => new DecisionError('response_invalid');
  if (!record(answers)) throw invalid();
  return Object.fromEntries(Object.entries(questions).map(([id, question]) => {
    const answer = Object.hasOwn(answers, id) ? answers[id] : undefined;
    if (!record(answer)) throw invalid();
    if (question.type === 'bool') {
      const probability = wire ? answer.noul : answer.probability;
      if (answer.type !== (wire ? 'noul' : 'bool') || !unit(probability)) throw invalid();
      return [id, { type: 'bool', probability }];
    }
    const { choice, probabilities, confidence } = answer;
    if (question.type !== 'choice' || answer.type !== 'choice' || typeof choice !== 'string'
      || !Object.hasOwn(question.criteria, choice) || !record(probabilities) || !unit(confidence)) throw invalid();
    const offered = Object.keys(question.criteria).map(key => {
      const probability = Object.hasOwn(probabilities, key) ? probabilities[key] : undefined;
      if (!unit(probability)) throw invalid();
      return [key, probability];
    });
    const values = Object.fromEntries(offered);
    if (offered.some(([, probability]) => values[choice] + 1e-9 < probability)) throw invalid();
    return [id, { type: 'choice', choice, probabilities: values, confidence }];
  }));
}

function openAiDecisionsQuestions(questions) {
  return Object.entries(questions).map(([name, { type, criteria, instructions }]) => {
    if (type === 'choice') return {
      name, type, instructions,
      choices: Object.entries(criteria).map(([value, description]) => description ? { value, description } : { value }),
    };
    if (type !== 'bool') throw new DecisionError('config_invalid');
    const meanings = [criteria.true && `True means: ${criteria.true}`, criteria.false && `False means: ${criteria.false}`].filter(Boolean);
    return { name, type: 'predicate', instructions: meanings.length ? instructions + '\n\n' + meanings.join('\n') : instructions };
  });
}

function normalizeOpenAiDecisionsAnswers(answers, questions) {
  const invalid = () => new DecisionError('response_invalid');
  if (!Array.isArray(answers)) throw invalid();
  const normalized = new Map();
  for (const answer of answers) {
    if (!record(answer) || typeof answer.name !== 'string' || !Object.hasOwn(questions, answer.name)) continue;
    const { name, type, choice, probabilities, confidence, probability } = answer;
    if (normalized.has(name)) throw invalid();
    const question = questions[name];
    if (question.type === 'bool' && type === 'predicate') {
      normalized.set(name, { type: 'bool', probability });
    } else if (question.type === 'choice' && type === 'choice' && Array.isArray(probabilities)) {
      const byValue = new Map();
      for (const entry of probabilities) {
        if (!record(entry) || typeof entry.value !== 'string') throw invalid();
        if (!Object.hasOwn(question.criteria, entry.value)) continue;
        if (byValue.has(entry.value)) throw invalid();
        byValue.set(entry.value, entry.probability);
      }
      normalized.set(name, { type, choice, probabilities: Object.fromEntries(byValue), confidence });
    } else throw invalid();
  }
  return Object.fromEntries(normalized);
}

export async function classifyDecisionState({ profile, state, questions, hostClassify, signal, budgetMs = 22_000, timeoutMs = profile.timeoutMs }) {
  const request = decisionDeadline(signal, budgetMs, timeoutMs);
  const wire = profile.provider === 'system-one';
  try {
    request.throwIfAborted();
    let answers;
    if (wire) {
      const wireQuestions = Object.fromEntries(Object.entries(questions).map(([id, question]) =>
        [id, question.type === 'bool' ? { ...question, type: 'noul' } : question]));
      const baseUrl = profile.baseUrl ?? SYSTEM_ONE_BASE_URL;
      answers = (await postDecision(profile, `${baseUrl}/systemone`, { state, questions: wireQuestions }, request))?.answers;
    } else if (profile.provider === 'openai-decisions') {
      const baseUrl = profile.baseUrl ?? OPENAI_BASE_URL;
      const json = await postDecision(profile, `${baseUrl}/decisions`, {
        input: JSON.stringify(state), questions: openAiDecisionsQuestions(questions),
      }, request);
      answers = normalizeOpenAiDecisionsAnswers(json?.answers, questions);
    } else if (profile.provider === 'host-classifier') {
      if (!hostClassify) throw new DecisionError('provider_unsupported_on_host');
      answers = await callHost(hostClassify, { model: profile.model, state, questions, signal: request });
    } else throw new DecisionError('config_invalid');
    request.throwIfAborted();
    return parseClassifierAnswers(answers, questions, wire);
  } catch (error) {
    if (request.aborted) throw new DecisionError('request_timeout');
    if (error instanceof DecisionError && DECISION_ERROR_CODES.includes(error.message)) throw error;
    if (profile.provider === 'host-classifier' && ['provider_unsupported_on_host', 'host_auth_unavailable', 'config_invalid'].includes(error?.errorCode)) {
      throw new DecisionError(error.errorCode);
    }
    throw new DecisionError('request_failed');
  }
}
