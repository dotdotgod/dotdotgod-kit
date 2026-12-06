import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, readlinkSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, posix, relative, resolve, sep } from 'node:path';

const controls = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/;
const absoluteSpelling = /^(?:[/\\]|[a-z]:)/i;
const glob = /[*?\[\]{}]/;
const reservedConfig = /^(?:\.dotdotgod|dotdotgod\.config\.json)$/i;
const excluded = new Set(['.git', '.dotdotgod', 'node_modules', 'vendor', '.venv', 'venv', 'target', 'dist', 'build', 'coverage', '.next', '.turbo', '.cache', '.pytest_cache', '__pycache__']);

function relativeSpelling(value) {
  if (typeof value !== 'string' || !value.trim() || controls.test(value) || absoluteSpelling.test(value.trimStart())) return null;
  const raw = value.replaceAll('\\', '/');
  return raw.split('/').some(part => /^[a-z]:/i.test(part)) ? null : raw;
}

function escapes(path, separator = '/') {
  return path === '..' || path.startsWith(`..${separator}`) || isAbsolute(path);
}

export function isSecretLikePathPattern(value = '') {
  return typeof value === 'string' && /(^|\/)(?:\.env[^/]*|(?:\.npmrc|\.pypirc|id_rsa|id_dsa|id_ed25519|credentials?|secrets?)(?=\.|\/|$))/i.test(value.replaceAll('\\', '/'));
}

export function isExcludedPath(path) {
  return isSecretLikePathPattern(path) || path.split('/').some(part => excluded.has(part.toLowerCase()));
}

export function normalizeDocumentationRoot(value) {
  const raw = relativeSpelling(value)?.trim();
  if (!raw || glob.test(raw) || isExcludedPath(raw) || raw.split('/').some(part => reservedConfig.test(part))) return null;
  const root = posix.normalize(raw).replace(/\/$/, '');
  return escapes(root) || isExcludedPath(root) ? null : root;
}

export const isValidDocumentationRoot = value => normalizeDocumentationRoot(value) !== null;
export const joinDocRoot = (root, ...parts) => (root === '.' ? parts : [root, ...parts]).join('/');

export function isCanonicalFileId(value) {
  return typeof value === 'string' && relativeSpelling(value) === value
    && value.split('/').every(part => part && part !== '.' && part !== '..');
}

export function normalizePathPattern(value) {
  const raw = relativeSpelling(value)?.replace(/^(?:\.\/)+/, '').replace(/\/+$/, '');
  if (!raw) return null;
  if (raw === '**/*.md') return raw;
  const suffix = raw.startsWith('**/') ? '**/' : '';
  const subtree = !suffix && raw.endsWith('/**') ? '/**' : '';
  const body = raw.slice(suffix.length, raw.length - subtree.length);
  if (!body || glob.test(body)) return null;
  const path = posix.normalize(body).replace(/\/$/, '');
  if (escapes(path) || (path === '.' && (suffix || subtree))) return null;
  return `${suffix}${path}${subtree}`;
}

export const isValidPathPattern = value => normalizePathPattern(value) !== null;

export function matchPathPattern(path, pattern) {
  const raw = relativeSpelling(path);
  if (!raw) return false;
  const id = posix.normalize(raw).replace(/\/$/, '');
  const rule = normalizePathPattern(pattern);
  if (!rule || escapes(id)) return false;
  if (rule === '**/*.md') return /\.md$/i.test(id);
  if (rule.endsWith('/**')) return id === rule.slice(0, -3) || id.startsWith(rule.slice(0, -2));
  if (rule.startsWith('**/')) return id === rule.slice(3) || id.endsWith(rule.slice(2));
  return id === rule;
}

function pathError(code, message) {
  return Object.assign(new Error(message), { code });
}

// Only a missing ordinary component returns null; a missing symlink target is an error.
export function resolveContainedPath(workspaceRoot, rawPath, { allowRoot = false, mustExist = true, noSymlinks = false, allowAbsolute = false, checkExcluded = true } = {}) {
  const absolute = allowAbsolute === true && typeof rawPath === 'string' && !controls.test(rawPath) && isAbsolute(rawPath);
  let raw = absolute ? null : relativeSpelling(rawPath);
  if (!absolute && !raw) throw pathError('INVALID_PATH', 'Expected a non-empty repository-relative path or an opted-in native absolute path.');
  const root = resolve(workspaceRoot);
  const realRoot = realpathSync.native(root);
  const absoluteTail = path => {
    const spelling = path.split(sep).join('/');
    for (const base of [realRoot, root]) {
      const prefix = base.split(sep).join('/').replace(/\/$/, '');
      if (spelling === prefix || spelling.startsWith(`${prefix}/`)) return spelling.slice(prefix.length).replace(/^\/+/, '') || '.';
    }
    throw pathError('PATH_OUTSIDE_WORKSPACE', 'Path escapes the workspace.');
  };
  if (absolute) {
    raw = absoluteTail(rawPath);
    if (raw.includes('\\') || !relativeSpelling(raw)) throw pathError('INVALID_PATH', 'Absolute path has no portable relative spelling.');
  }
  if (escapes(posix.normalize(raw))) throw pathError('PATH_OUTSIDE_WORKSPACE', 'Path escapes the workspace.');
  const requireEligible = path => {
    if (checkExcluded !== false && isExcludedPath(path)) throw pathError('PATH_EXCLUDED', 'Path crosses an excluded location.');
  };
  requireEligible(raw);
  const rootStat = lstatSync(realRoot, { bigint: true });
  if (!rootStat.isDirectory()) throw pathError('ENOTDIR', 'Workspace root is not a directory.');
  const canonical = (target) => {
    const id = relative(realRoot, target);
    if (escapes(id, sep)) throw pathError('PATH_OUTSIDE_WORKSPACE', 'Path escapes the workspace.');
    const portable = id.split(sep).join('/');
    if (portable && !isCanonicalFileId(portable)) throw pathError('INVALID_PATH', 'Target has no portable canonical ID.');
    requireEligible(portable);
    return portable || '.';
  };

  const links = new Set();
  let sawSymlink = false;
  let ancestor;
  let ancestorStat;
  function walk(parts, start, startStat, required) {
    let target = start;
    let stat = startStat;
    for (const part of parts) {
      if (stat && !stat.isDirectory()) throw pathError('ENOTDIR', 'Path component is not a directory.');
      if (!part || part === '.') continue;
      const candidate = part === '..' ? dirname(target) : join(target, part);
      if (part === '..' && target === realRoot) throw pathError('PATH_OUTSIDE_WORKSPACE', 'Path escapes the workspace.');
      canonical(candidate);
      let entry = lstatSync(candidate, { throwIfNoEntry: false, bigint: true });
      if (!entry && required) throw pathError('ENOENT', 'Path does not exist.');
      if (entry?.isSymbolicLink()) {
        if (noSymlinks) throw pathError('PATH_SYMLINK', 'symlinks are not allowed for this target.');
        if (links.has(candidate) || links.size >= 40) throw pathError('ELOOP', 'Symlink loop or too many nested links.');
        sawSymlink = true;
        links.add(candidate);
        const link = readlinkSync(candidate);
        const spelling = sep === '/' ? link : link.replaceAll(sep, '/');
        let linkStart = target;
        let linkStat = stat;
        let tail = spelling;
        if (isAbsolute(link)) {
          tail = absoluteTail(link);
          linkStart = realRoot;
          linkStat = rootStat;
        }
        if (tail.includes('\\') || controls.test(tail)) throw pathError('INVALID_PATH', 'Symlink target has no portable path.');
        try { ({ target, stat: entry } = walk(tail.split('/'), linkStart, linkStat, true)); }
        catch (error) {
          if (error.code === 'ENOENT') throw pathError('PATH_DANGLING_SYMLINK', 'Symlink target does not exist.');
          throw error;
        }
        links.delete(candidate);
      } else {
        target = entry ? realpathSync.native(candidate) : candidate;
        canonical(target);
      }
      stat = entry;
      if (stat) { ancestor = target; ancestorStat = stat; }
    }
    return { target, stat };
  }

  ancestor = realRoot;
  ancestorStat = rootStat;
  const { target: realTarget, stat } = walk(raw.split('/'), realRoot, rootStat, mustExist);
  const canonicalId = canonical(realTarget);
  if (canonicalId === '.' && !allowRoot) throw pathError('INVALID_PATH', 'Expected a target below the workspace root.');
  return { realRoot, realTarget, canonicalId, stat: stat ?? null, ancestor, ancestorStat, isSymlink: sawSymlink };
}

function sameIdentity(a, b) {
  return a === b || (a && b && a.dev === b.dev && a.ino === b.ino);
}

export function readContainedFile(workspaceRoot, rawPath, encoding) {
  const expected = resolveContainedPath(workspaceRoot, rawPath);
  if (!expected.stat.isFile()) throw pathError('PATH_NOT_FILE', 'Expected a regular file.');
  const fd = openSync(expected.realTarget, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const opened = fstatSync(fd, { bigint: true });
    const current = resolveContainedPath(workspaceRoot, rawPath);
    if (!opened.isFile() || !sameIdentity(expected.stat, opened) || !sameIdentity(opened, current.stat) || current.realTarget !== expected.realTarget) {
      throw pathError('PATH_CHANGED', 'Read target changed during verification.');
    }
    return readFileSync(fd, encoding);
  } finally { closeSync(fd); }
}

export function prepareContainedWrite(workspaceRoot, rawPath) {
  const target = resolveContainedPath(workspaceRoot, rawPath, { mustExist: false, noSymlinks: true });
  if (target.stat && (!target.stat.isFile() || target.stat.nlink !== 1n)) {
    throw pathError('PATH_NOT_WRITABLE_FILE', 'Expected an absent or singly linked regular file.');
  }
  return target;
}

// Call immediately before mutation; this is not an atomic operation with the write itself.
export function recheckContainedWrite(workspaceRoot, rawPath, expected) {
  const current = prepareContainedWrite(workspaceRoot, rawPath);
  if (current.realTarget !== expected.realTarget || current.ancestor !== expected.ancestor
    || !sameIdentity(current.ancestorStat, expected.ancestorStat) || !sameIdentity(current.stat, expected.stat)) {
    throw pathError('PATH_CHANGED', 'Write target changed during verification.');
  }
  return current;
}
