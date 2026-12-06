import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { linkSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { test } from 'node:test';
import * as publicApi from '@dotdotgod/cli';
import { readMemoryConfig, resolveArchiveDirectory, resolveMemoryArea, resolvePlanDirectory, validateMemoryConfigData } from '@dotdotgod/cli/memory/config';
import * as paths from '@dotdotgod/cli/memory/paths';
import { cases, createFixture } from './fixtures/flexible-paths/workspace.mjs';

const { isCanonicalFileId, isValidDocumentationRoot, joinDocRoot, matchPathPattern, normalizeDocumentationRoot, normalizePathPattern, prepareContainedWrite, readContainedFile, recheckContainedWrite, resolveContainedPath } = paths;

test('public paths and route exports are shared, not adapter copies', () => {
  for (const [name, implementation] of Object.entries(paths)) assert.equal(publicApi[name], implementation, name);
  assert.equal(publicApi.resolvePlanDirectory, resolvePlanDirectory);
  assert.equal(publicApi.resolveArchiveDirectory, resolveArchiveDirectory);
});

for (const [name, oracle] of Object.entries(cases.matrix)) {
  test(`${name} derives canonical configuration and target IDs`, t => {
    const { root } = createFixture(t, name);
    const config = readMemoryConfig(root);
    assert.deepEqual(config.errors, []);
    assert.equal(config.documentation.root, oracle.documentationRoot);
    assert.equal(resolvePlanDirectory(config), oracle.planDirectory);
    assert.equal(resolveArchiveDirectory(config), oracle.archiveDirectory);
    assert.deepEqual(config.load.documentationSummary.exclude, [oracle.planDirectory, oracle.archiveDirectory]);
    assert.equal(resolveContainedPath(root, oracle.documentationRoot, { allowRoot: true }).canonicalId, oracle.documentationRoot);
    for (const path of oracle.sharedDocumentation) assert.equal(resolveContainedPath(root, path).canonicalId, path);
    const catchAll = config.areas.find(area => area.id === 'docs');
    assert.deepEqual(catchAll.paths, [oracle.documentationRoot === '.' ? '**/*.md' : joinDocRoot(oracle.documentationRoot, '**')]);
    assert.deepEqual(config.traceability.required, [joinDocRoot(oracle.documentationRoot, 'spec/**')]);
    if (name === 'M3') {
      for (const path of ['DESIGN.md', 'packages/app/NOTES.md', 'book/ch1.md']) assert.equal(resolveMemoryArea(path, config).id, 'external');
    }
    if (name === 'M4') {
      assert.deepEqual(config.areas.filter(area => area.paths.includes('README.md')).map(area => area.id), ['project-overview']);
      assert.equal(resolveMemoryArea('packages/app/ReadMe.MD', config).id, 'docs');
      assert.equal(resolveMemoryArea('src/CamelCase/index.ts', config), undefined);
    }
  });
}

test('portable root normalization and canonical file IDs are distinct', () => {
  for (const [raw, canonical] of cases.normalization) {
    assert.equal(normalizeDocumentationRoot(raw), canonical, JSON.stringify(raw));
    assert.equal(isValidDocumentationRoot(raw), canonical !== null, JSON.stringify(raw));
  }
  assert.equal(normalizeDocumentationRoot(), null);
  for (const path of ['README.md', 'src/app.ts', 'docs/Team Docs.md']) assert.ok(isCanonicalFileId(path));
  for (const path of ['', ' ', '.', './README.md', 'a/../README.md', 'a/./README.md', 'a//b', 'a/', 'a\\b', '/file', 'C:foo', 'a/\u202eb']) assert.equal(isCanonicalFileId(path), false, path);
  assert.equal(joinDocRoot('.', 'spec', 'FEATURE.md'), 'spec/FEATURE.md');
});

test('area patterns canonicalize supported forms and reject general globs', () => {
  for (const [raw, canonical, matching] of [
    ['a/../handbook/**', 'handbook/**', ['handbook', 'handbook/GUIDE.md']],
    ['**/./guide/README.md', '**/guide/README.md', ['guide/README.md', 'package/guide/README.md']],
    ['./**/*.md', '**/*.md', ['README.MD', 'docs/GUIDE.md']],
    ['./a//b/../c.md/', 'a/c.md', ['a/c.md', './a/c.md']],
  ]) {
    assert.equal(normalizePathPattern(raw), canonical, raw);
    for (const path of matching) assert.ok(matchPathPattern(path, raw), `${path}: ${raw}`);
  }
  for (const pattern of ['', '   ', '../foo/**', 'foo/../../bar', './**', './**/**', '**/../thing', '**/*', 'a/**/b', 'a?/b', 'a/[bc]', 'a/{b,c}', 'a/*/../b', '/foo', '\\foo', 'x\u202e']) {
    assert.equal(normalizePathPattern(pattern), null, pattern);
    assert.ok(!matchPathPattern('foo', pattern), pattern);
  }
  assert.ok(!matchPathPattern('handbookish/README.md', 'handbook/**'));
  assert.ok(!matchPathPattern('src/app.ts', '**/*.md'));
  assert.ok(!matchPathPattern('../README.md', '**/*.md'));
  const area = { scope: 'shared', freshness: 'fresh' };
  const errors = validateMemoryConfigData({ memory: { areas: [{ ...area, id: 'one', paths: ['a/../docs/**'] }, { ...area, id: 'two', paths: ['docs/**'] }] } });
  assert.ok(errors.some(error => error.code === 'MEMORY_CONFIG_OVERLAP'));
});

test('containment checks the actual path component by component', t => {
  const { root, fixture } = createFixture(t, 'filesystem');
  for (const { path, id, error, ancestor, isSymlink = false, ...options } of fixture.targets) {
    if (error) {
      assert.throws(() => resolveContainedPath(root, path, options), { code: error }, path);
      continue;
    }
    const resolved = resolveContainedPath(root, path, options);
    assert.equal(resolved.canonicalId, id, path);
    assert.equal(resolved.realTarget, join(resolved.realRoot, id), path);
    assert.equal(resolved.isSymlink, isSymlink, path);
    if (ancestor) {
      assert.equal(relative(resolved.realRoot, resolved.ancestor), ancestor, path);
      assert.equal(resolved.stat, null, path);
    } else assert.ok(resolved.stat, path);
  }
  symlinkSync(join(root, 'handbook/GUIDE.md'), join(root, 'docs/absolute.md'));
  assert.equal(resolveContainedPath(root, 'docs/absolute.md').canonicalId, 'handbook/GUIDE.md');
});

test('opted-in absolute paths retain raw segments and require a workspace component boundary', t => {
  const { root, base } = createFixture(t, 'filesystem');
  const options = { allowAbsolute: true };
  const { realRoot } = resolveContainedPath(root, '.', { allowRoot: true });
  for (const prefix of new Set([root, realRoot])) {
    const path = `${prefix}${sep}docs${sep}..${sep}README.md`;
    assert.throws(() => resolveContainedPath(root, path), { code: 'INVALID_PATH' });
    assert.equal(resolveContainedPath(root, path, options).canonicalId, 'README.md');
    assert.equal(resolveContainedPath(root, prefix, { ...options, allowRoot: true }).canonicalId, '.');
    assert.throws(() => resolveContainedPath(root, prefix, options), { code: 'INVALID_PATH' });
    assert.throws(() => resolveContainedPath(root, `${prefix}-sibling${sep}README.md`, options), { code: 'PATH_OUTSIDE_WORKSPACE' });
    assert.throws(() => resolveContainedPath(root, `${prefix}${sep}a${sep}link_out${sep}..${sep}README.md`, options), { code: 'PATH_OUTSIDE_WORKSPACE' });
    assert.throws(() => resolveContainedPath(root, `${prefix}${sep}\u202eREADME.md`, options), { code: 'INVALID_PATH' });
  }
  assert.throws(() => resolveContainedPath(root, join(base, 'outside/README.md'), options), { code: 'PATH_OUTSIDE_WORKSPACE' });
});

test('pure containment opts out of exclusions without relaxing filesystem boundaries', t => {
  const { root } = createFixture(t, 'filesystem');
  for (const [path, id] of [['dist/OUTPUT.md', 'dist/OUTPUT.md'], ['docs/excluded.md', 'dist/OUTPUT.md'], ['docs/secret.md', '.env.local']]) {
    assert.throws(() => resolveContainedPath(root, path), { code: 'PATH_EXCLUDED' });
    assert.equal(resolveContainedPath(root, path, { checkExcluded: false }).canonicalId, id);
  }
  for (const [path, code] of [['a/link_out/../README.md', 'PATH_OUTSIDE_WORKSPACE'], ['a/dangling', 'PATH_DANGLING_SYMLINK'], ['a/loop', 'ELOOP']]) {
    assert.throws(() => resolveContainedPath(root, path, { checkExcluded: false }), { code });
  }
  assert.throws(() => resolveContainedPath(root, 'docs/excluded.md', { checkExcluded: false, noSymlinks: true }), { code: 'PATH_SYMLINK' });
});

test('safe reads use the verified regular-file identity, even for an internal alias', t => {
  const { root, home } = createFixture(t, 'filesystem');
  assert.equal(readContainedFile(root, 'docs/alias.md', 'utf8'), '# Fixture: handbook/GUIDE.md\n');
  assert.ok(Buffer.isBuffer(readContainedFile(root, 'README.md')));
  for (const [path, code] of [['docs', 'PATH_NOT_FILE'], ['docs/secret.md', 'PATH_EXCLUDED'], ['a/dangling', 'PATH_DANGLING_SYMLINK'], ['a/link_out/README.md', 'PATH_OUTSIDE_WORKSPACE']]) {
    assert.throws(() => readContainedFile(root, path), { code });
  }
  const fifo = join(root, 'docs/pipe');
  execFileSync('mkfifo', [fifo], { env: { ...process.env, HOME: home } });
  assert.throws(() => readContainedFile(root, 'docs/pipe'), { code: 'PATH_NOT_FILE' });
  assert.throws(() => prepareContainedWrite(root, 'docs/pipe'), { code: 'PATH_NOT_WRITABLE_FILE' });
});

test('write preconditions reject symlinks, hard links and changed identities', t => {
  const { root } = createFixture(t, 'filesystem');
  for (const path of ['docs/alias.md', 'a/link_in/NEW.md', 'a/link_in/../README.md', 'a/dangling']) {
    assert.throws(() => prepareContainedWrite(root, path), { code: 'PATH_SYMLINK' });
  }
  assert.throws(() => prepareContainedWrite(root, 'docs'), { code: 'PATH_NOT_WRITABLE_FILE' });
  const missing = prepareContainedWrite(root, 'docs/NEW.md');
  assert.equal(recheckContainedWrite(root, 'docs/NEW.md', missing).stat, null);
  writeFileSync(join(root, 'docs/NEW.md'), '# Newly created\n');
  assert.throws(() => recheckContainedWrite(root, 'docs/NEW.md', missing), { code: 'PATH_CHANGED' });
  const existing = prepareContainedWrite(root, 'docs/NEW.md');
  linkSync(join(root, 'docs/NEW.md'), join(root, 'docs/SECOND.md'));
  assert.throws(() => recheckContainedWrite(root, 'docs/NEW.md', existing), { code: 'PATH_NOT_WRITABLE_FILE' });
  renameSync(join(root, 'docs/NEW.md'), join(root, 'docs/ORIGINAL.md'));
  writeFileSync(join(root, 'docs/NEW.md'), '# Replacement\n');
  assert.throws(() => recheckContainedWrite(root, 'docs/NEW.md', existing), { code: 'PATH_CHANGED' });
  const ancestor = prepareContainedWrite(root, 'docs/sub/new/TASK.md');
  renameSync(join(root, 'docs/sub'), join(root, 'docs/original'));
  symlinkSync('original', join(root, 'docs/sub'));
  assert.throws(() => recheckContainedWrite(root, 'docs/sub/new/TASK.md', ancestor), { code: 'PATH_SYMLINK' });
});

test('configuration retains the paths needed for real containment before cancellation', t => {
  const { root } = createFixture(t, 'filesystem');
  const config = data => {
    writeFileSync(join(root, 'dotdotgod.config.json'), JSON.stringify(data));
    return readMemoryConfig(root);
  };
  const rawRoot = 'a/link_out/../docs';
  const defaults = config({ documentation: { root: rawRoot } });
  assert.equal(defaults.documentation.root, 'a/docs');
  assert.equal(defaults.documentation.rawRoot, rawRoot);
  assert.throws(() => resolveContainedPath(root, defaults.documentation.rawRoot, { mustExist: false }), { code: 'PATH_OUTSIDE_WORKSPACE' });
  assert.throws(() => prepareContainedWrite(root, `${resolvePlanDirectory(defaults, { raw: true })}/TASK.md`), { code: 'PATH_SYMLINK' });
  const explicit = config({ memory: { areas: [{ id: 'plans', role: 'active-task-intent', scope: 'local', freshness: 'fresh', paths: ['a/link_out/../plan/**'] }] } });
  assert.deepEqual(explicit.areas[0].paths, ['a/plan/**']);
  assert.deepEqual(explicit.areas[0].rawPaths, ['a/link_out/../plan/**']);
  assert.equal(resolvePlanDirectory(explicit), 'a/plan');
  assert.throws(() => prepareContainedWrite(root, `${resolvePlanDirectory(explicit, { raw: true })}/TASK.md`), { code: 'PATH_SYMLINK' });
});

test('only an absent plan role can fall back; load preserves an explicit empty exclude', t => {
  const { root } = createFixture(t, 'M4');
  const configured = (areas, load = {}) => {
    writeFileSync(join(root, 'dotdotgod.config.json'), JSON.stringify({ documentation: { root: '.' }, memory: { areas }, load }));
    return readMemoryConfig(root);
  };
  const area = { id: 'plan-custom', role: 'active-task-intent', scope: 'local', freshness: 'fresh' };
  for (const paths of [[], {}, '', [''], ['.'], ['./**'], ['plans/..'], ['../plans/**'], ['**/plan'], ['.git/plans/**'], ['node_modules/plans'], ['.dotdotgod'], ['plan/**', 'elsewhere/**']]) {
    assert.throws(() => resolvePlanDirectory(configured([{ ...area, paths }])), { code: 'PLAN_DIRECTORY_UNAVAILABLE' }, JSON.stringify(paths));
  }
  const working = { ...area, paths: ['a/../custom/plans/**'] };
  const archive = { ...area, id: 'history', role: 'historical-memory-map', paths: ['history/README.md'] };
  assert.equal(resolvePlanDirectory(configured([])), 'plan');
  assert.equal(resolvePlanDirectory(configured([archive])), 'plan');
  assert.equal(resolvePlanDirectory(configured([{ ...working, paths: ['custom/plans'] }])), 'custom/plans');
  const roles = configured([working, archive]);
  assert.equal(resolvePlanDirectory(roles), 'custom/plans');
  assert.equal(resolveArchiveDirectory(roles), 'history');
  assert.deepEqual(roles.load.documentationSummary.exclude, ['custom/plans', 'history']);
  assert.deepEqual(configured([working], { documentationSummary: { exclude: [] } }).load.documentationSummary.exclude, []);
  const ambiguous = [{ ...area, paths: ['plan/**', 'elsewhere/**'] }, { ...archive, paths: ['**/README.md'] }];
  const unavailable = configured(ambiguous);
  assert.deepEqual(unavailable.errors, []);
  assert.throws(() => resolvePlanDirectory(unavailable), { code: 'PLAN_DIRECTORY_UNAVAILABLE' });
  assert.throws(() => resolveArchiveDirectory(unavailable), { code: 'ARCHIVE_DIRECTORY_UNAVAILABLE' });
  assert.deepEqual(unavailable.load.documentationSummary.exclude, ['plan', 'archive']);
  assert.deepEqual(configured(ambiguous, { documentationSummary: { exclude: [] } }).load.documentationSummary.exclude, []);
});
