import { spawnSync } from 'node:child_process';
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync } from 'node:fs';
import { extname, join, posix, relative } from 'node:path';
import ignore from 'ignore';
import { collectIndexFiles, isExcludedIndexDir, shouldIndexPath } from '../index/files.mjs';
import { isSecretLikePathPattern, matchPathPattern, readMemoryConfig } from '../memory/config.mjs';
import { discoverManagedMarkdown, externalDocAreaSpecs, isManagedDocPath, resolveManagedMarkdown } from '../memory/corpus.mjs';
import { resolveContainedPath } from '../memory/paths.mjs';
import { chunkMarkdown, textFingerprint } from '../query/markdown-chunks.mjs';
import { languageForPath, SOURCE_EXTENSIONS } from '../symbols/languages.mjs';

export function containedStat(root, path, kind = 'file') {
  const segments = path.split('/');
  if (segments.some((part) => !part || part === '.' || part === '..') || /[\\\0]/.test(path)) return null;
  let target = root;
  for (let i = 0; i < segments.length; i += 1) {
    target = join(target, segments[i]);
    const stat = lstatSync(target, { throwIfNoEntry: false, bigint: true });
    if (i === segments.length - 1) return (kind === 'directory' ? stat?.isDirectory() : stat?.isFile())
      ? { mtime_ms: Number(stat.mtimeNs) / 1e6, size: Number(stat.size), ino: String(stat.ino) } : null;
    if (!stat?.isDirectory()) break;
  }
  return null;
}
export const sameStat = (a, b) => Boolean(a && b && a.mtime_ms === b.mtime_ms && a.size === b.size && a.ino === b.ino);

export function pathEligibility(root, config, scope) {
  const ruleCache = new Map();
  function rules(directory) {
    if (!ruleCache.has(directory)) {
      const path = `${directory ? `${directory}/` : ''}.gitignore`;
      const stat = containedStat(root, path);
      if (!stat) ruleCache.set(directory, null);
      else {
        const source = readFileSync(join(root, path), { encoding: 'utf8', flag: constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK });
        if (!sameStat(stat, containedStat(root, path))) throw new Error('Ignore policy changed during indexing.');
        ruleCache.set(directory, ignore().add(source));
      }
    }
    return ruleCache.get(directory);
  }
  const ignoredDirectories = new Map([['', false]]);
  function dirIgnored(directory) {
    if (!ignoredDirectories.has(directory)) {
      const parts = directory.split('/');
      let ignored = dirIgnored(parts.slice(0, -1).join('/'));
      for (let depth = 0; !ignored && depth < parts.length; depth += 1) {
        const rule = rules(parts.slice(0, depth).join('/'));
        if (rule) ignored = rule.ignores(`${parts.slice(depth).join('/')}/`);
      }
      ignoredDirectories.set(directory, ignored);
    }
    return ignoredDirectories.get(directory);
  }
  return (path, corpus) => {
    const parts = path.split('/');
    if (corpus === 'docs' && !isManagedDocPath(path, config)) return false;
    if (corpus !== 'docs' && corpus !== 'doc-target' && (/[\\\x00-\x1f\x7f]/.test(path) || parts.some((part) => !part || part.startsWith('.')) || isExcludedIndexDir(path) || isSecretLikePathPattern(path))) return false;
    if (corpus === 'code' && (!SOURCE_EXTENSIONS.has(extname(path)) || !shouldIndexPath(path, config))) return false;
    const exclude = scope === 'outline' ? [] : config.load.documentationSummary.exclude;
    if (exclude.some((pattern) => matchPathPattern(path, pattern) || path.startsWith(`${pattern}/`))) return false;
    if (dirIgnored(parts.slice(0, -1).join('/'))) return false;
    let ignored = false;
    for (let depth = 0; depth < parts.length; depth += 1) {
      const rule = rules(parts.slice(0, depth).join('/'));
      if (!rule) continue;
      const result = rule.test(parts.slice(depth).join('/') + (corpus === 'directory' ? '/' : ''));
      if (result.ignored) ignored = true;
      else if (result.unignored) ignored = false;
    }
    return !ignored;
  };
}

export function inspectFile(root, path, old, { code = false, verify = false } = {}) {
  const stat = containedStat(root, path);
  if (!stat) return null;
  if (!verify && sameStat(stat, old)) return { ...stat, path, hash: old.sha256, language: old.language,
    lineCount: old.line_count, sourceLength: old.source_length };
  const bytes = readFileSync(join(root, path), { flag: constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK });
  if (!sameStat(stat, containedStat(root, path))) throw new Error(`Source changed during indexing: ${path}`);
  const source = bytes.toString('utf8');
  if (code && /^#![^\n]*\n\/\/ Generated|^\/\/ Generated|@generated/m.test(source.slice(0, 256))) return null;
  return { ...stat, path, source, hash: textFingerprint(bytes), language: code ? languageForPath(path) : null,
    lineCount: source.split('\n').length, sourceLength: source.length };
}

const runGit = (root, args, timeout) => {
  const result = spawnSync('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', '-C', root, ...args],
    { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout, killSignal: 'SIGKILL' });
  return result.status === 0 ? result.stdout : null;
};
export function gitChanges(root, store, prefix = '', timeout) {
  const head = runGit(root, ['rev-parse', '--verify', 'HEAD'], timeout)?.trim();
  if (!head || runGit(root, ['rev-parse', '--show-prefix'], timeout) !== '\n') return { head: null };
  const previous = store.meta(`${prefix}last_git_head`);
  const status = runGit(root, ['status', '--porcelain', '-z', '--no-renames', '--untracked-files=all'], timeout);
  const dirty = status?.split('\0').filter(Boolean).map((row) => row.slice(3));
  if (!previous || !/^[a-f0-9]{40,64}$/.test(previous) || !dirty) return { head, dirty };
  const diff = runGit(root, ['diff', '--no-renames', '--name-status', '-z', previous, '--'], timeout);
  if (diff === null) return { head, dirty };
  const paths = new Set([...dirty, ...JSON.parse(store.meta(`${prefix}last_git_dirty`) ?? '[]')]);
  for (const [i, path] of diff.split('\0').entries()) if (i % 2 && path) paths.add(path);
  return { head, dirty, paths };
}

export function codePaths(root, config) {
  return collectIndexFiles(root, config).map((file) => relative(root, file).replaceAll('\\', '/'));
}

export function docsPolicy(config) {
  return textFingerprint(JSON.stringify([1, config.documentation.root, config.documentation.rawRoot,
    config.load.documentationSummary.exclude, externalDocAreaSpecs(config), config.areas]));
}

export function documentationPolicy(root, config, includeLocal = true) {
  const eligible = pathEligibility(root, config, 'docs');
  return { includeLocal, exclude: config.load.documentationSummary.exclude, allowPath: path => eligible(path, 'doc-target') };
}

export function inspectDocument(root, entry, old) {
  if (!entry) return null;
  const { logicalPath, rawPath, isSymlink, stat } = entry;
  const file = documentIdentity(entry);
  const { path } = file;
  if (sameDocument(file, old)) return { ...file, hash: old.sha256, lineCount: old.line_count, sourceLength: old.source_length };
  const unchanged = current => current.isFile() && current.dev === stat.dev && current.ino === stat.ino
    && current.mtimeNs === stat.mtimeNs && current.ctimeNs === stat.ctimeNs && current.size === stat.size;
  const moved = () => {
    const current = resolveContainedPath(root, rawPath);
    return current.canonicalId !== path || current.isSymlink !== isSymlink || !unchanged(current.stat);
  };
  const changed = () => new Error(`Source changed during indexing: ${logicalPath}`);
  const fd = openSync(entry.realTarget, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  let bytes;
  try {
    if (!unchanged(fstatSync(fd, { bigint: true })) || moved()) throw changed();
    bytes = readFileSync(fd);
    if (!unchanged(fstatSync(fd, { bigint: true })) || moved()) throw changed();
  } finally { closeSync(fd); }
  const source = bytes.toString('utf8');
  return { ...file, source, hash: textFingerprint(bytes), lineCount: source.split('\n').length, sourceLength: source.length };
}

const documentIdentity = ({ canonicalId: path, logicalPath, rawPath, isSymlink, stat }) => ({
  path, doc_origin: logicalPath, doc_raw: rawPath, doc_symlink: Number(isSymlink), doc_dev: String(stat.dev), doc_ctime: String(stat.ctimeNs),
  mtime_ms: Number(stat.mtimeNs) / 1e6, size: Number(stat.size), ino: String(stat.ino),
});
export const matchesDocument = (entry, old) => Boolean(entry && sameDocument(documentIdentity(entry), old));
export const sameDocument = (file, old) => sameStat(file, old) && old.kind === 'doc' && file.path === old.path && file.doc_origin === old.doc_origin
  && file.doc_raw === old.doc_raw && file.doc_symlink === old.doc_symlink && file.doc_dev === old.doc_dev && file.doc_ctime === old.doc_ctime;

export function resolveCachedDocument(root, file, config, policy) {
  if (file?.kind !== 'doc' || !file.doc_origin) return null;
  const current = resolveManagedMarkdown(root, file.doc_origin, config, policy);
  if (current?.canonicalId !== file.path || current.rawPath !== file.doc_raw || Number(current.isSymlink) !== file.doc_symlink
      || String(current.stat.dev) !== file.doc_dev || (current.isSymlink && String(current.stat.ino) !== file.ino)) return null;
  return current;
}

export function cachedDocument(root, file, config, policy) {
  return inspectDocument(root, resolveCachedDocument(root, file, config, policy), file);
}

export const docChunks = (file) => chunkMarkdown(file.path, file.source).map((chunk) => ({ ...chunk, kind: 'document' }));

export function documentationChunks(root, config, store, includeLocal = true, signal) {
  const result = [];
  for (const entry of discoverManagedMarkdown(root, config, documentationPolicy(root, config, includeLocal))) {
    signal?.throwIfAborted();
    const previous = store?.file(entry.canonicalId);
    const file = inspectDocument(root, entry, previous);
    signal?.throwIfAborted();
    result.push(...(sameDocument(file, previous) ? store.chunks(file.path) : docChunks(file)));
  }
  return result;
}

// A tracked symlink can start or stop resolving even if Git reports no change to it.
export function docFastPaths(root, config, store, git, timeout) {
  if (docsPolicy(config) !== store.meta('docs_policy') || !git.paths || [...git.paths].some(path => path.split('/').at(-1) === '.gitignore')) return null;
  if (store.sql("SELECT 1 FROM files WHERE kind='doc' AND doc_symlink=1 LIMIT 1").get()) return null;
  const staged = runGit(root, ['ls-files', '--stage', '-z'], timeout);
  if (staged === null || staged.split('\0').some(row => row.startsWith('120000 ') && isManagedDocPath(row.slice(row.indexOf('\t') + 1), config))) return null;
  const paths = [...git.paths].filter(path => isManagedDocPath(path, config));
  if (paths.some(path => isDocumentLink(root, path))) return null;
  return paths;
}

export function isDocumentLink(root, path) {
  const parent = posix.dirname(path);
  return (parent === '.' || containedStat(root, parent, 'directory'))
    && lstatSync(join(root, path), { throwIfNoEntry: false })?.isSymbolicLink();
}

export function refreshDocs(root, store, config = readMemoryConfig(root), inTransaction = false) {
  const git = gitChanges(root, store, 'docs_');
  const policy = documentationPolicy(root, config);
  const fast = docFastPaths(root, config, store, git);
  const old = new Map((fast ? fast.map(path => store.file(path)).filter(file => file?.kind === 'doc') : store.files('doc')).map(file => [file.path, file]));
  const entries = fast ? fast.map(path => resolveManagedMarkdown(root, path, config, policy)).filter(Boolean) : discoverManagedMarkdown(root, config, policy);
  for (const entry of entries) {
    const previous = old.get(entry.canonicalId);
    old.delete(entry.canonicalId);
    const file = inspectDocument(root, entry, previous);
    if (!sameDocument(file, previous)) store[inTransaction ? 'replaceFile' : 'upsertFile']({ ...file, kind: 'doc', status: 'parsed' }, [], docChunks(file));
  }
  for (const path of old.keys()) {
    if (inTransaction) { store.clearFile(path); store.updateDirectories(posix.dirname(path)); }
    else store.deleteFile(path);
  }
  const publish = () => {
    store.setMeta('docs_root', config.documentation.root);
    store.setMeta('docs_policy', docsPolicy(config));
    store.setMeta('docs_last_git_head', git.head ?? '');
    store.setMeta('docs_last_git_dirty', JSON.stringify(git.dirty ?? []));
  };
  if (inTransaction) publish();
  else store.transaction(publish);
}
