import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, posix, resolve } from 'node:path';
import { missingPath, safeSegments } from './files.mjs';

const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const sorted = (paths) => [...new Set(paths)].sort();
const invalid = () => { throw new Error('Unproven structural Git state'); };
const settingPattern = '^(core\\.(sparsecheckout|autocrlf|eol|excludesfile|attributesfile|untrackedcache|fsmonitor|trustctime|checkstat|ignorestat|symlinks)|filter\\..*\\.(clean|smudge|process)|attr\\.tree)$';
const lsFiles = ['ls-files', '-z', '--cached', '--others', '--exclude-standard'];

function git(root, args, { unset = false, literal = false } = {}) {
  const result = spawnSync('git', [...(literal ? ['--literal-pathspecs'] : []), '--no-optional-locks', '-c', 'core.fsmonitor=false',
    '-c', 'core.untrackedCache=false', '-C', root, ...args], { encoding: 'utf8', timeout: 2000, maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, GIT_NO_LAZY_FETCH: '1' } });
  if (result.error || result.stderr) invalid();
  if (result.status === 0) return result.stdout;
  if (unset && result.status === 1 && result.stdout === '') return '';
  invalid();
}

function line(value) {
  if (!/^[^\0\n\r\uFFFD]*\n$/.test(value)) invalid();
  return value.slice(0, -1);
}

function frames(value) {
  if (value === '') return [];
  if (!value.endsWith('\0') || value.includes('\uFFFD')) invalid();
  const rows = value.slice(0, -1).split('\0');
  if (rows.includes('')) invalid();
  return rows;
}

function pathFrame(path) {
  if (!safeSegments(path) || path.includes('\uFFFD')) invalid();
  return path;
}

function gitBool(value, implicit) {
  if (value === undefined) return implicit;
  if (/^(true|yes|on|1)$/i.test(value)) return true;
  if (/^(false|no|off|0|)$/i.test(value)) return false;
  invalid();
}

function policyFile(path, requireEmpty = false, follow = true) {
  try {
    const stat = (follow ? statSync : lstatSync)(path);
    if (!stat.isFile()) invalid();
    const bytes = readFileSync(path);
    if (requireEmpty && bytes.length) invalid();
    return createHash('sha256').update(bytes).digest('hex');
  } catch (error) {
    if (!missingPath(error)) throw error;
    return null;
  }
}

function indexStat(path) {
  const stat = lstatSync(path, { bigint: true });
  if (!stat.isFile()) invalid();
  const { size, mtimeNs, ctimeNs, ino } = stat;
  return { size: Number(size), mtimeNs: String(mtimeNs), ctimeNs: String(ctimeNs), ino: String(ino) };
}

function probeGitPolicy(root) {
  if (process.env.GIT_ATTR_SOURCE || process.env.GIT_CONFIG) invalid();
  const output = git(root, ['rev-parse', '--show-prefix', '--show-toplevel', '--git-path', 'index', '--git-path', 'info/exclude', '--git-path', 'info/attributes', 'HEAD']);
  const fields = output.split('\n');
  const [prefix, top, index, exclude, attributes, head, end] = fields;
  if (fields.length !== 7 || end !== '' || prefix !== '' || /[\0\r\uFFFD]/.test(output) || !top || !index || !exclude || !attributes ||
    !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(head) || realpathSync(top) !== root) invalid();
  const indexPath = resolve(root, index);
  const gitIndexStat = indexStat(indexPath);
  const raw = frames(git(root, ['config', '--includes', '--null', '--get-regexp', settingPattern], { unset: true }));
  const settings = new Map(raw.map((row) => {
    const split = row.indexOf('\n');
    return split < 0 ? [row, undefined] : [row.slice(0, split), row.slice(split + 1)];
  }));
  for (const [key, value] of settings) {
    switch (key) {
      case 'core.sparsecheckout': case 'core.autocrlf': case 'core.ignorestat':
        if (gitBool(value, true)) invalid();
        break;
      case 'core.trustctime': case 'core.symlinks':
        if (!gitBool(value, true)) invalid();
        break;
      case 'core.checkstat':
        if (value?.toLowerCase() !== 'default') invalid();
        break;
      case 'core.excludesfile': case 'core.attributesfile': case 'core.fsmonitor': case 'core.untrackedcache':
        break;
      default: invalid();
    }
  }
  const xdg = process.env.XDG_CONFIG_HOME || join(homedir(), '.config');
  const configuredPath = (key, fallback) => {
    if (!settings.has(key)) return join(xdg, 'git', fallback);
    const [path, extra] = frames(git(root, ['config', '--includes', '--null', '--path', '--get', key]));
    if (!path || extra !== undefined) invalid();
    return resolve(root, path);
  };
  const system = line(git(root, ['var', 'GIT_ATTR_SYSTEM']));
  const global = configuredPath('core.attributesfile', 'attributes');
  const excludes = configuredPath('core.excludesfile', 'ignore');
  const infoExclude = resolve(root, exclude);
  const infoAttributes = resolve(root, attributes);
  const policyInputs = [indexPath, raw, infoExclude, policyFile(infoExclude), infoAttributes, policyFile(infoAttributes, true),
    system, system ? policyFile(resolve(root, system), true) : null, global, policyFile(global, true), excludes, policyFile(excludes)];
  return { root, head, policyInputs, gitIndexStat, indexPath };
}

const sameIndex = (a, b) => a && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs && a.ino === b.ino;
const isAttributes = (path) => basename(path).toLowerCase() === '.gitattributes';
const isPolicy = (path) => isAttributes(path) || basename(path).toLowerCase() === '.gitignore';

function trackedPolicy(root) {
  const policyPaths = [];
  const trackedDirectories = new Set();
  for (const row of frames(git(root, ['ls-files', '-v', '--stage', '-z']))) {
    const match = /^H (100644|100755|120000) [a-f0-9]{40}(?:[a-f0-9]{24})? 0\t/.exec(row);
    if (!match) invalid();
    const path = pathFrame(row.slice(match[0].length));
    if (isPolicy(path)) policyPaths.push(path);
    for (let dir = posix.dirname(path).toLowerCase(); dir !== '.' && !trackedDirectories.has(dir); dir = posix.dirname(dir)) {
      trackedDirectories.add(dir);
    }
  }
  return { policyPaths: sorted(policyPaths), trackedDirectories: sorted(trackedDirectories) };
}

function statusPaths(root, trackedDirectories) {
  const dirty = [];
  const policies = [];
  const rows = frames(git(root, ['status', '--porcelain', '-z', '--no-renames', '--untracked-files=all',
    '--ignored=matching', '--', ':(exclude,top).dotdotgod']));
  for (const row of rows) {
    const code = row.slice(0, 2);
    if (!/^(?:!!|\?\?|[ MADT][ MDT]) /.test(row) || code === 'DD' || code === '  ') invalid();
    const path = row.slice(3);
    if (code === '!!' && path.endsWith('/')) {
      // A collapsed ignored tree must not hide policy for any tracked descendant.
      if (trackedDirectories.has(pathFrame(path.slice(0, -1)).toLowerCase())) invalid();
      continue;
    }
    pathFrame(path);
    if (code !== '!!') dirty.push(path);
    if ((code === '??' || code === '!!') && isPolicy(path)) policies.push(path);
  }
  return { dirty: sorted(dirty), policies };
}

export function readGitProof(root, { checkpoint, memberPaths } = {}) {
  try {
    const { indexPath, policyInputs, ...state } = probeGitPolicy(root);
    if (checkpoint && (checkpoint.root !== root || checkpoint.head !== state.head || !sameIndex(checkpoint.gitIndexStat, state.gitIndexStat))) return null;
    const { policyPaths, trackedDirectories } = checkpoint ?? trackedPolicy(root);
    if (!Array.isArray(policyPaths) || !Array.isArray(trackedDirectories) || !trackedDirectories.every(safeSegments)) return null;
    const { dirty, policies } = statusPaths(root, new Set(trackedDirectories));
    const trackedPolicies = new Set(policyPaths.map(pathFrame));
    const livePolicies = sorted(['.gitattributes', '.gitignore', ...trackedPolicies, ...policies]);
    const effectivePolicyHash = digest([...policyInputs, livePolicies.map((path) => {
      const attributes = isAttributes(path);
      const hash = policyFile(join(root, path), attributes, false);
      // Git can read an absent working-tree .gitattributes from the index.
      if (attributes && hash === null && trackedPolicies.has(path)) invalid();
      return [path, hash];
    })]);
    let members;
    let delta;
    if (checkpoint) {
      if (checkpoint.effectivePolicyHash !== effectivePolicyHash || !Array.isArray(checkpoint.dirty) || !Array.isArray(checkpoint.symlinkCandidates)) return null;
      delta = sorted([...dirty, ...checkpoint.dirty.map(pathFrame)]);
      if (delta.some((path) => isPolicy(path) || basename(path) === 'dotdotgod.config.json')) return null;
      const paths = sorted([...delta, ...checkpoint.symlinkCandidates.map(pathFrame), ...memberPaths]);
      members = paths.length ? frames(git(root, [...lsFiles, '--', ...paths], { literal: true })).map(pathFrame) : [];
    }
    if (!sameIndex(state.gitIndexStat, indexStat(indexPath))) return null;
    return { state: { ...state, dirty, policyPaths, trackedDirectories, effectivePolicyHash }, members: members && sorted(members), delta };
  } catch {
    return null;
  }
}
