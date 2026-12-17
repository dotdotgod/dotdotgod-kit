import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmbedder, withEmbeddingEnv } from '../../src/query/embedder.mjs';

test('shared embedder isolates concurrent credentials and never falls through to host env', async t => {
  const embed = await createEmbedder({ provider: 'openai', model: 'fixture', apiKeyEnv: 'PATH' });
  const seen = [];
  t.mock.method(globalThis, 'fetch', async (_, { headers }) => {
    seen.push(headers.authorization);
    return Response.json({ data: [{ embedding: [1, 0] }] });
  });
  await Promise.all(['one', 'two'].map(PATH => withEmbeddingEnv({ PATH }, async () => {
    await Promise.resolve();
    await embed(['sample']);
  })));
  await assert.rejects(withEmbeddingEnv({}, () => embed(['sample'])), /not set/);
  assert.deepEqual(seen, ['Bearer one', 'Bearer two']);
});
