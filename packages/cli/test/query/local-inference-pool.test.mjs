import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync, watch, writeFileSync } from 'node:fs';
import { registerHooks, syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { closeLocalInferencePool, withEmbeddingOperation } from '../../src/query/embedder.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'dotdotgod-local-pool-'));
  const runtime = join(root, 'fake-transformers.mjs');
  writeFileSync(runtime, `
    import { writeFileSync } from 'node:fs';
    export const env = {};
    export async function pipeline() {
      let busy = false;
      return async ([text]) => {
        if (busy) throw new Error('concurrent inference');
        busy = true;
        if (text === 'block') {
          writeFileSync('blocked', '');
          await new Promise(() => {});
        }
        if (text === 'crash') process.exit(42);
        await new Promise(setImmediate);
        busy = false;
        return { tolist: () => [text === 'right' ? [0, 1] : [1, 0]] };
      };
    }
  `);
  const hooks = registerHooks({ resolve(specifier, context, next) {
    return specifier === '@huggingface/transformers' ? { url: pathToFileURL(runtime).href, shortCircuit: true } : next(specifier, context);
  } });
  const children = [];
  const spawn = childProcess.spawn;
  t.mock.method(childProcess, 'spawn', (...args) => {
    const child = spawn(...args);
    children.push({ child, closed: once(child, 'close') });
    return child;
  });
  syncBuiltinESMExports();
  t.after(async () => {
    await closeLocalInferencePool();
    hooks.deregister();
    t.mock.restoreAll();
    syncBuiltinESMExports();
    rmSync(root, { recursive: true, force: true });
  });
  const infer = (text, { model = 'fixture', ...options } = {}) => withEmbeddingOperation({ cwd: root, poolLocal: true, ...options }, async ({ openLocal }) => {
    const embed = await openLocal({ model });
    return (await embed([text]))[0];
  });
  return { infer, children, root };
}

test('same-model calls serialize and reuse one helper, with idle expiry and a one-shot opt-out', { timeout: 5000 }, async (t) => {
  const { infer, children } = fixture(t);
  const opts = { localIdleMs: 10 };
  assert.deepEqual(await Promise.all([infer('left', opts), infer('right', opts)]), [[1, 0], [0, 1]]);
  assert.deepEqual(await infer('left', opts), [1, 0]);
  assert.equal(children.length, 1);
  await children[0].closed;
  assert.equal(children[0].child.signalCode, 'SIGKILL');
  await infer('right');
  await infer('right', { poolLocal: false });
  assert.equal(children.length, 3);
  assert.equal(children[1].child.signalCode, null);
  assert.equal(children[2].child.signalCode, 'SIGKILL');
  await closeLocalInferencePool();
  assert.equal(children[1].child.signalCode, 'SIGKILL');
});

test('abort of an active inference evicts only its helper and rejects its queued calls', { timeout: 5000 }, async (t) => {
  const { infer, children, root } = fixture(t);
  await infer('right', { model: 'other' });
  const controller = new AbortController();
  const blocked = Promise.withResolvers();
  const watcher = watch(root, (_event, file) => { if (file === 'blocked') blocked.resolve(); });
  t.after(() => watcher.close());
  const active = infer('block', { signal: controller.signal });
  const { child, closed } = children[1];
  const reason = new Error('cancelled');
  const activeRejected = assert.rejects(active, (error) => error === reason);
  const queued = new AbortController();
  const cancelled = assert.rejects(infer('right', { signal: queued.signal }), { name: 'AbortError' });
  const queuedRejected = assert.rejects(infer('right'), (error) => error === reason);
  await blocked.promise;
  const otherCwd = mkdtempSync(join(tmpdir(), 'ddg-pool-other-cwd-'));
  t.after(() => rmSync(otherCwd, { recursive: true, force: true }));
  assert.deepEqual(await infer('right', { cwd: otherCwd }), [0, 1]);
  queued.abort();
  await cancelled;
  assert.equal(child.killed, false, 'cancelling a queued call must not stop the active worker');
  controller.abort(reason);
  await Promise.all([activeRejected, queuedRejected, closed]);
  assert.equal(child.signalCode, 'SIGKILL');
  assert.deepEqual(await infer('right', { model: 'other' }), [0, 1]);
  assert.deepEqual(await infer('right', { cwd: otherCwd }), [0, 1]);
  assert.equal(children.length, 3, 'aborting a lease leaves other models and working directories warm');
  assert.deepEqual(await infer('left'), [1, 0]);
  assert.equal(children.length, 4);
});

test('unexpected process exit rejects active and waiting calls, then next use spawns a replacement', { timeout: 5000 }, async (t) => {
  const { infer, children } = fixture(t);
  await Promise.all([
    assert.rejects(infer('crash'), /exited unexpectedly/),
    assert.rejects(infer('left'), /exited unexpectedly/),
  ]);
  await children[0].closed;
  assert.equal(children[0].child.exitCode, 42);
  assert.deepEqual(await infer('right'), [0, 1]);
  assert.equal(children.length, 2);
});
