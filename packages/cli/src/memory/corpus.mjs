import { readdirSync } from 'node:fs';
import { posix } from 'node:path';
import { DEFAULT_DOCUMENTATION_ROOT, requiresTraceability, resolveArchiveDirectory, resolveMemoryArea, resolvePlanDirectory } from './config.mjs';
import { isCanonicalFileId, isExcludedPath, joinDocRoot, matchPathPattern, resolveContainedPath } from './paths.mjs';

const baselineAreas = new Set(['rules', 'agent-entrypoint', 'project-overview']);
const isMarkdown = path => /\.md$/i.test(path);
const under = (path, dir) => dir === '.' || path === dir || path.startsWith(`${dir}/`);
const matches = (path, patterns) => patterns.some(pattern => matchPathPattern(path, pattern));
const docRoot = config => config.documentation?.root ?? DEFAULT_DOCUMENTATION_ROOT;
const mayMatchBelow = (pattern, dir) => pattern.startsWith('**/') || under(pattern, dir)
  || (pattern.endsWith('/**') && under(dir, pattern.slice(0, -3)));

function areaSpecs(config) {
  return (config.areas ?? []).filter(area => !baselineAreas.has(area.id)).flatMap(area =>
    area.paths.flatMap((pattern, index) => {
      const directory = pattern.endsWith('/**');
      if (!directory && (pattern.startsWith('**/') || !isMarkdown(pattern))) return [];
      const raw = (area.rawPaths ?? area.paths)[index].replaceAll('\\', '/').replace(/\/+$/, '');
      return [{ path: directory ? pattern.slice(0, -3) : pattern, rawPath: directory ? raw.slice(0, -3) : raw, directory, area }];
    }));
}

// Concrete external selection policy for cache fingerprints (including raw spellings and area exclusions).
export function externalDocAreaSpecs(config) {
  return areaSpecs(config).filter(spec => !under(spec.path, docRoot(config)));
}

function primarySpec(config) {
  const path = docRoot(config);
  return { path, rawPath: config.documentation?.rawRoot ?? path, directory: true };
}

export function resolveDocumentationDirectory(root, rawPath) {
  let target;
  try { target = resolveContainedPath(root, rawPath, { allowRoot: true, noSymlinks: true }); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  if (!target.stat.isDirectory()) throw Object.assign(new Error('Configured documentation root must be a directory without symlinks.'), { code: 'ENOTDIR' });
  return target;
}

function accessible(path, roots) {
  if (path === '.') return true;
  if (!isCanonicalFileId(path) || isExcludedPath(path)) return false;
  const parts = path.split('/');
  const lastHidden = parts.findLastIndex(part => part.startsWith('.'));
  if (lastHidden < 0) return true;
  const hidden = parts.slice(0, lastHidden + 1).join('/');
  return roots.some(spec => under(spec.path, hidden) && selects(spec, path));
}

function metadata(path, config, specs, routes) {
  const area = resolveMemoryArea(path, config);
  const strict = docRoot(config) === '.' ? specs.some(spec => spec.directory && selects(spec, path)) : under(path, docRoot(config));
  return { area, tier: strict ? 2 : 1, scope: area?.scope === 'local' || routes.some(route => under(path, route)) ? 'local' : 'shared' };
}

function localRoutes(config, root) {
  return [resolvePlanDirectory, resolveArchiveDirectory].flatMap(resolveDirectory => {
    let route;
    try { route = resolveDirectory(config); }
    catch (error) {
      if (!error.code?.endsWith('_DIRECTORY_UNAVAILABLE')) throw error;
      return [];
    }
    if (!root) return [route];
    const target = eligibleTarget(root, resolveDirectory(config, { raw: true }), { mustExist: false });
    return target && target.canonicalId !== route ? [route, target.canonicalId] : [route];
  });
}

// Also used for code/reference filtering: shared memory is not Markdown-only.
export function isSharedMemoryPath(path, config) {
  const specs = areaSpecs(config);
  return !config.errors?.length && path !== '.' && accessible(path, [primarySpec(config), ...specs])
    && metadata(path, config, specs, localRoutes(config)).scope === 'shared';
}

// Lexical candidate filter only. Check the actual origin/target before using a file or a cached alias.
export function isManagedDocPath(path, config) {
  const primary = primarySpec(config);
  const specs = areaSpecs(config);
  return isMarkdown(path) && accessible(path, [primary, ...specs]) && (under(path, primary.path)
    || specs.some(spec => selects(spec, path)));
}

function selects(spec, path) {
  return (spec.directory ? under(path, spec.path) : path === spec.path) && !matches(path, spec.area?.excludePaths ?? []);
}

function eligibleTarget(root, rawPath, options) {
  try { return resolveContainedPath(root, rawPath, options); }
  catch (error) {
    if (['ENOENT', 'ENOTDIR', 'ELOOP', 'PATH_SYMLINK', 'PATH_DANGLING_SYMLINK', 'PATH_EXCLUDED', 'PATH_OUTSIDE_WORKSPACE', 'INVALID_PATH'].includes(error.code)) return null;
    throw error;
  }
}

function corpusPolicy(root, config, { includeLocal = true, includeRequiredTraceability = false, exclude = [], maxDepth = Infinity, allowPath = () => true } = {}) {
  const primary = primarySpec(config);
  const specs = areaSpecs(config);
  const roots = [primary, ...specs];
  const routes = localRoutes(config, root);
  const info = path => metadata(path, config, specs, routes);
  const depth = path => primary.path === '.' ? path.split('/').length : under(path, primary.path)
    ? path.slice(primary.path.length + 1).split('/').length : Math.max(1, path.split('/').length - 1);
  const hiddenSpecs = new Map();
  const allowed = path => {
    if (!accessible(path, roots)) return false;
    for (let ancestor = path; exclude.length; ancestor = posix.dirname(ancestor)) {
      if (matches(ancestor, exclude)) return false;
      if (ancestor === '.') break;
    }
    if (path === '.' || !path.split('/').some(part => part.startsWith('.'))) return true;
    return roots.some(spec => {
      if (!accessible(path, [spec])) return false;
      if (!hiddenSpecs.has(spec)) {
        const checked = eligibleTarget(root, spec.rawPath, { allowRoot: true, noSymlinks: spec.directory });
        hiddenSpecs.set(spec, Boolean(spec.directory ? checked?.stat.isDirectory() : checked?.stat.isFile()));
      }
      return hiddenSpecs.get(spec);
    });
  };
  const required = path => includeRequiredTraceability && requiresTraceability(path, config);
  const requiredBelow = path => includeRequiredTraceability
    && (config.traceability?.required ?? []).some(pattern => mayMatchBelow(pattern, path))
    && !(config.traceability?.exclude ?? []).some(pattern => pattern.endsWith('/**') && matchPathPattern(path, pattern));
  const directoryAllowed = path => {
    if (!allowed(path)) return false;
    if (includeLocal || requiredBelow(path)) return true;
    if (routes.some(route => under(path, route))) return false;
    for (const area of config.areas ?? []) {
      // Earlier areas or exclusions can select descendants differently from the directory itself.
      if (area.paths.some(pattern => pattern.endsWith('/**') && under(path, pattern.slice(0, -3)))
          && !(area.excludePaths ?? []).some(pattern => mayMatchBelow(pattern, path))) return area.scope !== 'local';
      if (area.paths.some(pattern => mayMatchBelow(pattern, path))) break;
    }
    return true;
  };
  const file = (logicalPath, rawPath, requiredOnly = false) => {
    if (!isMarkdown(logicalPath) || !allowed(logicalPath) || depth(logicalPath) > maxDepth) return null;
    const origin = info(logicalPath);
    if (!includeLocal && origin.scope === 'local' && !required(logicalPath)) return null;
    const target = eligibleTarget(root, rawPath);
    if (!target?.stat.isFile()) return null;
    const { canonicalId } = target;
    if (!isMarkdown(canonicalId) || !allowed(canonicalId) || depth(canonicalId) > maxDepth) return null;
    if (target.isSymlink && !eligibleTarget(root, posix.dirname(rawPath.replaceAll('\\', '/')), { allowRoot: true, noSymlinks: true })) return null;
    const real = info(canonicalId);
    if (real.scope !== origin.scope || ((requiredOnly || (!includeLocal && real.scope === 'local')) && !required(canonicalId))) return null;
    if (!allowPath(logicalPath) || (canonicalId !== logicalPath && !allowPath(canonicalId))) return null;
    return { ...target, logicalPath, rawPath, ...real, area: real.area ?? origin.area };
  };
  return { primary, specs, info, depth, required, requiredBelow, directoryAllowed, file };
}

// Point inspection for changed paths and cached alias origins. Inputs are canonical logical IDs.
export function resolveManagedMarkdown(root, path, config, options) {
  if (!isCanonicalFileId(path)) return null;
  const policy = corpusPolicy(root, config, options);
  for (const spec of discoverySpecs(policy.primary, policy.specs)) {
    if (!selects(spec, path)) continue;
    const rawPath = spec.directory ? joinDocRoot(spec.rawPath, spec.path === '.' ? path : path.slice(spec.path.length + 1)) : spec.rawPath;
    const result = policy.file(path, rawPath);
    if (result) return result;
  }
  return policy.required(path) ? policy.file(path, path, true) : null;
}

function* discoverySpecs(primary, specs) {
  yield primary;
  for (const spec of specs) {
    // Non-hidden paths already reachable through the primary walk don't need a second traversal.
    if (!under(spec.path, primary.path) || !accessible(spec.path, [primary])) yield spec;
  }
}

// Yields checked targets plus { logicalPath, rawPath, area, tier, scope }. Gitignore is a caller policy:
// allowPath is called for both IDs of an alias and must not assume the real ID is itself a discovery origin.
export function* discoverManagedMarkdown(root, config, options = {}) {
  const { primary, specs, info, depth, required, requiredBelow, directoryAllowed, file } = corpusPolicy(root, config, options);
  const { maxDepth = Infinity, includeAliases = true, onDirectory } = options;
  const seen = new Set();
  const notified = new Set();
  function* emit(path, rawPath, requiredOnly) {
    const entry = file(path, rawPath, requiredOnly);
    if (!entry || (!includeAliases && entry.isSymlink) || seen.has(entry.canonicalId)) return;
    seen.add(entry.canonicalId);
    yield entry;
  }
  function* walk(spec, path, rawPath, target) {
    if (!directoryAllowed(path) || (spec.requiredOnly && !requiredBelow(path)) || depth(joinDocRoot(path, 'file.md')) > maxDepth) return;
    if ((spec.area?.excludePaths ?? []).some(pattern => pattern.endsWith('/**') && matchPathPattern(path, pattern))) return;
    target ??= eligibleTarget(root, rawPath, { allowRoot: true, noSymlinks: true });
    if (!target?.stat.isDirectory() || !directoryAllowed(target.canonicalId)) return;
    if (onDirectory && !spec.requiredOnly && !notified.has(target.canonicalId)) {
      const meta = info(target.canonicalId);
      if (options.includeLocal !== false || meta.scope !== 'local') {
        notified.add(target.canonicalId);
        onDirectory({ ...target, logicalPath: path, rawPath, ...meta });
      }
    }
    let entries;
    try { entries = readdirSync(target.realTarget, { withFileTypes: true }); }
    catch (error) { if (error.code === 'ENOENT') return; throw error; }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name) || (a.name < b.name ? -1 : Number(a.name !== b.name)))) {
      const logical = joinDocRoot(path, entry.name);
      if (!isCanonicalFileId(logical)) continue;
      const raw = joinDocRoot(rawPath, entry.name);
      if (entry.isDirectory()) yield* walk(spec, logical, raw);
      else if ((entry.isFile() || entry.isSymbolicLink()) && selects(spec, logical) && (!spec.requiredOnly || required(logical))) yield* emit(logical, raw, spec.requiredOnly);
    }
  }
  const primaryTarget = resolveDocumentationDirectory(root, primary.rawPath);
  for (const spec of discoverySpecs(primary, specs)) {
    if (spec === primary && !primaryTarget) continue;
    if (spec.directory) yield* walk(spec, spec.path, spec.rawPath, spec === primary ? primaryTarget : undefined);
    else if (selects(spec, spec.path)) yield* emit(spec.path, spec.rawPath);
  }
  if (options.includeRequiredTraceability) {
    const rules = config.traceability?.required ?? [];
    for (const pattern of rules.filter(pattern => !pattern.startsWith('**/'))) {
      if (pattern.endsWith('/**')) {
        const path = pattern.slice(0, -3);
        yield* walk({ path, directory: true, requiredOnly: true }, path, path);
      } else if (required(pattern)) yield* emit(pattern, pattern, true);
    }
    if (rules.some(pattern => pattern.startsWith('**/'))) {
      yield* walk({ path: '.', directory: true, requiredOnly: true }, '.', '.');
    }
  }
}
