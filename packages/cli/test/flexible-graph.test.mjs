import assert from 'node:assert/strict';
import { rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import style from '../src/graph-view/node-style.cjs';
import { exportTraceability } from '../src/graph-view/traceability.mjs';
import { createFixture } from './fixtures/flexible-paths/workspace.mjs';

const { describeNode } = style;
const pairs = graph => graph.edges.map(({ source, target, relation }) => [source, target, relation]);

function writeSpec(root, source, targets) {
  writeFileSync(join(root, source), '# Fixture spec\n\n```json dotdotgod\n' +
    JSON.stringify({ kind: 'spec', implementedBy: targets }) + '\n```\n');
}

test('workspace-root styling groups only Markdown by top-level directory', () => {
  for (const [path, group, label] of [
    ['README.md', 'root', 'README.md'], ['packages/app/notes.MD', 'packages', 'app/notes.MD'],
    ['spec/GOOD_SPEC.md', 'spec', 'GOOD_SPEC.md'], ['constructor/NOTES.md', 'constructor', 'NOTES.md'],
  ]) {
    const node = describeNode(path, '.');
    assert.equal(node.group, group);
    assert.equal(node.label, label);
    assert.match(node.color, /^#[a-f0-9]{6}$/);
  }
  for (const [path, root] of [['src/CamelCase/index.ts', '.'], ['packages/app/index.js', '.'], ['docs/team/demo.ts', 'docs/team']]) {
    assert.deepEqual(describeNode(path, root), { label: path, group: null, color: null });
  }
  assert.equal(describeNode('docs/team/spec/FEATURE.md', 'docs/team').group, 'spec');
  assert.equal(describeNode('docs/OUTSIDE.md', 'docs/team').group, null);
});

test('graph export resolves safe files and deduplicates canonical pairs', async (t) => {
  const { root } = createFixture(t, 'filesystem');
  const source = 'docs/README.md';
  symlinkSync('README.md', join(root, 'docs/self.md'));
  symlinkSync('../arch/DESIGN.md', join(root, 'docs/design.md'));
  writeSpec(root, source, ['handbook/GUIDE.md', 'docs/alias.md', './handbook/GUIDE.md',
    'src/app.ts', 'docs/code.md', 'docs/design.md', 'docs/self.md', 'a/link_out/README.md', 'a/returning/README.md',
    'a/dangling', 'a/loop', 'docs/secret.md', 'docs/excluded.md', '.', 'docs', 'docs/missing.md']);
  const expected = [[source, 'handbook/GUIDE.md', 'implemented_by'], [source, 'src/app.ts', 'implemented_by']];
  assert.deepEqual(pairs(await exportTraceability(root)), [...expected, [source, 'arch/DESIGN.md', 'implemented_by']]);

  // The alias still exists, but its target is no longer contained.
  rmSync(join(root, 'docs/design.md'));
  symlinkSync('../../outside/README.md', join(root, 'docs/design.md'));
  assert.deepEqual(pairs(await exportTraceability(root)), expected);
});

test('workspace-root export retains shared code edges and filters local paths before and after resolution', async (t) => {
  const { root } = createFixture(t, 'M4');
  const source = 'spec/GOOD_SPEC.md';
  const local = 'plan/task/README.md';
  symlinkSync(`../${local}`, join(root, 'spec/local-alias.md'));
  symlinkSync('../../packages/app/notes.md', join(root, 'plan/task/shared-alias.md'));
  writeSpec(root, source, ['src/CamelCase/index.ts', local, 'archive/plan/task/README.md',
    'spec/local-alias.md', 'plan/task/shared-alias.md', 'packages/app/plan/README.md']);
  writeSpec(root, local, [source]);
  const graph = await exportTraceability(root);
  assert.equal(graph.config.documentation.root, '.');
  assert.deepEqual(pairs(graph), [[source, 'src/CamelCase/index.ts', 'implemented_by'],
    [source, 'packages/app/plan/README.md', 'implemented_by']]);
});
