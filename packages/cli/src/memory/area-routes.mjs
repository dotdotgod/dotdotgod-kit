import { posix } from 'node:path';
import { isValidPathPattern, joinDocRoot, normalizeDocumentationRoot, normalizePathPattern } from './paths.mjs';

export const DEFAULT_DOCUMENTATION_ROOT = 'docs';

export function roleDirectory(config, kind, raw) {
  const areas = config.areas ?? [];
  const role = kind === 'plan' ? 'active-task-intent' : 'historical-memory-body';
  let selected = areas.filter(area => area.role === role);
  if (kind === 'archive' && selected.length === 0) selected = areas.filter(area => area.role === 'historical-memory-map');
  if (selected.length === 0) {
    const root = config.documentation?.rawRoot ?? config.documentation?.root ?? DEFAULT_DOCUMENTATION_ROOT;
    return directoryPath(joinDocRoot(root.replace(/\/+$/, ''), kind), raw);
  }

  const paths = new Set();
  for (const area of selected) {
    const declared = area.rawPaths ?? area.paths;
    if (!Array.isArray(declared) || !declared.length) return null;
    for (const value of declared) {
      if (!isValidPathPattern(value)) return null;
      let path = value.replaceAll('\\', '/').replace(/\/+$/, '');
      if (path.endsWith('/**')) path = path.slice(0, -3);
      // An exact Markdown map names a file; its containing directory is the archive.
      else if (area.role === 'historical-memory-map' && /\.md$/i.test(path)) path = posix.dirname(path);
      const directory = directoryPath(path, raw);
      if (!directory) return null;
      paths.add(directory);
    }
  }
  return paths.size === 1 ? [...paths][0] : null;
}

function directoryPath(path, raw) {
  const canonical = normalizePathPattern(path);
  return canonical && canonical !== '.' && normalizeDocumentationRoot(path) ? (raw ? path : canonical) : null;
}

function resolveRoleDirectory(config, kind, raw) {
  const directory = !config.errors?.length && roleDirectory(config, kind, raw);
  if (!directory) throw Object.assign(new Error(`No unambiguous ${kind} directory is available.`), { code: `${kind.toUpperCase()}_DIRECTORY_UNAVAILABLE` });
  return directory;
}

// Canonical routes are for policy matching; use raw routes for filesystem verification.
export function resolvePlanDirectory(config, { raw = false } = {}) {
  return resolveRoleDirectory(config, 'plan', raw);
}

export function resolveArchiveDirectory(config, { raw = false } = {}) {
  return resolveRoleDirectory(config, 'archive', raw);
}
