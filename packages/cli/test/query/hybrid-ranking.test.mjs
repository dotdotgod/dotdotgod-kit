import assert from 'node:assert/strict';
import test from 'node:test';
import { fuseCandidates } from '../../src/query/hybrid.mjs';

const doc = (id, path = `${id}.md`) => ({ id, path });

test('hybrid ranking uses the strongest channel and breaks rank ties with agreement', () => {
  const keyword = [doc('a'), { ...doc('weak'), keywordScore: 2 }];
  const vector = [doc('z'), { ...doc('weak'), vectorScore: 0.7 }];
  const results = fuseCandidates(keyword, vector, 3);
  assert.deepEqual(results.map(({ id }) => id), ['a', 'z', 'weak']);
  assert.deepEqual(results[2].retrieval, ['keyword', 'vector']);
  assert.equal(results[2].keywordScore, 2);
  assert.equal(results[2].vectorScore, 0.7);

  assert.deepEqual(fuseCandidates([doc('a'), doc('z')], [doc('z')], 2).map(({ id }) => id), ['z', 'a']);
});

test('fusion preserves exact symbols and keeps only the highest-ranked chunk per document', () => {
  const symbol = { id: 'symbol', path: 'file.mjs', kind: 'symbol', exactNameMatch: true };
  const other = { id: 'other', path: 'file.mjs', kind: 'symbol' };
  const keyword = [doc('first', 'guide.md'), other, symbol];
  const vector = [doc('second', 'guide.md'), doc('second', 'guide.md'), doc('z')];
  assert.deepEqual(fuseCandidates(keyword, vector, 3).map(({ id }) => id), ['symbol', 'first', 'other']);
  const vectorOnly = fuseCandidates([], vector, 3);
  assert.deepEqual(vectorOnly.map(({ id, score, retrieval }) => [id, score, retrieval]),
    [['second', 1 / 61, ['vector']], ['z', 1 / 62, ['vector']]]);
});
