import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { linkSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFixture } from './fixtures/flexible-paths/workspace.mjs';
import { requiredGitignoreEntries } from '../src/config/gitignore.mjs';
import { readMemoryConfig } from '../src/memory/config.mjs';

const bin = fileURLToPath(new URL('../bin/dotdotgod.mjs', import.meta.url));
const spec = (relatedDocs = [], kind = 'spec') => [
  '# Behavior', '', '## Traceability', '', '```json dotdotgod',
  JSON.stringify({ kind, implementedBy: [], verifiedBy: [], relatedDocs, designDecisions: [] }, null, 2), '```', '',
].join('\n');
const has = (report, code, file) => report.errors.some(error => error.code === code && error.file === file);

function workspace(t, name) {
  const { root, home, base, fixture } = createFixture(t, name);
  const put = (path, content) => {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  };
  const run = (command, ...flags) => {
    const result = spawnSync(process.execPath, [bin, ...command, root, '--json', ...flags], {
      env: { ...process.env, HOME: home, XDG_CONFIG_HOME: join(home, 'config'), XDG_CACHE_HOME: join(home, 'cache') }, encoding: 'utf8',
    });
    assert.ok(result.stdout, result.stderr || String(result.error));
    const report = JSON.parse(result.stdout);
    assert.equal(result.status, report.ok ? 0 : 1, result.stderr || result.stdout);
    return report;
  };
  put('.gitignore', `${requiredGitignoreEntries(readMemoryConfig(root)).join('\n')}\n`);
  return { root, base, fixture, put, bytes: path => readFileSync(join(root, path)),
    validate: (...flags) => run(['validate'], ...flags), trace: flag => run(['traceability', 'links'], flag) };
}

for (const name of ['M1', 'M2']) {
  test(`${name}: strict naming, budgets, README indexes and spec traceability`, t => {
    const { fixture, put, validate } = workspace(t, name);
    const { documentationRoot: docs } = fixture;
    put(`${docs}/Bad_Dir/bad.md`, '# Bad\n'.repeat(210));
    put(`${docs}/Bad_Dir/ANOTHER.md`, '# Another\n');
    put(`${docs}/spec/API_1.md`, '# Example\n');
    put(`${docs}/spec/API_2.md`, '# Example\n');
    put('README.md', '[not selected](MISSING.md)\n');
    const report = validate();
    assert.ok(has(report, 'DIR_NAMING', `${docs}/Bad_Dir`));
    assert.ok(has(report, 'FILE_NAMING', `${docs}/Bad_Dir/bad.md`));
    assert.ok(has(report, 'FILE_TOO_LONG', `${docs}/Bad_Dir/bad.md`));
    assert.ok(has(report, 'MISSING_README', `${docs}/Bad_Dir`));
    assert.ok(has(report, 'TRACEABILITY_MISSING', `${docs}/spec/FEATURE.md`));
    assert.deepEqual(report.warnings.map(warning => [warning.code, warning.file]), [1, 2].map(n => ['FILE_NAMING_NUMBERED', `${docs}/spec/API_${n}.md`]));
    assert.ok(!report.errors.some(error => error.file === 'README.md'));
  });
}

test('M3: external Markdown gets Tier 1 even if the primary root is missing', t => {
  const { root, put, validate } = workspace(t, 'M3');
  rmSync(join(root, 'handbook'), { recursive: true });
  put('DESIGN.md', '# Large\n'.repeat(300));
  put('book/Bad_Dir/ch1.md', '# Chapter\n');
  put('book/Bad_Dir/ch2.md', '# Chapter\n');
  assert.deepEqual(validate().errors, []);
  put('book/Bad_Dir/ch2.md', '[broken](missing.md)\n');
  assert.deepEqual(validate().errors.map(error => [error.code, error.file]), [['BROKEN_LINK', 'book/Bad_Dir/ch2.md']]);
});

test('M4: broad Tier 1, strict managed subtrees only, and pruned local/safety directories', t => {
  const { put, validate, trace } = workspace(t, 'M4');
  put('README.md', '# General\n'.repeat(300));
  put('spec/GOOD_SPEC.md', spec());
  for (const dir of ['.git', '.dotdotgod', 'node_modules', 'build', '.github', 'plan']) put(`${dir}/Bad_Dir/bad.md`, '[broken](absent.md)\n');
  assert.equal(trace('--write').ok, true);
  assert.deepEqual(validate().errors, []);
  put('README.md', '[missing](absent.md)\n');
  put('DESIGN.md', '[local](plan/task/README.md)\n');
  put('spec/Bad_Dir/bad.md', '# Strict\n'.repeat(300));
  const report = validate();
  assert.ok(has(report, 'BROKEN_LINK', 'README.md'));
  assert.ok(has(report, 'SHARED_LOCAL_MEMORY_REFERENCE', 'DESIGN.md'));
  assert.ok(has(report, 'DIR_NAMING', 'spec/Bad_Dir'));
  assert.ok(has(report, 'FILE_NAMING', 'spec/Bad_Dir/bad.md'));
  assert.ok(has(report, 'FILE_TOO_LONG', 'spec/Bad_Dir/bad.md'));
  assert.ok(has(report, 'TRACEABILITY_MISSING', 'spec/Bad_Dir/bad.md'));
  assert.ok(report.errors.every(error => /^(?:README\.md|DESIGN\.md|spec\/)/.test(error.file)));
  put('archive/plan/Bad_Slug/NOTES.md', '# Archive\n');
  const local = validate('--include-local-memory');
  assert.ok(has(local, 'SLUG_NAMING', 'plan/Bad_Dir'));
  assert.ok(has(local, 'MISSING_README', 'archive/plan/Bad_Slug/README.md'));
});

test('link and anchor validation uses raw checked targets, including reference links', t => {
  const { put, validate } = workspace(t, 'filesystem');
  put('docs/README.md', [
    '# Inside', '[valid](../a/link_in/../README.md#inside)', '[bad anchor](#absent)',
    '[outside](../a/link_out/README.md#outside)', '[raw parent](../a/%6cink_out/../README.md)',
    '[dangling][ref]', '[ref]: ../a/dangling', '[loop](../a/loop)', '[excluded](secret.md)',
    '[absolute](/README.md)', '[drive](C:/README.md)',
  ].join('\n'));
  const report = validate();
  assert.deepEqual(report.errors.filter(error => error.code === 'BROKEN_ANCHOR').map(error => error.line), [3]);
  assert.deepEqual(report.errors.filter(error => error.code === 'BROKEN_LINK').map(error => error.line), [4, 5, 6, 8, 9, 10, 11]);
});

test('traceability check leaves bytes intact; write only updates selected, non-excluded Markdown', t => {
  const { root, base, fixture, put, bytes, validate, trace } = workspace(t, 'M3');
  const selected = ['DESIGN.md', 'handbook/plan/REQUIRED.md', 'other/SPEC.md'];
  const untouched = ['README.md', 'book/EXCLUDED.md', 'handbook/plan/PRIVATE.md', 'handbook/build/SKIPPED.md', '../OUTSIDE.md'];
  const policy = { required: ['handbook/plan/REQUIRED.md', 'other/SPEC.md'], exclude: ['book/EXCLUDED.md'] };
  put('dotdotgod.config.json', JSON.stringify({ ...fixture.config, traceability: policy }));
  for (const path of [...selected, ...untouched]) put(path, spec(['src/app.ts']));
  symlinkSync(join(base, 'OUTSIDE.md'), join(root, 'book/OUTSIDE.md'));
  symlinkSync('../DESIGN.md', join(root, 'book/ALIAS.md'));
  const before = Object.fromEntries([...selected, ...untouched].map(path => [path, bytes(path)]));
  const stale = trace('--check');
  assert.deepEqual(stale.files.map(item => item.file).sort(), selected);
  for (const [path, content] of Object.entries(before)) assert.deepEqual(bytes(path), content, path);
  const written = trace('--write');
  assert.equal(written.ok, true, JSON.stringify(written.errors));
  assert.deepEqual(written.files.map(item => item.file).sort(), selected);
  for (const path of selected) assert.match(bytes(path).toString(), /traceability-links:start/);
  for (const path of untouched) assert.deepEqual(bytes(path), before[path], path);
  assert.equal(trace('--check').ok, true);
  assert.equal(validate().ok, true);
});

test('traceability links relaxes kind only for optional blocks', t => {
  const { fixture, put, trace, validate } = workspace(t, 'M4');
  put('dotdotgod.config.json', JSON.stringify({ ...fixture.config, traceability: { required: ['arch/DESIGN.md'] } }));
  const optional = 'DESIGN.md';
  const required = 'arch/DESIGN.md';
  const content = spec(['AGENTS.md'], 'design');
  put(optional, content);
  assert.equal(trace('--write').ok, true);
  assert.equal(trace('--check').ok, true);

  put(required, content);
  for (const report of [trace('--check'), validate()]) {
    assert.deepEqual(report.errors.filter(error => error.code === 'TRACEABILITY_INVALID_KIND').map(error => error.file), [required]);
  }
  put(required, spec());
  for (const kind of ['  ', null]) {
    put(optional, spec([], kind));
    assert.ok(has(trace('--check'), 'TRACEABILITY_INVALID_KIND', optional));
  }
  put(optional, spec(['../outside.md', 'missing.md', 'plan/task/README.md'], 'design'));
  assert.deepEqual(trace('--check').errors.map(error => [error.code, error.file]), [
    ['TRACEABILITY_INVALID_PATH', optional],
    ['TRACEABILITY_MISSING_TARGET', optional],
    ['TRACEABILITY_LOCAL_MEMORY_TARGET', optional],
  ]);
});

test('unsafe traceability targets and multiply linked write targets are rejected', t => {
  const { root, base, put, bytes, validate, trace } = workspace(t, 'M3');
  put('../OUTSIDE.md', spec());
  symlinkSync(join(base, 'OUTSIDE.md'), join(root, 'book/ALIAS.md'));
  put('handbook/spec/FEATURE.md', spec(['book/ALIAS.md']));
  assert.ok(has(validate(), 'TRACEABILITY_INVALID_PATH', 'handbook/spec/FEATURE.md'));
  assert.ok(has(trace('--write'), 'TRACEABILITY_INVALID_PATH', 'handbook/spec/FEATURE.md'));
  put('handbook/spec/FEATURE.md', spec());
  linkSync(join(root, 'handbook/spec/FEATURE.md'), join(base, 'HARDLINK.md'));
  assert.ok(has(trace('--write'), 'TRACEABILITY_FILE_UNAVAILABLE', 'handbook/spec/FEATURE.md'));
  assert.deepEqual(bytes('../HARDLINK.md'), Buffer.from(spec()));
  assert.deepEqual(bytes('../OUTSIDE.md'), Buffer.from(spec()));
});

test('an internal alias alone cannot grant traceability write access', t => {
  const { root, put, bytes, trace } = workspace(t, 'M3');
  put('unmanaged/SPEC.md', spec());
  symlinkSync('../unmanaged/SPEC.md', join(root, 'book/ALIAS.md'));
  assert.deepEqual(trace('--check').files.map(item => item.file), ['unmanaged/SPEC.md']);
  assert.ok(has(trace('--write'), 'TRACEABILITY_FILE_UNAVAILABLE', 'unmanaged/SPEC.md'));
  assert.deepEqual(bytes('unmanaged/SPEC.md'), Buffer.from(spec()));
});

test('configured plan and archive routes drive slug checks and structured route errors', t => {
  const { put, validate } = workspace(t, 'M3');
  const areas = [
    { id: 'work', scope: 'local', freshness: 'fresh', role: 'active-task-intent', paths: ['work/active/**'] },
    { id: 'history', scope: 'local', freshness: 'stale', role: 'historical-memory-body', paths: ['history/**'] },
  ];
  const configure = () => put('dotdotgod.config.json', JSON.stringify({ documentation: { root: 'handbook' }, memory: { areas } }));
  configure();
  put('.gitignore', 'work/active\n/history\n.dotdotgod\n');
  put('work/active/Bad_Task/NOTES.md', '# Plan\n');
  put('history/report/Bad_Report/README.md', '# Archive\n');
  put('handbook/plan/ignored-slug/NOTES.md', '# Not the plan route\n');
  assert.deepEqual(validate().errors, []);
  const report = validate('--include-local-memory');
  assert.deepEqual(report.errors.map(error => [error.code, error.file]), [
    ['SLUG_NAMING', 'work/active/Bad_Task'], ['MISSING_README', 'work/active/Bad_Task/README.md'], ['SLUG_NAMING', 'history/report/Bad_Report'],
  ]);
  areas[0].paths.push('other-work/**');
  areas[1].paths.push('other-history/**');
  configure();
  for (const flags of [[], ['--include-local-memory']]) {
    assert.deepEqual(validate(...flags).errors.map(error => error.code), ['PLAN_DIRECTORY_UNAVAILABLE', 'ARCHIVE_DIRECTORY_UNAVAILABLE']);
  }
});
