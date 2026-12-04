import { createHash } from 'node:crypto';
import { accessSync, closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { isExcludedIndexDir, missingPath, safeReadFlags } from '../index/files.mjs';
import { isSecretLikePathPattern } from '../memory/config.mjs';
import { containedStat } from '../storage/change-detector.mjs';
import { MAX_VECTOR_PROFILE_FILE_BYTES, normalizeChangedPath } from './vector-profile.mjs';

const TARGET_LIMIT = 512;
const sameTuple = (left, right) => ['size', 'mtimeNs', 'ctimeNs', 'ino'].every((key) => left[key] === right[key]);
const highResolution = ({ mtimeNs, ctimeNs }) => mtimeNs % 1_000_000n !== 0n || ctimeNs % 1_000_000n !== 0n;
const safeRelative = (path) => path && !isAbsolute(path) && !/[\\\x00-\x1f\x7f]/.test(path) &&
  !path.split('/').some((part) => !part || part === '.' || part === '..');

function setRecent(map, key, value, limit) {
  map.delete(key);
  map.set(key, value);
  if (map.size > limit) map.delete(map.keys().next().value);
  return value;
}

// Owned by the MCP server. Clearing detaches even in-flight request state.
export class ImpactRuntimeCache {
  #roots = new Map();

  root(path) {
    const root = realpathSync(path);
    return setRecent(this.#roots, root, this.#roots.get(root) ?? { root, anchors: new Map(), reports: new Map() }, 2);
  }

  clear() { this.#roots.clear(); }
}

export function retainImpactIndex(state, index) {
  if (state.index?.generation !== index.generation || state.index.memoryConfigHash !== index.memoryConfigHash) {
    state.ppr = undefined;
    state.reports.clear();
  }
  state.index = index;
}

function hashUnindexedSeed(root, path) {
  if (!safeRelative(path) || isSecretLikePathPattern(path) || isExcludedIndexDir(path)) return;
  const absolute = join(root, path);
  let fd;
  try {
    const stat = containedStat(root, path);
    if (!stat || stat.size > MAX_VECTOR_PROFILE_FILE_BYTES) return;
    fd = openSync(absolute, safeReadFlags);
    const before = fstatSync(fd, { bigint: true });
    if (!before.isFile() || before.size > BigInt(MAX_VECTOR_PROFILE_FILE_BYTES) ||
      !sameTuple(before, statSync(absolute, { bigint: true })) || realpathSync(absolute) !== absolute) return;
    // Read at most the verified size; the final tuple detects edits or growth.
    const bytes = Buffer.alloc(Number(before.size));
    let offset = 0;
    while (offset < bytes.length) {
      const count = readSync(fd, bytes, offset, bytes.length - offset, null);
      if (!count) return;
      offset += count;
    }
    if (sameTuple(before, fstatSync(fd, { bigint: true })) && sameTuple(before, statSync(absolute, { bigint: true })) &&
      realpathSync(absolute) === absolute) return createHash('sha256').update(bytes).digest('hex');
  } catch { /* Unreadable or racing seeds are not report-cacheable. */ }
  finally { if (fd !== undefined) closeSync(fd); }
}

export function impactReportKey(state, index, seeds, requestedPaths, corpus, mode, verboseSemantic) {
  if (!mode || !index.generation || !corpus.cacheable || !corpus.vectorToken) return;
  const hashes = new Map(index.files.map(({ path, sha256 }) => [path, sha256]));
  // Canonicalization can hide a symlink or secret path in the original spelling.
  if (requestedPaths.some(([original, canonical]) => {
    if (!canonical || hashes.has(canonical)) return false;
    const path = normalizeChangedPath(original);
    return isSecretLikePathPattern(path) || relative(state.root, resolve(state.root, path)) !== canonical;
  })) return;
  const verified = seeds.map((path) => hashes.get(path) ?? hashUnindexedSeed(state.root, path));
  if (verified.some((hash) => !hash)) return;
  return JSON.stringify([index.generation, index.memoryConfigHash, mode, verboseSemantic, seeds, verified, corpus.vectorToken]);
}

function safelyMissing(root, path) {
  let absolute = root;
  for (const part of path.split('/')) {
    absolute = join(absolute, part);
    try { if (lstatSync(absolute).isSymbolicLink()) return false; }
    catch (error) { return missingPath(error); }
  }
  return false;
}

function matchesTarget(root, path, expected, anchor) {
  if (!safeRelative(path) || isSecretLikePathPattern(path)) return false;
  const absolute = join(root, path);
  let stat;
  try { stat = statSync(absolute, { bigint: true }); }
  catch (error) { return !anchor && expected.status === 'missing' && missingPath(error) && safelyMissing(root, path); }
  if (expected.status !== 'exists' || !sameTuple(stat, expected)) return false;
  try {
    if (realpathSync(absolute) !== absolute) return false;
    if (anchor) {
      if (!expected.cacheable || !stat.isFile() || !highResolution(stat)) return false;
      accessSync(absolute, constants.R_OK);
    }
    return true;
  } catch { return false; }
}

function validateTargets(root, { externalExistenceTargets, externalAnchorTargets }) {
  for (const [path, expected] of externalExistenceTargets) if (!matchesTarget(root, path, expected, false)) return false;
  for (const [path, expected] of externalAnchorTargets) if (!matchesTarget(root, path, expected, true)) return false;
  return true;
}

export function lookupImpactReport(state, key) {
  const entry = state.reports.get(key);
  if (!entry) return;
  state.reports.delete(key);
  if (validateTargets(state.root, entry)) return setRecent(state.reports, key, entry, 32).impact;
}

function freezeReport(value) {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freezeReport(child);
    Object.freeze(value);
  }
  return value;
}

export function retainImpactReport(state, key, impact, { hasUnavailableReference, externalExistenceTargets, externalAnchorTargets }) {
  if (hasUnavailableReference || externalExistenceTargets.size + externalAnchorTargets.size > TARGET_LIMIT) return impact;
  const entry = { externalExistenceTargets, externalAnchorTargets };
  if (!validateTargets(state.root, entry)) return impact;
  entry.impact = freezeReport(structuredClone(impact));
  return setRecent(state.reports, key, entry, 32).impact;
}
