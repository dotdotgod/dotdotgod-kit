import assert from 'node:assert/strict';
import fs, { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import ignore from 'ignore';
import { pathEligibility } from '../../src/storage/change-detector.mjs';

const config = { documentation: { root: 'docs' }, load: { documentationSummary: { exclude: [] } } };

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'dotdotgod-path-eligibility-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'docs/blocked'), { recursive: true });
  mkdirSync(join(root, 'docs/nested'), { recursive: true });
  return root;
}

test('path eligibility honors nested negation without reviving ignored ancestors or following symlinked rules', (t) => {
  const root = fixture(t);
  writeFileSync(join(root, '.gitignore'), '*.md\n/docs/blocked/\n');
  writeFileSync(join(root, 'docs/.gitignore'), '!keep.md\n');
  writeFileSync(join(root, 'docs/blocked/.gitignore'), '!keep.md\n');
  writeFileSync(join(root, 'nested-rules'), 'keep.md\n');
  symlinkSync(join(root, 'nested-rules'), join(root, 'docs/nested/.gitignore'));
  const eligible = pathEligibility(root, config, 'docs');
  assert.equal(eligible('docs/nested/keep.md', 'docs'), true);
  assert.equal(eligible('docs/nested/drop.md', 'docs'), false);
  assert.equal(eligible('docs/blocked', 'directory'), false);
  assert.equal(eligible('docs/blocked/keep.md', 'docs'), false);
});

test('path eligibility memoizes ancestor tests, existing rule reads, and missing rule stats', (t) => {
  const root = fixture(t);
  writeFileSync(join(root, '.gitignore'), '*.bak\n');
  const ignores = t.mock.method(Object.getPrototypeOf(ignore()), 'ignores');
  const testRule = t.mock.method(Object.getPrototypeOf(ignore()), 'test');
  const stat = t.mock.method(fs, 'lstatSync');
  const read = t.mock.method(fs, 'readFileSync');
  syncBuiltinESMExports();
  try {
    const eligible = pathEligibility(root, config, 'docs');
    assert.equal(eligible('docs/nested/first.md', 'docs'), true);
    assert.equal(eligible('docs/nested/second.md', 'docs'), true);
    const paths = (mock) => mock.mock.calls.map(({ arguments: [path] }) => path);
    assert.deepEqual(paths(ignores), ['docs/', 'docs/nested/']);
    assert.deepEqual(paths(testRule), ['docs/nested/first.md', 'docs/nested/second.md']);
    assert.deepEqual(paths(read), [join(root, '.gitignore')]);
    assert.deepEqual(paths(stat).filter((path) => path.endsWith('.gitignore')), [
      join(root, '.gitignore'), join(root, '.gitignore'), join(root, 'docs/.gitignore'), join(root, 'docs/nested/.gitignore'),
    ]);
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
});

test('path eligibility rejects an ignore policy changed during its read', (t) => {
  const root = fixture(t);
  const policy = join(root, '.gitignore');
  writeFileSync(policy, '*.md\n');
  const read = fs.readFileSync;
  t.mock.method(fs, 'readFileSync', (path, ...args) => {
    const source = read(path, ...args);
    if (path === policy) writeFileSync(policy, '!keep.md\n');
    return source;
  });
  syncBuiltinESMExports();
  try {
    const eligible = pathEligibility(root, config, 'docs');
    assert.throws(() => eligible('docs/keep.md', 'docs'), /Ignore policy changed during indexing\./);
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
});
