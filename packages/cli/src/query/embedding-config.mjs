import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { validateProviderProxy } from '../provider-proxy.mjs';

export const DEFAULT_EMBEDDING_PROFILE = Object.freeze({ provider: 'local', model: 'Xenova/multilingual-e5-small' });
export const EMBEDDING_PROVIDERS = Object.freeze(['local', 'openai-compatible', 'ollama']);
export const EMBEDDING_BASE_URLS = Object.freeze({ ollama: 'http://localhost:11434', 'openai-compatible': 'https://api.openai.com/v1' });
const DEFAULT_INPUT_FORMAT = Object.freeze({ queryPrefix: 'query: ', documentPrefix: 'passage: ' });

export function embeddingInputFormat(profile, label = 'embedding') {
  if (profile.inputFormat === undefined) return { ...DEFAULT_INPUT_FORMAT };
  const format = profile.inputFormat;
  if (!format || typeof format !== 'object' || Array.isArray(format)
    || Object.keys(format).some((key) => !Object.hasOwn(DEFAULT_INPUT_FORMAT, key))
    || Object.keys(DEFAULT_INPUT_FORMAT).some((key) => typeof format[key] !== 'string')) {
    throw new Error(`${label}.inputFormat must contain exactly queryPrefix and documentPrefix strings.`);
  }
  return { queryPrefix: format.queryPrefix, documentPrefix: format.documentPrefix };
}

function readJson(path, label) {
  if (!existsSync(path)) return null;
  try { return JSON.parse(readFileSync(path, 'utf8')); }
  catch (error) { throw new Error(`Invalid ${label} JSON: ${error instanceof Error ? error.message : String(error)}`); }
}

export function validateEmbeddingProfile(profile, label = 'embedding') {
  if (!profile || typeof profile !== 'object' || Array.isArray(profile)) throw new Error(`${label} must be an object.`);
  const connectionFields = ['baseUrl', 'apiKey', 'apiKeyEnv', 'proxy'];
  const allowed = new Set(['provider', 'model', 'inputFormat', ...connectionFields]);
  const unknown = Object.keys(profile).find((key) => !allowed.has(key));
  if (unknown) throw new Error(`${label}.${unknown} is not supported.`);
  if (!EMBEDDING_PROVIDERS.includes(profile.provider)) throw new Error(`${label}.provider must be local, openai-compatible, or ollama.`);
  if (typeof profile.model !== 'string' || !profile.model.trim()) throw new Error(`${label}.model must be a non-empty string.`);
  for (const key of ['baseUrl', 'apiKey', 'apiKeyEnv']) if (profile[key] !== undefined && (typeof profile[key] !== 'string' || !profile[key].trim())) throw new Error(`${label}.${key} must be a non-empty string.`);
  if (profile.apiKey !== undefined && profile.apiKeyEnv !== undefined) throw new Error(`${label}.apiKey and ${label}.apiKeyEnv are mutually exclusive.`);
  if (profile.provider === 'local' && connectionFields.some((key) => profile[key] !== undefined)) throw new Error(`${label} local provider does not accept remote connection fields.`);
  if (profile.baseUrl !== undefined) {
    let url;
    try { url = new URL(profile.baseUrl); } catch { throw new Error(`${label}.baseUrl must be an absolute HTTP(S) URL.`); }
    if (!['http:', 'https:'].includes(url.protocol)) throw new Error(`${label}.baseUrl must use HTTP or HTTPS.`);
    if (url.username || url.password) throw new Error(`${label}.baseUrl must not contain credentials.`);
  }
  embeddingInputFormat(profile, label);
  const proxy = profile.proxy === undefined ? undefined : validateProviderProxy(
    profile.proxy, profile.baseUrl ?? EMBEDDING_BASE_URLS[profile.provider], `${label}.proxy`,
  );
  return { ...profile, model: profile.model.trim(), ...(profile.baseUrl ? { baseUrl: profile.baseUrl.replace(/\/$/, '') } : {}), ...(proxy && { proxy }) };
}

export function sanitizeEmbeddingProfile(profile) {
  if (!profile) return null;
  const { apiKey, ...safe } = profile;
  return { ...safe, ...(apiKey ? { apiKey: '[redacted]' } : {}) };
}

export function embeddingProfileIdentity(profile) {
  return {
    provider: profile.provider, model: profile.model,
    ...(profile.baseUrl !== undefined ? { baseUrl: profile.baseUrl } : {}),
    inputFormatVersion: 1, inputFormat: embeddingInputFormat(profile),
  };
}

export function resolveEmbeddingProfile(root = '.', options = {}) {
  const home = options.home ?? homedir();
  const globalPath = join(home, '.dotdotgod', 'config.json');
  const projectPath = join(root, 'dotdotgod.config.json');
  const projectConfig = readJson(projectPath, 'project config');
  if (projectConfig && Object.hasOwn(projectConfig, 'embedding')) return { profile: validateEmbeddingProfile(projectConfig.embedding, 'project embedding'), source: 'project', path: projectPath };
  const globalConfig = readJson(globalPath, 'global config');
  if (globalConfig && Object.hasOwn(globalConfig, 'embedding')) return { profile: validateEmbeddingProfile(globalConfig.embedding, 'global embedding'), source: 'global', path: globalPath };
  return { profile: null, source: 'not-configured', path: null };
}
