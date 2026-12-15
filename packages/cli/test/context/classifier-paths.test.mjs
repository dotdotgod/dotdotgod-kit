import assert from 'node:assert/strict';
import test from 'node:test';
import { classifierFocus, rankClassifierPaths, selectClassifierRefs } from '../../src/query/classifier-paths.mjs';

test('classifier path ranking counts distinct normalized overlaps and caps stable ties', () => {
  const ties = Array.from({ length: 17 }, (_, i) => `docs/ＡＵＴＨ-${i}.md`);
  const best = 'docs/auth-cache.md';
  assert.deepEqual(rankClassifierPaths('AUTH auth CACHE', ['docs/auth-auth.md', ...ties, best]),
    [best, 'docs/auth-auth.md', ...ties.slice(0, 14)]);
});

test('classifier references keep exact paths in probability order with stable ties and a three-path cap', () => {
  const paths = ['A.md', 'B.md', 'C.md', 'D.md', 'E.md'];
  const probabilities = { p0: 0.19, p1: 0.20, p2: 0.21, p3: 0.20, p4: 0.20 };
  assert.deepEqual(selectClassifierRefs(paths, { choice: 'p2', probabilities }), ['C.md', 'B.md', 'D.md']);
  assert.deepEqual(selectClassifierRefs(paths, { choice: 'none', probabilities }), []);
});

test('classifier focus discards generic and repeated terms and clips without splitting Unicode', () => {
  assert.equal(classifierFocus(['docs/README.md', 'docs/INDEX.md']), '');
  const words = Array.from({ length: 13 }, (_, i) => `term${i}`);
  assert.equal(classifierFocus(['docs/TERM0.md', `docs/${words.join('_')}.md`]), words.slice(0, 12).join(' '));
  const prefix = 'a'.repeat(119);
  assert.equal(classifierFocus([`docs/${prefix}𐐀.md`]), prefix);
});
