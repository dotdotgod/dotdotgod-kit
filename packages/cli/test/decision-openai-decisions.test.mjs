import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyDecisionState } from '../src/decision/transport.mjs';

const profile = { provider: 'openai-decisions', model: 'fixture-model', timeoutMs: 1000 };
const state = { text: '무엇을 검토할까요?' };
const questions = {
  intent: { type: 'choice', instructions: 'Choose', criteria: { yes: 'Approval', no: '' } },
  accepted: { type: 'bool', instructions: 'Accepted?', criteria: { true: 'Approval', false: 'No approval' } },
};
const classify = (options = {}) => classifyDecisionState({ profile, state, questions, ...options });
const choice = {
  name: 'intent', type: 'choice', choice: 'yes', confidence: 0.2,
  probabilities: [{ value: 'no', probability: 0.4 }, { value: 'yes', probability: 0.6 }],
};
const predicate = { name: 'accepted', type: 'predicate', probability: 0.75 };

test('OpenAI Decisions sends the Pi wire format to the default or configured endpoint', async t => {
  const apiKeyEnv = 'DDG_TEST_OPENAI_DECISIONS_FIXTURE';
  const previous = process.env[apiKeyEnv];
  process.env[apiKeyEnv] = 'synthetic-fixture';
  t.after(() => { if (previous === undefined) delete process.env[apiKeyEnv]; else process.env[apiKeyEnv] = previous; });
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ answers: [
    predicate, { name: 'unused', type: 'refusal' },
    { ...choice, probabilities: [...choice.probabilities, { value: 'unused', probability: 1 }] },
  ] }));
  const expected = {
    intent: { type: 'choice', choice: 'yes', probabilities: { yes: 0.6, no: 0.4 }, confidence: 0.2 },
    accepted: { type: 'bool', probability: 0.75 },
  };
  assert.deepEqual(await classify(), expected);
  assert.equal(fetch.mock.calls[0].arguments[0], 'https://api.openai.com/v1/decisions');
  const baseUrl = 'https://example.test/custom/v1';
  assert.deepEqual(await classify({ profile: { ...profile, baseUrl, apiKeyEnv } }), expected);
  const [url, options] = fetch.mock.calls[1].arguments;
  assert.equal(url, baseUrl + '/decisions');
  assert.equal(options.method, 'POST');
  assert.equal(options.redirect, 'error');
  assert.equal(options.headers.authorization, 'Bearer synthetic-fixture');
  assert.deepEqual(JSON.parse(options.body), {
    model: profile.model, input: JSON.stringify(state), questions: [
      { name: 'intent', type: 'choice', instructions: 'Choose', choices: [{ value: 'yes', description: 'Approval' }, { value: 'no' }] },
      { name: 'accepted', type: 'predicate', instructions: 'Accepted?\n\nTrue means: Approval\nFalse means: No approval' },
    ],
  });
});

test('OpenAI Decisions rejects malformed, missing, duplicate, refused and inconsistent answers', async t => {
  let answers;
  t.mock.method(globalThis, 'fetch', async () => Response.json({ answers }));
  for (answers of [
    { intent: choice, accepted: predicate }, [choice], [predicate], [choice, predicate, predicate],
    [choice, { ...predicate, type: 'bool' }], [choice, { ...predicate, probability: -0.1 }],
    ...[
      { type: 'refusal', reason: 'provider data' }, { choice: 'other' }, { choice: 'no' },
      { confidence: undefined }, { confidence: 1.1 },
      ...[{}, [null], [choice.probabilities[0]], [...choice.probabilities, choice.probabilities[1]],
        [choice.probabilities[0], { value: 'yes', probability: '0.6' }],
        [choice.probabilities[0], { value: 'yes', probability: 1.1 }]].map(probabilities => ({ probabilities })),
    ].map(patch => [{ ...choice, ...patch }, predicate]),
  ]) await assert.rejects(classify(), /^Error: response_invalid$/);
});

test('OpenAI Decisions inherits HTTP failure, size and cancellation safeguards', async t => {
  let reply = async () => new Response('provider data', { status: 401 });
  const fetch = t.mock.method(globalThis, 'fetch', async () => reply());
  await assert.rejects(classify(), /^Error: request_failed$/);
  assert.equal(fetch.mock.callCount(), 1);
  reply = async () => new Response(new Uint8Array(65537));
  await assert.rejects(classify(), /^Error: response_invalid$/);
  await assert.rejects(classify({ signal: AbortSignal.abort('provider data') }), /^Error: request_timeout$/);
  assert.equal(fetch.mock.callCount(), 2);
});
