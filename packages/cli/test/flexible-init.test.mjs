import assert from 'node:assert/strict';
import { existsSync, linkSync, mkdirSync, readFileSync, readdirSync, readlinkSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { BUILT_IN_TEMPLATE_NAMES, builtInTemplateScaffold } from '../src/config/templates.mjs';
import { initializeProject } from '../src/init.mjs';
import { cases, createFixture } from './fixtures/flexible-paths/workspace.mjs';

const cli = fileURLToPath(new URL('../bin/dotdotgod.mjs', import.meta.url));
const shell = [
  '../assets/initializer/scripts/init_project.sh',
  '../../pi/skills/project-initializer/scripts/init_project.sh',
].map(path => fileURLToPath(new URL(path, import.meta.url)));
const configPath = 'dotdotgod.config.json';
const readme = Buffer.from('# Keep me\r\n\r\nExisting user content (no final newline)');

function run(home, exe, ...args) {
  return spawnSync(exe, args, {
    encoding: 'utf8', env: { ...process.env, HOME: home, XDG_CONFIG_HOME: home, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' },
  });
}

function posixOnly(base) {
  const bin = join(base, 'posix-bin');
  mkdirSync(bin);
  for (const name of ['awk', 'basename', 'dirname', 'find', 'mkdir', 'tail', 'tr']) {
    const result = spawnSync('/bin/sh', ['-c', 'command -v "$1"', 'sh', name], { encoding: 'utf8' });
    assert.equal(result.status, 0, name);
    symlinkSync(result.stdout.trim(), join(bin, name));
  }
  return (script, root, ...args) => spawnSync('/bin/sh', ['-c', 'for cmd in node nodejs python python3; do if command -v "$cmd" >/dev/null; then exit 99; fi; done; exec /bin/sh "$@"', 'sh', script, root, ...args], {
    encoding: 'utf8', env: { PATH: bin, HOME: base },
  });
}

function snapshot(root) {
  return readdirSync(root, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).map(entry => {
    const path = join(root, entry.name);
    return [entry.name, entry.isSymbolicLink() ? readlinkSync(path) : entry.isDirectory() ? snapshot(path) : readFileSync(path).toString('hex')];
  });
}

for (const [id, { documentationRoot, planDirectory, archiveDirectory }] of Object.entries(cases.matrix)) {
  test(`${id}: all six built-ins validate, preview without writes, and preserve existing files on rerun`, (t) => {
    const { home, base } = createFixture(t, id);
    for (const template of BUILT_IN_TEMPLATE_NAMES) {
      const root = join(base, template);
      mkdirSync(root);
      writeFileSync(join(root, 'README.md'), readme);
      const before = snapshot(root);
      const init = (...args) => run(home, process.execPath, cli, 'init', root, '--json', '--template', template, '--documentation-root', documentationRoot, ...args);
      const dry = init('--dry-run');
      assert.equal(dry.status, 0, dry.stdout || dry.stderr);
      assert.deepEqual(snapshot(root), before);
      if (documentationRoot === '.') assert.equal(JSON.parse(dry.stdout).actions.find(item => item.path === join(root, 'README.md')).status, 'skipped');
      const installed = init();
      assert.equal(installed.status, 0, installed.stdout || installed.stderr);
      for (const path of [join(planDirectory, 'README.md'), join(archiveDirectory, 'README.md'), ...builtInTemplateScaffold(template, { documentationRoot }).map(file => file.path)]) {
        assert.ok(existsSync(join(root, path)), path);
      }
      assert.deepEqual(readFileSync(join(root, 'README.md')), readme);
      const data = JSON.parse(readFileSync(join(root, configPath)));
      assert.deepEqual(data.load.documentationSummary.exclude, [planDirectory, archiveDirectory]);
      assert.deepEqual(data.memory.areas.find(area => area.id === 'docs').paths, [documentationRoot === '.' ? '**/*.md' : `${documentationRoot}/**`]);
      assert.equal(data.memory.areas.some(area => area.id === 'docs-index'), documentationRoot !== '.');
      const verify = run(home, process.execPath, cli, 'validate', root, '--include-local-memory', '--json');
      assert.equal(verify.status, 0, verify.stdout || verify.stderr);
      const initialized = snapshot(root);
      assert.equal(init().status, 0);
      assert.deepEqual(snapshot(root), initialized);

      for (const [i, script] of shell.entries()) {
        const other = join(base, `${template}-shell-${i}`);
        mkdirSync(other);
        writeFileSync(join(other, 'README.md'), readme);
        const install = (...args) => run(home, 'sh', script, other, '--project-name', template, '--template', template, '--documentation-root', documentationRoot, ...args);
        assert.equal(install('--dry-run').status, 0);
        assert.deepEqual(snapshot(other), before);
        const result = install();
        assert.equal(result.status, 0, result.stderr);
        assert.deepEqual(snapshot(other), initialized);
        assert.equal(install().status, 0);
        assert.deepEqual(snapshot(other), initialized);
      }
    }
  });
}

function runners(root, home) {
  return [
    (...args) => run(home, process.execPath, cli, 'init', root, '--json', ...args),
    ...shell.map(script => (...args) => run(home, 'sh', script, root, ...args)),
  ];
}

test('existing M1–M4 roots are used implicitly and explicit conflicts write nothing', (t) => {
  for (const id of Object.keys(cases.matrix)) {
    const { root, home, fixture } = createFixture(t, id);
    for (const init of runners(root, home)) {
      const before = snapshot(root);
      const dry = init('--dry-run');
      assert.equal(dry.status, 0, dry.stdout || dry.stderr);
      if (fixture.config) assert.equal(init('--documentation-root', 'conflict').status, 2);
      assert.deepEqual(snapshot(root), before);
    }
  }
});

test('root and directory entries are anchored to the workspace', (t) => {
  const { home, base } = createFixture(t, 'M4');
  for (const [i, kind] of ['cli', 'shell', 'pi'].entries()) {
    const root = join(base, kind);
    assert.equal(runners(root, home)[i]('--documentation-root', '.').status, 0);
    const git = (...args) => run(home, 'git', '-C', root, ...args);
    assert.equal(git('init', '-q').status, 0);
    assert.equal(readFileSync(join(root, '.gitignore'), 'utf8'), '/plan\n/archive\n.dotdotgod\n');
    for (const dir of ['plan', 'archive']) {
      assert.equal(git('check-ignore', '--no-index', `${dir}/x.md`).status, 0);
      assert.equal(git('check-ignore', '--no-index', `packages/app/${dir}/x.md`).status, 1);
    }
  }
});

test('service, CLI and shell reject unsafe raw paths before writing', (t) => {
  const { root, home, base } = createFixture(t, 'filesystem');
  const before = snapshot(base);
  const invalid = [...cases.normalization.filter(([raw, normal]) => typeof raw === 'string' && normal === null).map(([raw]) => raw),
    'a/link_out/../docs', 'a/returning/../docs', 'a/dangling/../docs', 'a/loop/../docs', 'a/link_in/../docs', 'docs/README.md/../docs'];
  for (const raw of invalid) {
    assert.throws(() => initializeProject(root, { documentationRoot: raw, dryRun: false }), undefined, raw);
    // NUL cannot be passed through process arguments.
    if (!raw.includes('\0')) for (const init of runners(root, home)) assert.equal(init('--documentation-root', raw).status, 2, raw);
  }
  assert.deepEqual(snapshot(base), before);
});

test('scaffold symlinks and multiply linked update targets fail before any writes', (t) => {
  const { root, home, base } = createFixture(t, 'M1');
  for (const [name, hook] of [
    ['.gitignore', path => linkSync(join(root, 'README.md'), path)],
    [configPath, path => symlinkSync(join(base, 'missing.json'), path)],
    ['docs/spec/README.md', path => symlinkSync(join(root, 'README.md'), path)],
  ]) {
    const project = join(base, `project-${name.replaceAll('/', '-')}`);
    mkdirSync(join(project, 'docs/spec'), { recursive: true });
    hook(join(project, name));
    const before = snapshot(base);
    for (const init of runners(project, home)) assert.equal(init().status, 2);
    assert.deepEqual(snapshot(base), before);
  }
});

test('POSIX-only fallback honors existing role routes and fails closed on malformed JSON', (t) => {
  const { home, base } = createFixture(t, 'M4');
  const runShell = posixOnly(base);
  for (const [i, script] of shell.entries()) {
    const root = join(base, `posix-${i}`);
    const preview = runShell(script, root, '--documentation-root', '.', '--dry-run');
    assert.equal(preview.status, 0, preview.stderr);
    assert.equal(existsSync(root), false);
    mkdirSync(root);
    const path = join(root, configPath);
    const config = String.raw`{"memory":{"areas":[{"id":"p","scope":"local","freshness":"fresh","role":"active-task-intent","paths":["staging/../custom/plans/**"]},{"id":"a","scope":"local","freshness":"stale","role":"historical-memory-map","paths":["history/README.md"]}]},"documentation":{"root":"\u002e"}}`;
    writeFileSync(path, config);
    const before = snapshot(root);
    assert.equal(runShell(script, root, '--documentation-root', 'docs').status, 2);
    assert.deepEqual(snapshot(root), before);
    const applied = runShell(script, root);
    assert.equal(applied.status, 0, applied.stderr);
    assert.equal(readFileSync(path, 'utf8'), config);
    assert.equal(readFileSync(join(root, '.gitignore'), 'utf8'), 'custom/plans\n/history\n.dotdotgod\n');
    assert.ok(existsSync(join(root, 'custom/plans/README.md')));
    assert.ok(existsSync(join(root, 'history/README.md')));
    assert.equal(existsSync(join(root, 'plan')), false);
    const after = snapshot(root);
    const cliResult = runners(root, home)[0]();
    assert.equal(cliResult.status, 0, cliResult.stdout || cliResult.stderr);
    assert.deepEqual(snapshot(root), after);
    for (const invalid of ['{"documentation":{"root":"."},}', '{bad', String.raw`{"documentation":{"root":"\u0000"}}`]) {
      writeFileSync(path, invalid);
      const prior = snapshot(root);
      assert.equal(runShell(script, root, '--documentation-root', '.').status, 2);
      assert.equal(runners(root, home)[0]('--documentation-root', '.').status, 2);
      assert.deepEqual(snapshot(root), prior);
    }
  }
});

test('safe normalization and special characters serialize identically', (t) => {
  const { home, base } = createFixture(t, 'filesystem');
  for (const [j, raw] of ['a/../docs', 'docs/..', '.handbook', 'Some & # "Docs"', 'docs\\team'].entries()) {
    let expected;
    for (const i of [0, 1, 2]) {
      const root = join(base, `${j}-${i}`);
      const init = runners(root, home)[i];
      const result = init('--documentation-root', raw);
      assert.equal(result.status, 0, result.stdout || result.stderr);
      const data = readFileSync(join(root, configPath));
      expected ??= data;
      assert.deepEqual(data, expected);
      assert.equal(init().status, 0);
    }
  }
});
