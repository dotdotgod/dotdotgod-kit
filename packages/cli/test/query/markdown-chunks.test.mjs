import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { chunkMarkdown, collectDocumentationChunks, collectDocumentationMarkdown } from '../../src/core.mjs';

test('documentation collection honors the root override and produces the same chunks as pure text processing', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'dotdotgod-markdown-chunks-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'handbook'));
  const path = 'handbook/README.md';
  const source = '# Handbook\n\n## Setup\n\nRead this first.\n';
  writeFileSync(join(root, path), source);
  writeFileSync(join(root, 'handbook/IGNORED.md'), '# Ignore this\n');

  assert.deepEqual(collectDocumentationMarkdown(root, ['handbook/IGNORED.md'], 'handbook'), [path]);
  const chunks = collectDocumentationChunks(root, ['handbook/IGNORED.md'], 'handbook');
  assert.deepEqual(chunks, chunkMarkdown(path, source));
  assert.equal(chunks[1].heading, 'Handbook > Setup');
});
