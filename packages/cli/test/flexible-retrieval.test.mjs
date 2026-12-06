import assert from 'node:assert/strict';
import { readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import test from 'node:test';
import { buildVectorIndex, queryProject } from '../src/commands/query.mjs';
import { BackgroundIndexWorker } from '../src/context/index-worker.mjs';
import { readMemoryConfig } from '../src/memory/config.mjs';
import { docsPolicy } from '../src/storage/change-detector.mjs';
import { indexPath, openReadOnly } from '../src/storage/index-store.mjs';
import { createFixture } from './fixtures/flexible-paths/workspace.mjs';

const embed = async texts => texts.map(() => [1, 0]);
const paths = result => result.results.map(hit => hit.path).sort();
const prepared = { indexPolicy: 'prepared-only', scope: 'docs', embed };

for (const name of ['M3', 'M4']) test(`${name} cold, FTS and vector retrieval agree`, async (t) => {
  const { root, home, fixture } = createFixture(t, name);
  const expected = [...fixture.sharedDocumentation].sort();
  const code = fixture.files.find(path => path.endsWith('.ts'));
  writeFileSync(join(root, code), 'export function fixtureCode() { return 1; }');
  assert.deepEqual(paths(await queryProject(root, 'Fixture', { scope: 'shared', readOnly: true, home })), expected);
  assert.deepEqual(paths(await queryProject(root, 'fixtureCode', { scope: 'code', search: 'keyword', home })), [code]);
  await buildVectorIndex(root, { embed, home });
  for (const search of ['keyword', 'vector']) assert.deepEqual(paths(await queryProject(root, 'Fixture', { ...prepared, search, home })), expected);
  writeFileSync(join(root, expected[0]), '# Fixture updated\n');
  await buildVectorIndex(root, { embed, home });
  for (const search of ['keyword', 'vector']) assert.deepEqual(paths(await queryProject(root, 'Fixture', { ...prepared, search, home })), expected);
  assert.deepEqual(paths(await queryProject(root, 'fixtureCode', { ...prepared, scope: 'code', search: 'keyword', home })), [code]);
});

test('prepared shared query with no documentation root or index returns an empty result', async (t) => {
  const { root, home } = createFixture(t, 'filesystem');
  rmSync(join(root, 'docs'), { recursive: true });
  const result = await queryProject(root, 'Fixture', { ...prepared, scope: 'shared', home });
  assert.deepEqual(result.results, []);
  assert.match(result.warnings[0], /Documentation root "docs" is missing/);
});

test('external areas still work when the primary root is absent; prepared reads suppress removed areas', async (t) => {
  const { root, home, fixture } = createFixture(t, 'M3');
  renameSync(join(root, 'handbook'), join(root, 'moved'));
  await buildVectorIndex(root, { embed, home });
  const query = search => queryProject(root, 'Fixture', { ...prepared, search, home });
  const external = ['DESIGN.md', 'book/ch1.md', 'packages/app/NOTES.md'];
  for (const search of ['keyword', 'vector']) assert.deepEqual(paths(await query(search)), external);
  const config = structuredClone(fixture.config);
  config.memory.areas[0].paths.shift();
  writeFileSync(join(root, 'dotdotgod.config.json'), JSON.stringify(config));
  assert.deepEqual(paths(await query('hybrid')), external.slice(1));
});

test('prepared reads recheck the alias and both ignore paths without updating SQLite', async (t) => {
  const { root, home } = createFixture(t, 'filesystem');
  await buildVectorIndex(root, { embed, home });
  const query = search => queryProject(root, 'Fixture', { ...prepared, search, home });
  const alias = join(root, 'docs/alias.md');
  const canonical = 'handbook/GUIDE.md';
  const full = ['docs/README.md', canonical];
  for (const search of ['keyword', 'vector']) assert.deepEqual(paths(await query(search)), full);
  const before = readFileSync(indexPath(root));
  const reader = openReadOnly(root);
  try {
    const row = reader.file(canonical);
    assert.deepEqual([row.doc_origin, row.doc_raw, row.doc_symlink], ['docs/alias.md', 'docs/alias.md', 1]);
  } finally { reader.close(); }
  for (const ignored of ['docs/alias.md', canonical]) {
    writeFileSync(join(root, '.gitignore'), `${ignored}\n`);
    for (const search of ['keyword', 'vector']) assert.deepEqual(paths(await query(search)), ['docs/README.md']);
  }
  rmSync(join(root, '.gitignore'));
  for (const target of ['../../outside/README.md', '../.env.local', '../dist/OUTPUT.md', '../arch/DESIGN.md']) {
    rmSync(alias);
    symlinkSync(target, alias);
    for (const search of ['keyword', 'vector']) assert.deepEqual(paths(await query(search)), ['docs/README.md']);
  }
  assert.deepEqual(readFileSync(indexPath(root)), before);
  await queryProject(root, 'Fixture', { search: 'keyword', scope: 'docs', home });
  const refreshed = openReadOnly(root);
  try { assert.deepEqual(refreshed.files('doc').map(file => file.path), ['arch/DESIGN.md', 'docs/README.md']); }
  finally { refreshed.close(); }
});

test('worker publishes the same policy and canonical IDs and rescans on alias retarget', async (t) => {
  const { root, home, fixture } = createFixture(t, 'M3');
  writeFileSync(join(root, 'AGENTS.md'), '# Rules');
  writeFileSync(join(root, 'dotdotgod.config.json'), JSON.stringify({ ...fixture.config, indexing: { backgroundEmbeddings: false } }));
  const alias = join(root, 'handbook/alias.md');
  symlinkSync('../README.md', alias);
  const worker = new BackgroundIndexWorker(root, { home, tier1Ms: 0, watch: () => Object.assign(new EventEmitter(), { close() {} }) });
  t.mock.method(worker, 'scheduleTierOne', () => {});
  worker.start();
  try {
    assert.ok(worker.token);
    await worker.tick(worker.token);
    assert.equal(worker.store.meta('docs_policy'), docsPolicy(readMemoryConfig(root)));
    const files = () => worker.store.files('doc').map(file => file.path);
    assert.deepEqual(files(), [...fixture.sharedDocumentation, 'README.md'].sort());
    rmSync(alias);
    symlinkSync('../DESIGN.md', alias);
    worker.observe(worker.token, 'rename', 'handbook/alias.md');
    await worker.tick(worker.token);
    assert.deepEqual(files(), [...fixture.sharedDocumentation].sort());
  } finally { await worker.close(); }
});
