import { createHash } from 'node:crypto';
import { accessSync, closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { basename, extname, isAbsolute, join, relative } from 'node:path';
import { CACHE_DIR, rel } from '../primitives.mjs';
import { defaultMemoryConfig, isSecretLikePathPattern, readMemoryConfig, resolveMemoryArea } from '../memory/config.mjs';

const INDEX_TEXT_EXTENSIONS = new Set([
  '.md', '.mdx', '.markdown', '.txt', '.rst', '.adoc', '.org',
  '.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.py', '.pyw', '.go', '.rs', '.java', '.kt', '.kts', '.swift', '.rb', '.php', '.cs', '.cpp', '.cc', '.cxx', '.c', '.h', '.hpp', '.m', '.mm', '.scala', '.clj', '.cljs', '.ex', '.exs', '.erl', '.hrl', '.lua', '.pl', '.pm', '.r', '.R', '.sql',
  '.json', '.jsonc', '.yaml', '.yml', '.toml', '.ini', '.cfg', '.conf', '.properties', '.xml', '.html', '.htm', '.css', '.scss', '.sass', '.less', '.svg',
  '.sh', '.bash', '.zsh', '.fish', '.ps1', '.bat', '.cmd', '.tf', '.tfvars', '.hcl', '.nix', '.cue',
]);
const INDEX_TEXT_FILENAMES = new Set([
  'AGENTS.md', 'CLAUDE.md', 'CODEX.md', 'README', 'README.md', 'LICENSE', 'NOTICE', 'CHANGELOG', 'CHANGELOG.md', 'CONTRIBUTING.md', 'SECURITY.md', 'AUTHORS', 'CODEOWNERS', '.gitignore', '.editorconfig',
  'dotdotgod.config.json', 'package.json', 'pnpm-workspace.yaml', 'tsconfig.json', 'jsconfig.json',
  'Dockerfile', 'Containerfile', 'Makefile', 'Justfile', 'Procfile', 'Rakefile', 'Gemfile', 'go.mod', 'go.sum', 'Cargo.toml', 'Cargo.lock', 'pyproject.toml', 'requirements.txt', 'Pipfile', 'Pipfile.lock', 'poetry.lock', 'deno.json', 'deno.jsonc', 'bunfig.toml',
  '.env.example', '.env.sample', '.env.template',
]);
const INDEX_EXCLUDED_DIRS = new Set(['.git', CACHE_DIR, 'node_modules', 'vendor', '.venv', 'venv', 'target', 'dist', 'build', 'coverage', '.next', '.turbo', '.cache', '.pytest_cache', '__pycache__']);

export function isExcludedIndexDir(path) {
  return path.split('/').some((part) => INDEX_EXCLUDED_DIRS.has(part));
}

function isSecretIndexPath(path) {
  const name = basename(path);
  return name === '.env' || (/^\.env\./.test(name) && !INDEX_TEXT_FILENAMES.has(name));
}

function isGeneratedIndexPath(path) {
  const name = basename(path);
  return name.endsWith('.min.js') || name.endsWith('.snap') || name.endsWith('.lockb');
}

function isSupportedIndexFile(path) {
  const name = basename(path);
  return INDEX_TEXT_FILENAMES.has(name) || INDEX_TEXT_EXTENSIONS.has(extname(name));
}

export function shouldIndexPath(path, config = defaultMemoryConfig()) {
  const normalized = path.replaceAll('\\', '/').replace(/^\.\//, '');
  if (!normalized || normalized.endsWith('/placeholder')) return false;
  if (isExcludedIndexDir(normalized) || isSecretIndexPath(normalized) || isGeneratedIndexPath(normalized)) return false;
  const area = resolveMemoryArea(normalized, config);
  if (area?.includeBodiesByDefault === false) return false;
  return isSupportedIndexFile(normalized);
}

function gitIndexCandidates(root) {
  const result = spawnSync('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', '-c', 'core.untrackedCache=false', '-C', root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  if (result.error) throw result.error;
  if (result.status !== 0 && /not a git repository/i.test(result.stderr)) return null;
  if (result.status !== 0 || result.stderr || (result.stdout && !result.stdout.endsWith('\0'))) {
    throw new Error(`Cannot discover index files: ${result.stderr.trim() || 'invalid Git output'}`);
  }
  return result.stdout.split('\0').filter(Boolean);
}

function walkIndexCandidates(root, config = readMemoryConfig(root)) {
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      const pathRel = rel(root, path);
      if (entry.isDirectory()) {
        const area = resolveMemoryArea(pathRel, config);
        if (!isExcludedIndexDir(pathRel) && area?.includeBodiesByDefault !== false) walk(path);
      } else if (entry.isFile()) files.push(pathRel);
    }
  };
  walk(root);
  return files;
}

export function configuredLocalIndexCandidates(root, config) {
  const candidates = new Set();
  const limit = 5000;
  let added = 0;
  const addPath = (path) => {
    if (added >= limit) return;
    const pathRel = rel(root, path);
    const entry = inspectPath(root, pathRel);
    if (!entry) return;
    if (entry.stat.isFile() || entry.stat.isSymbolicLink()) {
      candidates.add(pathRel);
      added += 1;
      return;
    }
    if (!entry.stat.isDirectory() || isExcludedIndexDir(pathRel)) return;
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      if (added >= limit) return;
      addPath(join(path, entry.name));
    }
  };

  for (const area of config.areas ?? []) {
    if (area.scope !== 'local' || area.includeBodiesByDefault === false) continue;
    for (const pattern of area.paths ?? []) {
      if (pattern.startsWith('**/')) continue;
      const base = pattern.endsWith('/**') ? pattern.slice(0, -3) : pattern;
      addPath(join(root, base));
    }
  }
  return candidates;
}

export const missingPath = (error) => error.code === 'ENOENT' || error.code === 'ENOTDIR';
export const safeReadFlags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
export const safeSegments = (path) => typeof path === 'string' && !isAbsolute(path) && !/[\\\\\0]/.test(path) && path.split('/').every((part) => part && part !== '.' && part !== '..');
export class StructuralInputRace extends Error {}
const sourceChanged = (path) => new StructuralInputRace(`Source changed during structural indexing: ${path}`);

// Stop at the first symlink (including ancestors); never stat through it blindly.
function inspectPath(root, path) {
  if (!safeSegments(path)) return null;
  const parts = path.split('/');
  let abs = root;
  try {
    for (let i = 0; i < parts.length; i++) {
      abs = join(abs, parts[i]);
      const stat = lstatSync(abs, { bigint: true });
      if (stat.isSymbolicLink() || i === parts.length - 1) return { abs, stat };
      if (!stat.isDirectory()) return null;
    }
  } catch (error) {
    if (!missingPath(error)) throw error;
  }
  return null;
}

function indexSource(root, path, config, onSymlink) {
  const entry = inspectPath(root, path);
  if (entry?.stat.isFile()) return entry;
  if (!entry?.stat.isSymbolicLink()) return null;
  onSymlink?.(path);
  let target;
  try { target = relative(root, realpathSync(join(root, path))); }
  catch (error) { if (missingPath(error) || error.code === 'ELOOP') return null; throw error; }
  if (!safeSegments(target) || isAbsolute(target) || !shouldIndexPath(target, config) || isSecretLikePathPattern(target)) return null;
  const resolved = inspectPath(root, target);
  return resolved?.stat.isFile() ? { ...resolved, symlink: true } : null;
}

export const eligibleIndexPaths = (paths, config) => [...new Set(paths)]
  .filter((path) => safeSegments(path) && shouldIndexPath(path, config)).sort();

export function discoverIndexPaths(root, config, local = configuredLocalIndexCandidates(root, config)) {
  const paths = gitIndexCandidates(root) ?? walkIndexCandidates(root, config);
  return eligibleIndexPaths([...paths, ...local], config);
}

export function collectIndexFiles(root, config = readMemoryConfig(root), { candidatesOnly = false } = {}) {
  const canonicalRoot = realpathSync(root);
  return discoverIndexPaths(canonicalRoot, config)
    .filter((path) => candidatesOnly || indexSource(canonicalRoot, path, config)).map((path) => join(root, path));
}

function statFields(stat) {
  return { size: Number(stat.size), mtimeNs: String(stat.mtimeNs), ctimeNs: String(stat.ctimeNs), ino: String(stat.ino), mtimeMs: Math.round(Number(stat.mtimeNs) / 1e6) };
}

function sameStat(a, b) {
  return a && b && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs && a.ino === b.ino;
}

export function verifyIndexSource(root, path, config, { keepContent, onSymlink, previous } = {}) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const source = indexSource(root, path, config, onSymlink);
    if (!source) {
      if (attempt) throw sourceChanged(path);
      return null;
    }
    const fields = statFields(source.stat);
    const highRes = source.stat.mtimeNs % 1_000_000n !== 0n || source.stat.ctimeNs % 1_000_000n !== 0n;
    if (!source.symlink && highRes && previous?.sha256 && sameStat(fields, previous)) {
      accessSync(source.abs, constants.R_OK);
      return { file: { path, sha256: previous.sha256, ...fields, isSymlink: false }, source };
    }
    try {
      const fd = openSync(source.abs, safeReadFlags);
      try {
        const before = fstatSync(fd, { bigint: true });
        const opened = indexSource(root, path, config, onSymlink);
        if (!before.isFile() || before.dev !== source.stat.dev || !sameStat(before, source.stat) || opened?.abs !== source.abs || !sameStat(opened.stat, before)) continue;
        const bytes = readFileSync(fd);
        const after = fstatSync(fd, { bigint: true });
        const live = indexSource(root, path, config, onSymlink);
        if (live?.abs !== source.abs || !sameStat(before, after) || !sameStat(after, live.stat)) continue;
        return { file: { path, sha256: createHash('sha256').update(bytes).digest('hex'), ...fields, isSymlink: Boolean(source.symlink) }, source,
          content: keepContent ? bytes.toString('utf8') : undefined };
      } finally { closeSync(fd); }
    } catch (error) {
      if (!missingPath(error) && error.code !== 'ELOOP') throw error;
    }
  }
  throw sourceChanged(path);
}

export function assertIndexSource(root, path, config, source, onSymlink) {
  const live = indexSource(root, path, config, onSymlink);
  if (!source && !live) return;
  if (!source || live?.abs !== source.abs || live.symlink !== source.symlink || live.stat.dev !== source.stat.dev || !sameStat(live.stat, source.stat)) throw sourceChanged(path);
  accessSync(live.abs, constants.R_OK);
}

export function fingerprint(file) {
  const content = readFileSync(file);
  return createHash('sha256').update(content).digest('hex');
}

export function cacheFile(root) {
  return join(root, CACHE_DIR, 'graph.sqlite');
}

