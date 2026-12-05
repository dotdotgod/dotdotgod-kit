import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { test } from 'node:test';
import { buildIndex, getStatus, readFreshIndex, readIndex, refreshStructuralIndexIfStale, writeIndex } from '../src/index/cache.mjs';
import { collectIndexFiles } from '../src/index/files.mjs';

const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const saved = readIndex;
const graphSnapshot = (root) => fs.readdirSync(join(root, '.dotdotgod')).filter((name) => name.startsWith('graph.sqlite')).sort().map((name) => {
  const path = join(root, '.dotdotgod', name);
  return [name, fs.statSync(path, { bigint: true }).mtimeNs, hash(fs.readFileSync(path))];
});
const args = (root, ...command) => ['--no-optional-locks', '-C', root, ...command];
const git = (root, ...command) => childProcess.execFileSync('git', args(root, ...command), { encoding: 'utf8' }).trimEnd();

function patch(t, object, key, fn) {
  t.mock.method(object, key, fn);
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
}

function fixture(t, { commit = true } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'ddg-git-structure-')));
  const home = fs.mkdtempSync(join(tmpdir(), 'ddg-git-home-'));
  t.after(() => { fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(home, { recursive: true, force: true }); });
  const systemAttributes = join(home, 'system-attributes');
  const spawn = childProcess.spawnSync;
  patch(t, childProcess, 'spawnSync', (cmd, argv, options) => {
    if (cmd === 'git' && argv.slice(-2).join(' ') === 'var GIT_ATTR_SYSTEM') {
      return { status: 0, stdout: `${systemAttributes}\n`, stderr: '' };
    }
    return spawn(cmd, argv, options);
  });
  for (const [key, value] of Object.entries({ HOME: home, XDG_CONFIG_HOME: home, GIT_CONFIG_NOSYSTEM: '1' })) {
    const before = process.env[key];
    process.env[key] = value;
    t.after(() => { if (before === undefined) delete process.env[key]; else process.env[key] = before; });
  }
  const put = (path, data) => {
    fs.mkdirSync(dirname(join(root, path)), { recursive: true });
    fs.writeFileSync(join(root, path), data);
  };
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.email', 'test@example.invalid');
  git(root, 'config', 'user.name', 'Fixture');
  put('.gitignore', '.dotdotgod/\ndocs/plan/\nprivate*\n');
  put('ordinary.md', '# Ordinary\n');
  put('seed.md', '# Head\n');
  put('[p].md', '# Literal\n');
  put('docs/archive/archive.md', '# Archive\n');
  if (commit) { git(root, 'add', '.'); git(root, 'commit', '-qm', 'initial'); }
  return { root, put, home, systemAttributes };
}

function agrees(root, index = readFreshIndex(root).index) {
  const expected = collectIndexFiles(root).map((file) => [relative(root, file), hash(fs.readFileSync(file))]);
  assert.deepEqual(index.files.map(({ path, sha256 }) => [path, sha256]), expected);
  const rows = (graph) => ['nodes', 'edges'].map((kind) => graph[kind].map((row) => JSON.stringify(Object.fromEntries(Object.entries(row).sort()))).sort());
  assert.deepEqual(rows(index.graph), rows(buildIndex(root, null).graph));
  return index;
}

test('checkpoint covers dirty bytes and reverts, literal paths, staged edits, untracked membership and both rename ends', (t) => {
  const { root, put } = fixture(t);
  const before = agrees(root);
  assert.equal(before.gitCheckpoint.root, root);
  assert.deepEqual(before.gitCheckpoint.dirty, []);
  put('[p].md', '# Literal dirty');
  assert.deepEqual(agrees(root).gitCheckpoint.dirty, ['[p].md']);
  put('[p].md', '# Literal\n');
  assert.deepEqual(agrees(root).gitCheckpoint.dirty, []);
  put('seed.md', '# staged');
  git(root, 'add', 'seed.md');
  put('seed.md', '# unstaged');
  assert.equal(agrees(root).files.find(({ path }) => path === 'seed.md').sha256, hash('# unstaged'));
  put('new.md', '# New');
  agrees(root);
  fs.renameSync(join(root, 'new.md'), join(root, 'moved.md'));
  fs.renameSync(join(root, 'ordinary.md'), join(root, 'renamed.md'));
  agrees(root);
  fs.unlinkSync(join(root, 'moved.md'));
  agrees(root);
});

test('warm proof does not probe unrelated clean files, but full verification detects denied access without writes', (t) => {
  const { root } = fixture(t);
  const first = readFreshIndex(root).index;
  assert.ok(first.gitCheckpoint);
  const lstat = fs.lstatSync;
  const access = fs.accessSync;
  const ordinary = join(root, 'ordinary.md');
  let probes = 0;
  patch(t, fs, 'lstatSync', (path, ...opts) => { if (path === ordinary) probes++; return lstat(path, ...opts); });
  patch(t, fs, 'accessSync', (path, ...opts) => { if (path === ordinary) probes++; return access(path, ...opts); });
  // Model an ACL-only change invisible to Git, even on privileged CI.
  const open = fs.openSync;
  patch(t, fs, 'openSync', (path, ...opts) => {
    if (path === ordinary) throw Object.assign(new Error('denied'), { code: 'EACCES' });
    return open(path, ...opts);
  });
  const bytes = graphSnapshot(root);
  assert.equal(readFreshIndex(root, { forceHashPaths: ['seed.md'] }).index.generation, first.generation);
  assert.equal(probes, 0);
  assert.throws(() => getStatus(root), { code: 'EACCES' });
  assert.throws(() => readFreshIndex(root, { forceHashPaths: ['ordinary.md'] }), { code: 'EACCES' });
  assert.deepEqual(graphSnapshot(root), bytes);
});

test('clean proof uses four Git calls; dirty proof adds only literal membership', (t) => {
  const { root, put } = fixture(t);
  assert.ok(writeIndex(root).gitCheckpoint);
  const spawn = childProcess.spawnSync;
  const commands = [];
  patch(t, childProcess, 'spawnSync', (cmd, argv, options) => {
    if (cmd === 'git') commands.push(argv.slice(argv.indexOf('-C') + 2));
    return spawn(cmd, argv, options);
  });
  readFreshIndex(root, { forceHashPaths: ['seed.md'] });
  const core = ['rev-parse', 'config', 'var', 'status'];
  assert.deepEqual(commands.map(([command]) => command), core);
  assert.deepEqual(commands[0], ['rev-parse', '--show-prefix', '--show-toplevel', '--git-path', 'index',
    '--git-path', 'info/exclude', '--git-path', 'info/attributes', 'HEAD']);
  assert.ok(commands[3].includes('--ignored=matching'));
  commands.length = 0;
  put('[p].md', '# Dirty');
  // The first scan detects the dirty file; later commands may verify publication.
  readFreshIndex(root);
  assert.deepEqual(commands.slice(0, 5).map(([command]) => command), [...core, 'ls-files']);
  assert.deepEqual(commands[4].slice(-2), ['--', '[p].md']);
  assert.ok(commands.every(([command]) => command !== 'diff'));
});

test('collapsed ignored dependencies do not poison proof, but ignored attributes next to tracked files do', (t) => {
  const { root, put } = fixture(t);
  fs.appendFileSync(join(root, '.gitignore'), 'node_modules/\ndocs/\n');
  put('docs/tracked.md', '# Tracked');
  put('docs/sub/.gitignore', '*.private\n');
  git(root, 'add', '-f', '.gitignore', 'docs/tracked.md', 'docs/sub/.gitignore');
  git(root, 'commit', '-qm', 'tracked files inside ignored tree');
  put('node_modules/pkg/.gitattributes', '*.md text\n');
  const first = writeIndex(root);
  assert.ok(first.gitCheckpoint);
  assert.ok(first.gitCheckpoint.policyPaths.includes('docs/sub/.gitignore'));
  assert.deepEqual(first.gitCheckpoint.dirty, []);
  put('docs/.gitattributes', '*.md text\n');
  put('docs/tracked.md', '# Tracked\r\n');
  const second = agrees(root);
  assert.equal(second.gitCheckpoint, null);
  assert.notEqual(second.generation, first.generation);
});

test('missing tracked attributes cannot certify raw bytes because Git can use the index copy', (t) => {
  const { root, put } = fixture(t);
  put('docs/.gitattributes', '*.md text\n');
  git(root, 'add', 'docs/.gitattributes');
  git(root, 'commit', '-qm', 'tracked attributes');
  fs.unlinkSync(join(root, 'docs/.gitattributes'));
  assert.equal(writeIndex(root).gitCheckpoint, null);
});

test('ignored local-area edits, dangling aliases and literal Git membership agree with cold discovery', (t) => {
  const { root, put } = fixture(t);
  put('private-seed.md', '# Ignored');
  put('private-added.md', '# Forced');
  fs.symlinkSync('private-target.md', join(root, 'alias.md'));
  git(root, 'add', '-f', 'private-added.md', 'alias.md');
  git(root, 'commit', '-qm', 'aliases and ignored member');
  const first = agrees(root);
  assert.deepEqual(first.gitCheckpoint.symlinkCandidates, ['alias.md']);
  assert.ok(!first.files.some(({ path }) => path === 'alias.md' || path.startsWith('docs/archive/')));
  put('private-target.md', '# Resolved');
  put('docs/plan/task/README.md', '# Plan');
  const second = agrees(root, readFreshIndex(root, { forceHashPaths: ['private-seed.md'] }).index);
  assert.ok(second.files.some(({ path }) => path === 'alias.md'));
  assert.ok(second.files.some(({ path }) => path === 'docs/plan/task/README.md'));
  put('docs/plan/task/README.md', '# Edited');
  agrees(root);
  fs.renameSync(join(root, 'docs/plan/task'), join(root, 'docs/plan/next'));
  agrees(root);
  fs.rmSync(join(root, 'docs/plan/next'), { recursive: true });
  git(root, 'rm', '--cached', 'private-added.md');
  const last = agrees(root, readFreshIndex(root, { forceHashPaths: ['private-added.md'] }).index);
  assert.ok(!last.files.some(({ path }) => path === 'private-added.md'));
});

test('index stat and HEAD changes invalidate proof; hidden entries cannot advance a checkpoint', (t) => {
  const { root, put } = fixture(t);
  const first = agrees(root);
  git(root, 'switch', '-qc', 'other');
  put('seed.md', '# Other branch');
  git(root, 'commit', '-qam', 'other');
  const branch = agrees(root);
  assert.notEqual(branch.gitCheckpoint.head, first.gitCheckpoint.head);
  git(root, 'switch', '-q', 'main');
  assert.equal(agrees(root).gitCheckpoint.head, first.gitCheckpoint.head);
  for (const bit of ['assume-unchanged', 'skip-worktree']) {
    git(root, 'update-index', `--${bit}`, 'seed.md');
    put('seed.md', `# ${bit}`);
    assert.equal(agrees(root).gitCheckpoint, null);
    assert.equal(writeIndex(root).gitCheckpoint, null);
    git(root, 'update-index', `--no-${bit}`, 'seed.md');
    put('seed.md', '# Head\n');
    assert.ok(agrees(root).gitCheckpoint);
  }
});

test('effective transform/exclude policy cannot hide raw bytes or membership changes', (t) => {
  const { root, home, put, systemAttributes } = fixture(t);
  assert.ok(agrees(root).gitCheckpoint);
  const cases = [
    ['core.checkStat', 'minimal'], ['core.trustctime', 'OFF'], ['core.sparseCheckout', 'yes'],
    ['core.autoCRLF', 'ON'], ['core.eol', 'lf'], ['filter.demo.clean', 'cat'],
  ];
  for (const [key, value] of cases) {
    git(root, 'config', key, value);
    put('seed.md', '# Head\r\n');
    assert.equal(agrees(root).gitCheckpoint, null, key);
    git(root, 'config', '--unset-all', key);
    put('seed.md', '# Head\n');
    assert.ok(agrees(root).gitCheckpoint, key);
  }
  git(root, 'config', 'core.trustctime', 'YES');
  git(root, 'config', 'core.autocrlf', 'no');
  assert.ok(writeIndex(root).gitCheckpoint);
  git(root, 'config', 'core.attributesfile', join(home, 'custom-attributes'));
  for (const path of [join(home, 'custom-attributes'), systemAttributes, join(root, '.git/info/attributes'), join(root, '.gitattributes'), join(root, 'docs/.gitattributes')]) {
    fs.writeFileSync(path, '*.md text\n');
    put('seed.md', '# Head\r\n');
    assert.equal(agrees(root).gitCheckpoint, null, path);
    fs.unlinkSync(path);
    put('seed.md', '# Head\n');
    assert.ok(agrees(root).gitCheckpoint, path);
  }
  put('visible.md', '# Visible');
  agrees(root);
  const excludes = join(home, 'custom-ignore');
  for (const path of [join(root, '.git/info/exclude'), join(home, 'git/ignore'), join(root, '.gitignore'), excludes]) {
    if (path === excludes) git(root, 'config', 'core.excludesfile', path);
    fs.mkdirSync(dirname(path), { recursive: true });
    const prior = fs.existsSync(path) ? fs.readFileSync(path) : null;
    fs.appendFileSync(path, 'visible.md\n');
    assert.ok(!agrees(root).files.some(({ path }) => path === 'visible.md'));
    if (prior) fs.writeFileSync(path, prior); else fs.unlinkSync(path);
    assert.ok(agrees(root).files.some(({ path }) => path === 'visible.md'));
  }
});

test('unborn and nested roots fall back; malformed, conflicting or failed Git proofs never certify freshness', (t) => {
  const { root, put } = fixture(t, { commit: false });
  assert.equal(agrees(root).gitCheckpoint, null);
  git(root, 'add', '.');
  git(root, 'commit', '-qm', 'initial');
  assert.ok(writeIndex(root).gitCheckpoint);
  assert.equal(readFreshIndex(join(root, 'docs')).index.gitCheckpoint, null);

  const spawn = childProcess.spawnSync;
  let injected;
  patch(t, childProcess, 'spawnSync', (cmd, argv, options) => {
    if (cmd === 'git' && argv.includes('--porcelain')) return injected;
    return spawn(cmd, argv, options);
  });
  for (const result of [
    { status: 0, stderr: 'warning: incomplete\n', stdout: '' },
    { status: 0, stderr: '', stdout: ' M seed.md' },
    { status: 0, stderr: '', stdout: ' M ../seed.md\0' },
    { status: 0, stderr: '', stdout: 'UU seed.md\0' },
    { status: 0, stderr: '', stdout: 'AA seed.md\0' },
    { status: 1, stderr: '', stdout: '' },
    { error: Object.assign(new Error('deadline'), { code: 'ETIMEDOUT' }) },
  ]) {
    injected = result;
    put('seed.md', `# ${JSON.stringify(result)}`);
    assert.equal(agrees(root).gitCheckpoint, null);
  }
});

test('configured local discovery retains its 5,000-entry budget', (t) => {
  const { root, put } = fixture(t);
  put('docs/plan/first.md', '# First');
  const dir = join(root, 'docs/plan');
  // Count the same encounter-order entries as authoritative discovery without creating 5,000 graph nodes.
  for (let i = 0; i < 5001; i++) fs.writeFileSync(join(dir, `${String(i).padStart(5, '0')}.binary`), '');
  put('docs/plan/last.md', '# Last');
  const limit = fs.readdirSync(dir).slice(0, 5000).filter((name) => name.endsWith('.md'));
  const first = agrees(root);
  assert.deepEqual(first.localIndexCandidates, limit.map((name) => `docs/plan/${name}`).sort());
  for (const name of fs.readdirSync(dir).slice(0, 5)) fs.unlinkSync(join(dir, name));
  agrees(root);
});

test('a new untracked member during SQLite validation discards the worker generation', (t) => {
  const { root, put } = fixture(t);
  const first = agrees(root);
  put('seed.md', '# Edited');
  const spawn = childProcess.spawnSync;
  let scans = 0;
  patch(t, childProcess, 'spawnSync', (command, argv, options) => {
    // Inject before the second proof's status command, inside the staged transaction's checkInputs.
    if (command === 'git' && argv.includes('status') && ++scans === 2) put('racing.md', '# Concurrent addition');
    return spawn(command, argv, options);
  });
  assert.equal(refreshStructuralIndexIfStale(root, { nonblocking: true }), null);
  assert.equal(scans, 2);
  assert.equal(saved(root).generation, first.generation);
  assert.deepEqual(saved(root).gitCheckpoint, first.gitCheckpoint);
  assert.ok(agrees(root).files.some(({ path }) => path === 'racing.md'));
});
