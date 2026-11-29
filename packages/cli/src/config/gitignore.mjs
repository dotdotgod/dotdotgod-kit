import { matchPathPattern, resolveMemoryArea } from '../memory/config.mjs';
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
  const { root } = config.documentation;
  return [...['plan', 'archive'].map((area) => `${root}/${area}`).filter((dir) => !coversDirectory(dir, config)), CACHE_DIR];
}
