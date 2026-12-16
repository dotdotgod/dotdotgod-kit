import { homedir } from 'node:os';
import { join } from 'node:path';
import { readConfigJson } from '../memory/config-json.mjs';
import { readProjectConfig } from '../memory/config.mjs';
import { DEFAULT_PROFILE, validateDecisionProfile } from './profile.mjs';

export { readConfigJson } from '../memory/config-json.mjs';
export { sanitizeDecisionProfile, SYSTEM_ONE_BASE_URL, validateDecisionProfile } from './profile.mjs';

export function resolveDecisionProfile(root = '.', { home = homedir(), project = readProjectConfig(root) } = {}) {
  if (project.errors.length) return { source: 'invalid', path: project.path, profile: null };
  if (project.profiles.decision) return { source: 'project', path: project.path, profile: project.profiles.decision };
  const path = join(home, '.dotdotgod', 'config.json');
  try {
    const global = readConfigJson(path);
    if (global !== undefined) {
      if (!global || typeof global !== 'object' || Array.isArray(global)) throw new Error('Global config must be a JSON object.');
      if (Object.hasOwn(global, 'decision')) return { source: 'global', path, profile: validateDecisionProfile(global.decision) };
    }
  } catch (error) { return { source: 'invalid', path, profile: null, error: error.message }; }
  return { source: 'default', path: null, profile: { ...DEFAULT_PROFILE } };
}
