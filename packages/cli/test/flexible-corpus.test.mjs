import assert from 'node:assert/strict';
import { mkdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { readMemoryConfig } from '../src/memory/config.mjs';
import { discoverManagedMarkdown, isManagedDocPath, resolveManagedMarkdown } from '../src/memory/corpus.mjs';
import { buildDecisionDocsMap, buildDocumentationMap } from '../src/memory/documentation-map.mjs';
import { cases, createFixture } from './fixtures/flexible-paths/workspace.mjs';

function put(root, path, content = '# Markdown\n') {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
}

function configure(root, config) {
  put(root, 'dotdotgod.config.json', JSON.stringify(config));
  const effective = readMemoryConfig(root);
  assert.deepEqual(effective.errors, []);
  return effective;
}

function ids(entries) {
  return [...entries].map(entry => entry.canonicalId).sort();
}

for (const name of Object.keys(cases.matrix)) {
  test(`${name}: map, membership, scope and validation tiers agree`, t => {
    const { root, fixture } = createFixture(t, name);
    const config = readMemoryConfig(root);
    const directories = [];
    const entries = [...discoverManagedMarkdown(root, config, { includeLocal: false, onDirectory: entry => directories.push(entry) })];
    assert.deepEqual(ids(entries), fixture.sharedDocumentation);
    assert.deepEqual(ids(entries.filter(entry => entry.tier === 2)), fixture.strictDocumentation);
    const all = [...discoverManagedMarkdown(root, config)];
    for (const path of fixture.files) assert.equal(isManagedDocPath(path, config), all.some(entry => entry.canonicalId === path), path);
    assert.ok(directories.every(({ canonicalId }) => canonicalId === '.' || (
      !canonicalId.startsWith('.') && ![fixture.planDirectory, fixture.archiveDirectory].some(dir => canonicalId === dir || canonicalId.startsWith(`${dir}/`)))));
    assert.equal(buildDocumentationMap(root).documentationRoot, fixture.documentationRoot);
    assert.deepEqual(buildDocumentationMap(root).paths, fixture.sharedDocumentation);
    const decisionPaths = fixture.sharedDocumentation.filter(path => name !== 'M4' || path.split('/').length <= 2);
    assert.deepEqual(buildDecisionDocsMap(root).paths, decisionPaths);
    if (name === 'M1') {
      assert.equal(buildDocumentationMap(root).tree, 'docs/\n  - README.md\n  - spec/\n    - FEATURE.md');
      assert.equal(all.find(entry => entry.canonicalId === 'docs/plan/task/README.md').area.id, 'active-plan');
    }
    if (name === 'M2') assert.equal(entries.find(entry => entry.canonicalId === 'docs/team/GUIDE.md').area.id, 'docs');
    if (name === 'M3') {
      assert.equal(buildDocumentationMap(root).tree, 'handbook/\n  - README.md\n  - guide/\n    - API.md\n- DESIGN.md\n- book/\n  - ch1.md\n- packages/\n  - app/\n    - NOTES.md');
      assert.equal(entries.find(entry => entry.canonicalId === 'DESIGN.md').tier, 1);
    }
    if (name === 'M4') {
      assert.match(buildDocumentationMap(root, { depth: 1 }).tree, /^\.\/\n  - AGENTS\.md[\s\S]*?- packages\/\n    - … 2 directories, 2 Markdown files$/m);
      assert.equal(entries.find(entry => entry.canonicalId === 'spec/GOOD_SPEC.md').tier, 2);
      assert.equal(directories.find(entry => entry.canonicalId === 'src/CamelCase').tier, 1);
    }
  });
}

test('missing primary still serves external paths, but plain missing docs preserves its legacy result', t => {
  const { root } = createFixture(t, 'M3');
  rmSync(join(root, 'handbook'), { recursive: true });
  const paths = ['DESIGN.md', 'book/ch1.md', 'packages/app/NOTES.md'];
  assert.deepEqual(buildDocumentationMap(root).paths, paths);
  assert.deepEqual(buildDecisionDocsMap(root).paths, paths);
  assert.match(buildDocumentationMap(root).tree, /^- handbook\/: missing\n- DESIGN.md/);
  configure(root, {});
  assert.equal(buildDocumentationMap(root).tree, '- docs/: missing');
  assert.equal(buildDecisionDocsMap(root).ok, false);
});

test('raw primary paths distinguish missing targets from unsafe ancestors and non-directories', t => {
  const { root } = createFixture(t, 'filesystem');
  for (const [path, ok] of [['a/../docs', true], ['./docs/sub/..', true], ['docs/..', true], ['a/link_out/../docs', false], ['a/dangling/../docs', false], ['a/link_in/../docs', false], ['README.md', false]]) {
    configure(root, { documentation: { root: path } });
    assert.equal(buildDocumentationMap(root).ok, ok, path);
    assert.equal(buildDecisionDocsMap(root).ok, ok, path);
  }
  configure(root, { documentation: { root: 'missing/../docs' } });
  assert.deepEqual(buildDocumentationMap(root).paths, []);
});

test('dot opt-in is limited to a concrete safe root or area path; external roots verify raw spelling', t => {
  const { root } = createFixture(t, 'filesystem');
  for (const path of ['.handbook/GUIDE.md', '.handbook/.draft/PRIVATE.md', '.github/workflows/GUIDE.md', '.github/PRIVATE.md', '.extra/NOTES.MD', '.git/PUBLIC.md', 'handbook/sub/README.md']) put(root, path);
  symlinkSync('../.github/PRIVATE.md', join(root, '.handbook/ALIAS.md'));
  const config = configure(root, {
    documentation: { root: '.handbook' },
    memory: { areas: [{ id: 'external', paths: ['.github/workflows/**', './.extra/NOTES.MD', '.git/**', 'a/link_out/../handbook/**', 'a/link_out/../README.md', 'a/link_out/../.github/PRIVATE.md'], scope: 'shared', freshness: 'fresh' }] },
  });
  assert.deepEqual(ids(discoverManagedMarkdown(root, config)), ['.extra/NOTES.MD', '.github/workflows/GUIDE.md', '.handbook/GUIDE.md']);
  assert.equal(resolveManagedMarkdown(root, '.extra/NOTES.MD', config).rawPath, './.extra/NOTES.MD');
  assert.deepEqual(buildDecisionDocsMap(root).paths, ['.extra/NOTES.MD', '.github/workflows/GUIDE.md', '.handbook/GUIDE.md']);
  assert.equal(resolveManagedMarkdown(root, 'handbook/GUIDE.md', config), null);
});

test('canonical aliases deduplicate, but neither spelling can bypass safety, scope or load exclusions', t => {
  const { root } = createFixture(t, 'filesystem');
  symlinkSync('../handbook/GUIDE.md', join(root, 'docs/SECOND.md'));
  symlinkSync('../../outside/README.md', join(root, 'docs/OUTSIDE.md'));
  symlinkSync('../handbook', join(root, 'docs/subdir'));
  symlinkSync('subdir/GUIDE.md', join(root, 'docs/DIR_ALIAS.md'));
  symlinkSync('MISSING.md', join(root, 'docs/DANGLING.md'));
  symlinkSync('LOOP.md', join(root, 'docs/LOOP.md'));
  put(root, 'docs/plan/PRIVATE.md');
  symlinkSync('plan/PRIVATE.md', join(root, 'docs/PLAN_ALIAS.md'));
  const config = readMemoryConfig(root);
  assert.deepEqual(buildDocumentationMap(root).paths, ['docs/README.md', 'handbook/GUIDE.md']);
  const aliased = resolveManagedMarkdown(root, 'docs/alias.md', config);
  assert.equal(aliased.canonicalId, 'handbook/GUIDE.md');
  assert.equal(aliased.logicalPath, 'docs/alias.md');
  assert.equal(aliased.isSymlink, true);
  assert.equal(aliased.tier, 1);
  assert.equal(resolveManagedMarkdown(root, 'docs/DIR_ALIAS.md', config)?.canonicalId, 'handbook/GUIDE.md');
  assert.equal(resolveManagedMarkdown(root, 'docs/subdir/GUIDE.md', config), null);
  assert.deepEqual(buildDecisionDocsMap(root).paths, ['docs/README.md', 'handbook/GUIDE.md']);
  configure(root, { load: { documentationSummary: { exclude: ['handbook'] } } });
  assert.deepEqual(buildDocumentationMap(root).paths, ['docs/README.md', 'docs/plan/PRIVATE.md']);
  renameSync(join(root, 'handbook/GUIDE.md'), join(root, 'handbook/RETIRED.md'));
  assert.deepEqual(buildDecisionDocsMap(root).paths, ['docs/README.md']);
});

test('local and excluded subtrees are pruned before directory metadata; required traceability can reach eligible local files', t => {
  const { root } = createFixture(t, 'M4');
  for (const path of ['drafts/BadCase/TASK.md', 'history/TASK.md', 'spec/Excluded/README.md', 'node_modules/BadCase/TASK.md']) put(root, path);
  symlinkSync('drafts/BadCase/TASK.md', join(root, 'PUBLIC_ALIAS.md'));
  const area = (id, paths, role, extra = {}) => ({ id, paths, role, scope: 'local', freshness: 'fresh', ...extra });
  const config = configure(root, {
    documentation: { root: '.' },
    memory: { areas: [area('plans', ['drafts/**'], 'active-task-intent'), area('history', ['history/**'], 'historical-memory-body'), area('spec', ['spec/**'], 'behavior-truth', { scope: 'shared', excludePaths: ['spec/Excluded/**'] })] },
    traceability: { required: ['**/TASK.md'], exclude: ['history/**'] },
  });
  const visits = [];
  const shared = ids(discoverManagedMarkdown(root, config, { includeLocal: false, onDirectory: entry => visits.push(entry) }));
  assert.ok(visits.every(({ canonicalId }) => !/^(?:drafts|history|node_modules)(?:\/|$)/.test(canonicalId)));
  assert.equal(visits.find(({ canonicalId }) => canonicalId === 'spec/Excluded').tier, 1);
  assert.ok(!shared.includes('drafts/BadCase/TASK.md'));
  assert.deepEqual(ids(discoverManagedMarkdown(root, config, { includeLocal: false, includeRequiredTraceability: true })).filter(path => path.endsWith('/TASK.md')), ['drafts/BadCase/TASK.md']);
  assert.ok(!buildDecisionDocsMap(root).paths.includes('drafts/BadCase/TASK.md'));
});

test('decision map bounds paths and tree by UTF-8 bytes, count and depth without changing ordinary map counts', t => {
  const { root } = createFixture(t, 'M1');
  for (let i = 110; i >= 0; i--) put(root, `docs/X${String(i).padStart(3, '0')}.md`);
  put(root, 'docs/spec/deep/DETAIL.md');
  const capped = buildDecisionDocsMap(root);
  assert.equal(capped.paths.length, 100);
  assert.deepEqual(capped, buildDecisionDocsMap(root));
  assert.match(buildDocumentationMap(root, { depth: 1 }).tree, /spec\/\n    - … 1 directory, 2 Markdown files/);
  const { root: wide } = createFixture(t, 'M1');
  for (let i = 0; i < 50; i++) put(wide, `docs/spec/${'한'.repeat(65)}-${i}.md`);
  const map = buildDecisionDocsMap(wide);
  assert.ok(map.paths.length > 2 && map.paths.length < 50);
  assert.ok(Buffer.byteLength(map.paths.join('\n')) <= 4096);
  assert.ok(Buffer.byteLength(map.tree) <= 4096);
});
