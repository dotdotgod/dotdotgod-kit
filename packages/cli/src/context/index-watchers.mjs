import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { isExcludedIndexDir, shouldIndexPath } from '../index/files.mjs';
import { isSecretLikePathPattern } from '../memory/paths.mjs';
import { containedStat, isDocumentLink, pathEligibility } from '../storage/change-detector.mjs';

const MAX_DIRECTORY_WATCHES = 128;
export const recursiveIndexWatch = process.platform === 'darwin' || process.platform === 'win32';
export const policyPath = (path) => path === 'dotdotgod.config.json' || path.split('/').at(-1) === '.gitignore';
const structuralPath = (path) => !isExcludedIndexDir(path) && !isSecretLikePathPattern(path);

export function* indexEntries(root, config, directories = false, structural = false) {
  const allowed = pathEligibility(root, config, 'worker');
  const pending = [''];
  while (pending.length) {
    const dir = pending.pop();
    if (dir && !containedStat(root, dir, 'directory')) continue;
    if (directories) yield dir;
    let entries;
    try { entries = readdirSync(join(root, dir), { withFileTypes: true }); }
    catch (error) { if (error.code === 'ENOENT' || error.code === 'ENOTDIR') continue; throw error; }
    for (const entry of entries) {
      const path = dir ? `${dir}/${entry.name}` : entry.name;
      if (entry.isDirectory() && (structural ? structuralPath(path) : allowed(path, 'directory'))) pending.push(path);
      else if (!directories && entry.isFile() && allowed(path, 'code')) yield path;
    }
  }
}

export function openIndexWatchers(root, config, watchers, watch, onChange, onError) {
  const recursive = recursiveIndexWatch;
  // Give retrieval its existing watch budget first, then cover structural-only subtrees.
  const dirs = new Set();
  const walks = recursive ? [['']] : [indexEntries(root, config, true), indexEntries(root, config, true, true)];
  for (const walk of walks) for (const dir of walk) {
    if (dirs.has(dir)) continue;
    dirs.add(dir);
    const watcher = watch(join(root, dir), { recursive, persistent: false }, (event, filename) => {
      onChange(event, filename, dir);
    });
    watcher.on('error', onError);
    watchers.push(watcher);
    // shortcut: cap Linux directory handles, use hooks for unwatched subtrees until scalable watching is available.
    if (watchers.length >= MAX_DIRECTORY_WATCHES) return;
  }
}

export function indexWatchPath(filename, dir) {
  return filename && (dir ? `${dir}/${filename}` : String(filename)).replaceAll('\\', '/');
}

export function classifyIndexWatchEvent(root, config, store, allowed, event, path) {
  const policyEdit = path && policyPath(path);
  const eligiblePolicy = policyEdit && structuralPath(path);
  const doc = path && !policyEdit && allowed(path, 'docs');
  const link = doc && isDocumentLink(root, path);
  const aliases = path && /\.md$/i.test(path) && store.sql("SELECT 1 FROM files WHERE kind='doc' AND doc_symlink=1 LIMIT 1").get();
  const directoryChange = event === 'rename' && path && structuralPath(path) && containedStat(root, path, 'directory');
  const retrievalDirectory = event === 'rename' && path && allowed(path, 'directory')
    && (directoryChange || store.sql('SELECT 1 FROM dir_hashes WHERE dir_path=?').get(path));
  // A missing rename target can be a removed structural-only directory, absent from dir_hashes.
  const structuralEdit = !path || (structuralPath(path) && (policyEdit || shouldIndexPath(path, config)
    || (event === 'rename' && (directoryChange || !containedStat(root, path)))));
  return { policyEdit, eligiblePolicy, doc, link, aliases, directoryChange, retrievalDirectory, structuralEdit };
}
