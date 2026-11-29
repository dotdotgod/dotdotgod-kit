import assert from 'node:assert/strict';
import test from 'node:test';
import { buildDecisionPromptExcerpt, completeDecisionPrompt, parseJsonFence } from '../src/decision/transport.mjs';

const messages = [{ role: 'user', content: 'fixture' }];
const responseSchema = { type: 'object', additionalProperties: false };
const profile = { provider: 'host', timeoutMs: 1000 };
const complete = options => completeDecisionPrompt({ profile, messages, responseSchema, ...options });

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
