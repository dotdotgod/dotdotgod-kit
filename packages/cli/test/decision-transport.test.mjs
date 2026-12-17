import assert from 'node:assert/strict';
import test from 'node:test';
import { buildDecisionPromptExcerpt, classifyDecisionState, completeDecisionPrompt, parseJsonFence } from '../src/decision/transport.mjs';

const messages = [{ role: 'user', content: 'fixture' }];
const responseSchema = { type: 'object', additionalProperties: false };
const profile = { provider: 'host', timeoutMs: 1000 };
const complete = options => completeDecisionPrompt({ profile, messages, responseSchema, ...options });

const questions = {
  intent: { type: 'choice', instructions: 'Choose', criteria: { yes: 'Yes', no: 'No' } },
  accepted: { type: 'bool', instructions: 'Accepted?', criteria: { true: 'Yes', false: 'No' } },
};
const state = { prompt: 'fixture' };
const classifier = { model: 'microsoft/example', timeoutMs: 1000 };
const choice = { type: 'choice', choice: 'yes', probabilities: { yes: 0.6, no: 0.4 }, confidence: 0.2 };
const wireAnswers = { intent: choice, accepted: { type: 'noul', noul: 0.75 } };
const hostAnswers = { intent: choice, accepted: { type: 'bool', probability: 0.75 } };

test('System One HTTP sends only the golden typed payload, refuses redirects, and bounds the response', async t => {
  const direct = (options = {}) => classifyDecisionState({
    state, questions, profile: { ...classifier, provider: 'system-one', apiKey: 'fixture-key' }, ...options,
  });
  let next = () => Response.json({ answers: { ...wireAnswers, unused: null } });
  const fetch = t.mock.method(globalThis, 'fetch', async () => next());
  assert.deepEqual(await direct(), hostAnswers);
  const [url, options] = fetch.mock.calls[0].arguments;
  assert.equal(url, 'https://openrouter.ai/api/v1/systemone');
  assert.equal(options.method, 'POST');
  assert.equal(options.redirect, 'error');
  assert.equal(options.headers.authorization, 'Bearer fixture-key');
  assert.deepEqual(JSON.parse(options.body), {
    model: classifier.model, state, questions: { ...questions, accepted: { ...questions.accepted, type: 'noul' } },
  });
  next = () => Promise.reject(new Error('Redirect refused: FIXTURE_SECRET'));
  await assert.rejects(direct(), /^Error: request_failed$/);
  assert.equal(fetch.mock.callCount(), 2);
  next = () => new Response('x'.repeat(65537));
  await assert.rejects(direct(), /^Error: response_invalid$/);
  next = () => new Response(Uint8Array.of(0xff));
  await assert.rejects(direct(), /^Error: response_invalid$/);
  next = () => new Response('```json\n{}\n```');
  await assert.rejects(direct(), /^Error: response_invalid$/);
  await assert.rejects(direct({ signal: AbortSignal.abort('FIXTURE_SECRET') }), /^Error: request_timeout$/);
  assert.equal(fetch.mock.callCount(), 5);
});

test('missing apiKeyEnv fails direct transports before fetch', async t => {
  const apiKeyEnv = 'DDG_TEST_MISSING_DECISION_API_KEY';
  const previous = process.env[apiKeyEnv];
  delete process.env[apiKeyEnv];
  if (previous !== undefined) t.after(() => { process.env[apiKeyEnv] = previous; });
  const fetch = t.mock.method(globalThis, 'fetch', async () => assert.fail('unexpected request'));
  for (const provider of ['system-one', 'openai-decisions']) {
    await assert.rejects(classifyDecisionState({
      profile: { ...classifier, provider, apiKeyEnv }, state, questions,
    }), /^Error: missing_api_key$/);
  }
  await assert.rejects(complete({
    profile: { ...classifier, provider: 'openai-compatible', apiKeyEnv },
  }), /^Error: missing_api_key$/);
  assert.equal(fetch.mock.callCount(), 0);
});

test('shared strict classifier validation rejects missing, invalid, and inconsistent answers on both transports', async t => {
  let wire;
  t.mock.method(globalThis, 'fetch', async () => Response.json({ answers: wire }));
  for (const provider of ['system-one', 'host-classifier']) {
    let mediated;
    const classify = () => classifyDecisionState({
      state, questions, profile: { ...classifier, provider },
      hostClassify: async input => {
        assert.deepEqual(input.questions, questions);
        assert.equal(input.state, state);
        return mediated;
      },
    });
    const answer = provider === 'system-one' ? wireAnswers : hostAnswers;
    for (const patch of [
      { intent: undefined }, { accepted: undefined }, { accepted: { type: 'bool', probability: 1.1 } },
      { accepted: { type: 'noul', noul: -0.1 } },
      { intent: { ...choice, choice: 'toString' } }, { intent: { ...choice, type: 'bool' } },
      ...[{ yes: 0.5 }, { yes: 0.5, no: 0.6 }, { yes: 1.1, no: 0.4 }, { yes: 0.6, no: -0.4 },
        { yes: 0.6, no: NaN }, { yes: 0.6, no: Infinity }, { yes: 0.6, no: '0.4' }]
        .map(probabilities => ({ intent: { ...choice, probabilities } })),
      ...[-0.1, 1.1, NaN, Infinity, '0.2', undefined].map(confidence => ({ intent: { ...choice, confidence } })),
    ]) {
      wire = mediated = { ...answer, ...patch };
      await assert.rejects(classify(), /^Error: response_invalid$/);
    }
    for (const no of [0.5, 0.5000000005]) {
      wire = mediated = { ...answer, intent: { ...choice, probabilities: { yes: 0.5, no, unoffered: 0.99 } } };
      assert.deepEqual((await classify()).intent.probabilities, { yes: 0.5, no });
    }
    wire = mediated = { ...answer, accepted: provider === 'system-one' ? hostAnswers.accepted : wireAnswers.accepted };
    await assert.rejects(classify(), /^Error: response_invalid$/);
  }
});

test('host classifiers have canonical errors and cannot outlast caller budget', async () => {
  const classify = (options = {}) => classifyDecisionState({
    state, questions, profile: { ...classifier, provider: 'host-classifier' }, ...options,
  });
  await assert.rejects(classify(), /^Error: provider_unsupported_on_host$/);
  await assert.rejects(classify({ hostClassify: () => { throw new Error('FIXTURE_SECRET'); } }), /^Error: request_failed$/);
  const keepAlive = setTimeout(() => {}, 1000);
  try {
    for (const deadline of [{ budgetMs: 10 }, { timeoutMs: 10 }]) {
      let signal;
      await assert.rejects(classify({ ...deadline, hostClassify: input => {
        signal = input.signal;
        return new Promise(() => {});
      } }), /^Error: request_timeout$/);
      assert.equal(signal.aborted, true);
    }
  } finally { clearTimeout(keepAlive); }
});

test('shares strict JSON and configurable redaction without changing the default bounds', () => {
  assert.deepEqual(parseJsonFence('```json\n{"pass":true}\n```'), { pass: true });
  for (const raw of [undefined, 'prefix {}', '```json\n```json\n{}\n```\n```']) assert.throws(() => parseJsonFence(raw), /response_invalid/);
  const raw = '/home/example token=ghp_example ' + 'a'.repeat(5000);
  assert.equal(buildDecisionPromptExcerpt(raw, { home: '/home/example' }).length, 2000);
  assert.equal(buildDecisionPromptExcerpt(raw, { home: '/home/example', maxRawChars: 50, maxChars: 18 }), '~ token=[redacted]');
});

test('HTTP decision providers use no redirects or retries and bound/decode streaming bytes', async t => {
  let next;
  const fetch = t.mock.method(globalThis, 'fetch', async () => next());
  for (const provider of ['ollama', 'openai-compatible']) {
    next = () => Response.json(provider === 'ollama' ? { message: { content: '{}' } } : { choices: [{ message: { content: '{}' } }] });
    assert.equal(await complete({ profile: { provider, model: 'model', timeoutMs: 1000 }, maxTokens: 120 }), '{}');
    const [url, options] = fetch.mock.calls.at(-1).arguments;
    const body = JSON.parse(options.body);
    assert.equal(options.redirect, 'error');
    assert.deepEqual(body.messages, messages);
    if (provider === 'ollama') {
      assert.match(url, /\/api\/chat$/);
      assert.deepEqual(body.format, responseSchema);
      assert.deepEqual(body.options, { temperature: 0, num_predict: 120 });
    } else {
      assert.match(url, /\/chat\/completions$/);
      assert.equal(body.temperature, 0);
      assert.equal(body.max_tokens, 120);
    }
  }
  const http = { profile: { provider: 'ollama', timeoutMs: 1000 } };
  next = () => Promise.reject(new TypeError('redirect rejected'));
  await assert.rejects(complete(http), /request_failed/);
  assert.equal(fetch.mock.calls.length, 3);
  next = () => new Response(new Uint8Array(65537));
  await assert.rejects(complete(http), /response_invalid/);
  next = () => new Response(Uint8Array.of(0xff));
  await assert.rejects(complete(http), /response_invalid/);
});

test('host completion honors explicit and caller deadlines even if completion ignores signal', async () => {
  const result = await complete({ maxTokens: 120, hostComplete: async request => {
    assert.equal(request.maxTokens, 120);
    assert.equal(request.temperature, 0);
    assert.equal(request.signal.aborted, false);
    return '{}';
  } });
  assert.equal(result, '{}');
  await assert.rejects(complete({}), /provider_unsupported_on_host/);
  await assert.rejects(complete({ hostComplete: async () => { throw Object.assign(new Error('secret'), { errorCode: 'host_auth_unavailable' }); } }), /^Error: host_auth_unavailable$/);
  await assert.rejects(complete({ hostComplete: async () => { throw Object.assign(new Error('secret'), { errorCode: 'response_invalid' }); } }), /^Error: response_invalid$/);
  await assert.rejects(complete({ hostComplete: async () => 'x'.repeat(65537) }), /response_invalid/);
  const keepAlive = setTimeout(() => {}, 1000);
  try {
    for (const deadline of [{ timeoutMs: 10 }, { budgetMs: 10 }, { signal: AbortSignal.abort() }]) {
      await assert.rejects(complete({ ...deadline, hostComplete: () => new Promise(() => {}) }), /request_timeout/);
    }
  } finally { clearTimeout(keepAlive); }
});
