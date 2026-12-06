import { matchPathPattern, resolveArchiveDirectory, resolveMemoryArea, resolvePlanDirectory } from '../memory/config.mjs';
import { CACHE_DIR } from '../primitives.mjs';

function coversDirectory(dir, config) {
  const area = resolveMemoryArea(dir, config);
  if (area?.scope !== 'shared' || !area.paths.includes(`${dir}/**`)) return false;

  // A blanket rule can only be relaxed for a whole tree, not for a partial opt-in.
  const overlaps = (pattern) => matchPathPattern(dir, pattern) || pattern.startsWith(`${dir}/`) || pattern.startsWith('**/');
  const earlier = config.areas.slice(0, config.areas.indexOf(area));
  return !area.excludePaths.some((pattern) => overlaps(pattern)
    && (pattern.includes('*') || resolveMemoryArea(pattern, { areas: earlier })?.scope !== 'shared'))
    && !earlier.some((other) => other.scope === 'local' && other.paths.some(overlaps));
}

export function requiredGitignoreEntries(config) {
  // The validator already reports malformed config; do not derive directory policy from it.
  if (config.errors?.length) return [CACHE_DIR];
  const directories = [...new Set([resolvePlanDirectory(config), resolveArchiveDirectory(config)])];
  const pattern = dir => (dir.includes('/') && !/^[#!]/.test(dir) ? dir : `/${dir}`).replace(/ +$/, spaces => '\\ '.repeat(spaces.length));
  return [...directories.filter(dir => !coversDirectory(dir, config)).map(pattern), CACHE_DIR];
}
