import { validateProviderProxy } from '../provider-proxy.mjs';

export const DEFAULT_PROFILE = Object.freeze({ mode: 'manual', delivery: 'advice', fallback: 'advisory', timeoutMs: 2000 });
const FALLBACK_MODES = ['manual', 'advisory'];
const MODES = [...FALLBACK_MODES, 'model'];
const CLASSIFIER_PROVIDERS = ['system-one', 'openai-decisions', 'host-classifier'];
const PROVIDERS = ['ollama', 'openai-compatible', 'host', ...CLASSIFIER_PROVIDERS];
export const isClassifierProvider = provider => CLASSIFIER_PROVIDERS.includes(provider);
const CONNECTION_FIELDS = ['baseUrl', 'apiKey', 'apiKeyEnv'];
const FIELDS = new Set([...Object.keys(DEFAULT_PROFILE), 'provider', 'model', 'proxy', ...CONNECTION_FIELDS]);
export const OPENAI_BASE_URL = 'https://api.openai.com/v1';
export const SYSTEM_ONE_BASE_URL = 'https://openrouter.ai/api/v1';
export const OLLAMA_BASE_URL = 'http://127.0.0.1:11434';

function loopback(hostname) {
  return hostname === 'localhost' || hostname === 'localhost.' || hostname === '[::1]'
    || /^127\.\d+\.\d+\.\d+$/.test(hostname) || /^\[::ffff:7f[0-9a-f]{2}:[0-9a-f]+\]$/.test(hostname);
}

function decisionBaseUrl(baseUrl, hasCredential) {
  const input = baseUrl.trim().replace(/[\t\r\n]/g, '');
  const authority = /^https?:\/\/([^/\\?#]+)/i.exec(input)?.[1];
  const url = URL.parse(input);
  if (!authority || !url || !['http:', 'https:'].includes(url.protocol)) throw new Error('decision.baseUrl must be an absolute HTTP(S) URL.');
  if (authority.includes('@') || url.username || url.password || /[?#]/.test(url.href)) {
    throw new Error('decision.baseUrl must not contain userinfo, a query, or a fragment.');
  }
  const host = url.hostname;
  if (/^(?:169\.254\.|0\.)\d/.test(host) || /^\[(?:(?:fe[89ab][\da-f]):|::ffff:(?:a9fe|[\da-f]{1,2}):|::\])/.test(host)) {
    throw new Error('decision.baseUrl must not target a link-local or unspecified address.');
  }
  if (hasCredential && url.protocol === 'http:' && !loopback(host)) throw new Error('decision.baseUrl must use HTTPS with credentials on non-loopback hosts.');
  return url.href.replace(/\/+$/, '');
}

export function validateDecisionProfile(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('decision must be an object.');
  if (Object.keys(data).some((key) => !FIELDS.has(key))) throw new Error('decision contains an unsupported field.');
  const profile = { ...DEFAULT_PROFILE, ...data };
  if (!MODES.includes(profile.mode)) throw new Error(`decision.mode must be one of: ${MODES.join(', ')}.`);
  if (!['advice', 'prefetch'].includes(profile.delivery)) throw new Error('decision.delivery must be advice or prefetch.');
  if (!FALLBACK_MODES.includes(profile.fallback)) throw new Error(`decision.fallback must be one of: ${FALLBACK_MODES.join(', ')}.`);
  if (!Number.isInteger(profile.timeoutMs) || profile.timeoutMs < 200 || profile.timeoutMs > 15000) throw new Error('decision.timeoutMs must be an integer from 200 to 15000.');
  if ((profile.mode === 'model' || profile.provider !== undefined) && !PROVIDERS.includes(profile.provider)) throw new Error(`decision.provider must be one of: ${PROVIDERS.join(', ')}.`);
  const needsModel = isClassifierProvider(profile.provider)
    || (profile.mode === 'model' && profile.provider !== 'host');
  if (needsModel || profile.model !== undefined) {
    if (typeof profile.model !== 'string' || !profile.model.trim()) throw new Error('decision.model must be a non-empty string.');
    profile.model = profile.model.trim();
  }
  if ((profile.provider === 'host' || profile.provider === 'host-classifier')
    && (profile.proxy !== undefined || CONNECTION_FIELDS.some((key) => profile[key] !== undefined))) {
    throw new Error(`decision provider ${profile.provider} does not accept baseUrl, apiKey, apiKeyEnv, or proxy.`);
  }
  for (const key of CONNECTION_FIELDS) {
    if (profile[key] !== undefined && (typeof profile[key] !== 'string' || !profile[key].trim())) throw new Error(`decision.${key} must be a non-empty string.`);
  }
  if (profile.apiKey !== undefined && profile.apiKeyEnv !== undefined) throw new Error('decision.apiKey and decision.apiKeyEnv are mutually exclusive.');
  if (profile.apiKeyEnv !== undefined && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(profile.apiKeyEnv)) throw new Error('decision.apiKeyEnv must be an environment variable name.');
  if (profile.baseUrl !== undefined) profile.baseUrl = decisionBaseUrl(profile.baseUrl, Boolean(profile.apiKey || profile.apiKeyEnv));
  if (profile.proxy !== undefined) {
    if (!profile.provider) throw new Error('decision.proxy requires a direct provider.');
    const defaultBaseUrl = profile.provider === 'ollama' ? OLLAMA_BASE_URL
      : profile.provider === 'system-one' ? SYSTEM_ONE_BASE_URL : OPENAI_BASE_URL;
    profile.proxy = validateProviderProxy(profile.proxy, profile.baseUrl ?? defaultBaseUrl, 'decision.proxy');
  }
  return profile;
}

export function sanitizeDecisionProfile(profile, source) {
  if (!profile) return null;
  const { apiKey, ...safe } = profile;
  if (apiKey !== undefined) safe.apiKey = '[redacted]';
  const endpoint = profile.baseUrl ?? (profile.provider === 'system-one' ? SYSTEM_ONE_BASE_URL
    : ['openai-compatible', 'openai-decisions'].includes(profile.provider) ? OPENAI_BASE_URL : null);
  // Validation canonicalizes the endpoint; use its authority without parsing it again.
  const host = endpoint?.split('/')[2].replace(/:\d+$/, '');
  if (source === 'project' && host && !loopback(host)) {
    const credential = profile.apiKeyEnv ? ` and the credential from apiKeyEnv (${profile.apiKeyEnv})` : apiKey ? ' and a configured API key' : '';
    safe.warning = `Project decision config can send prompt/repo metadata${credential} to remote ${endpoint}; verify repository trust.`;
  }
  return safe;
}
