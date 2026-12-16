import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import fs, { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { ListRootsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { buildVectorIndex } from '../src/commands/query.mjs';
import { ImpactState, withImpactReview } from '../src/context/impact-state.mjs';
import { reviewProjectImpact } from '../src/context/project.mjs';
import { ImpactRuntimeCache } from '../src/impact/runtime-cache.mjs';
import { embeddingProfileIdentity } from '../src/query/embedding-config.mjs';
import { profileFingerprint } from '../src/query/store.mjs';

const bin = fileURLToPath(new URL('../bin/dotdotgod.mjs', import.meta.url));
const stateModule = new URL('../src/context/impact-state.mjs', import.meta.url).href;
const seed = 'source.js';
const target = 'vendor/live.md';
const advisory = '.dotdotgod/context/impact.sqlite';

function fixture(base, name, profile, doc = name) {
  const root = join(base, name);
  mkdirSync(join(root, 'docs'), { recursive: true });
  mkdirSync(join(root, 'vendor'));
  const config = { embedding: profile, indexing: { watch: false } };
  if (!profile) config.impactRanking = { semantic: { enabled: false } };
  writeFileSync(join(root, 'dotdotgod.config.json'), JSON.stringify(config));
  writeFileSync(join(root, seed), '// source\n');
  writeFileSync(join(root, `docs/${doc}.md`), `# ${doc}\n\n[Source](../${seed}) and [Heading](../${target}#live)\n`);
  writeFileSync(join(root, target), '# Live\n');
  utimesSync(join(root, target), 1_700_000_000.123456, 1_700_000_000.123456);
  return root;
}

function pending(root) {
  const db = new DatabaseSync(join(root, advisory), { readOnly: true });
  try { return db.prepare('SELECT session, path, revision FROM pending ORDER BY session, path').all(); }
  finally { db.close(); }
}

test('stdio MCP reuses reports without replaying advisory state; CAS, cancellation and root changes stay live', { timeout: 20000 }, async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'ddg-impact-mcp-')));
  let calls = 0;
  const canary = 'stdio-private-source-4ebc7da7';
  const rawVector = [7, 1.23456789012345];
  const normalized = rawVector.map((value) => value / Math.sqrt(rawVector[0] ** 2 + rawVector[1] ** 2));
  const responses = [];
  const logs = [];
  let held;
  const received = Promise.withResolvers();
  const provider = createServer(async (req, res) => {
    const chunks = [];
    for await (const bytes of req) chunks.push(bytes);
    const { input } = JSON.parse(Buffer.concat(chunks));
    calls += 1;
    if (held) { received.resolve(); await held.promise; }
    assert(input.every((text) => text.startsWith('query: ')));
    res.end(JSON.stringify({ embeddings: input.map(() => rawVector) }));
  });
  let client;
  try {
    await new Promise((resolve) => provider.listen(0, '127.0.0.1', resolve));
    const profile = { provider: 'ollama', model: 'fixture', baseUrl: `http://127.0.0.1:${provider.address().port}` };
    const a = fixture(base, 'A', profile);
    const b = fixture(base, 'B', profile);
    const cli = fixture(base, 'cli-oracle', profile, 'A');
    for (const root of [a, cli]) writeFileSync(join(root, seed), `// ${canary}\n`);
    for (const root of [a, b, cli]) await buildVectorIndex(root, { profile, embed: async (texts) => texts.map(() => [1, 0]) });
    const env = { ...process.env, HOME: base };
    delete env.DOTDOTGOD_PROJECT_ROOT;
    delete env.DOTDOTGOD_SESSION_ID;
    // Re-edit after a warm hit's fresh-index scan, during its external-anchor proof.
    const marker = join(base, 'edit-during-validation');
    const preload = `import fs from 'node:fs';
      import { syncBuiltinESMExports } from 'node:module';
      import { ImpactState } from ${JSON.stringify(stateModule)};
      const [root, marker, anchor, seed] = ${JSON.stringify([a, marker, join(a, target), seed])};
      const access = fs.accessSync;
      fs.accessSync = function (path, mode) {
        if (path === anchor && fs.existsSync(marker)) {
          fs.unlinkSync(marker);
          fs.writeFileSync(root + '/' + seed, '// concurrent edit\\n');
          new ImpactState(root, 'A').mark([seed]);
        }
        return access(path, mode);
      };
      syncBuiltinESMExports();`;
    const transport = new StdioClientTransport({ command: process.execPath,
      args: ['--import', `data:text/javascript,${encodeURIComponent(preload)}`, bin, 'mcp'], cwd: base, env, stderr: 'pipe' });
    client = new Client({ name: 'impact-cache-session-test', version: '1' }, { capabilities: { roots: { listChanged: true } } });
    let root = a;
    client.setRequestHandler(ListRootsRequestSchema, () => ({ roots: [{ uri: pathToFileURL(root).href }] }));
    transport.stderr?.on('data', (bytes) => logs.push(bytes));
    await client.connect(transport);
    const call = (contextSessionId, options) => client.callTool({ name: 'project_impact', arguments: { paths: [seed], contextSessionId } }, undefined, options);
    const review = async (session) => {
      const result = await call(session);
      assert.equal(result.isError, undefined, JSON.stringify(result));
      responses.push(result);
      return result.structuredContent;
    };
    const first = await review();
    assert.equal(first.impactStatus.sessionBound, false);
    assert.equal(existsSync(join(a, advisory)), false);
    assert.match(first.summary, /fresh, refreshed index/);
    const oracle = await promisify(execFile)(process.execPath, [bin, 'graph', 'impact', cli, '--changed', seed, '--compact'], { env });
    assert.equal(first.summary, oracle.stdout.trim());
    assert.equal(calls, 2);
    const sessionA = new ImpactState(a, 'A');
    const sessionB = new ImpactState(a, 'B');
    sessionA.mark([seed]);
    sessionB.mark(['docs/A.md']);
    const warm = await review('A');
    assert.match(warm.summary, /\(fresh index\)/);
    assert.deepEqual(warm.checked, [seed]);
    assert.equal(warm.impactStatus.count, 0);
    assert.equal(warm.impactStatus.sessionBound, true);
    assert.deepEqual(pending(a).map(({ session }) => session), ['B']);
    const otherSession = await review('B');
    assert.deepEqual(otherSession.impactStatus.pending, [{ path: 'docs/A.md' }]);
    assert.equal(otherSession.summary, warm.summary);
    assert.equal(calls, 2, 'both sessions reused the unbound report without inference');

    sessionA.mark([seed]);
    const before = pending(a)[0];
    writeFileSync(marker, 'edit');
    const raced = await review('A');
    assert.equal(raced.impactStatus.count, 1);
    assert.equal(calls, 2, 're-edit occurred on a cache hit');
    assert.notEqual(pending(a)[0].revision, before.revision);

    const controller = new AbortController();
    held = Promise.withResolvers();
    const miss = call('A', { signal: controller.signal });
    const rejected = assert.rejects(miss, /cancel|abort/i);
    await received.promise;
    controller.abort();
    await rejected;
    const status = await client.callTool({ name: 'impact_status', arguments: { contextSessionId: 'A' } });
    assert.equal(status.structuredContent.count, 1);
    assert.equal(pending(a)[0].session, 'A');
    const blocked = held;
    held = undefined;
    blocked.resolve();
    assert.equal((await review('A')).impactStatus.count, 0);
    assert.equal(calls, 4, 'a cancelled miss must not populate M2');

    root = b;
    await client.sendRootsListChanged();
    assert.match((await review()).summary, /docs\/B\.md/);
    assert.equal(existsSync(join(b, advisory)), false);
    root = a;
    await client.sendRootsListChanged();
    assert.match((await review()).summary, /docs\/A\.md/);
    assert.equal(calls, 6, 'switching back must not revive the old report or query vectors');
    const fp = profileFingerprint(embeddingProfileIdentity(profile));
    const key = createHash('sha256').update(`impact-seed-vec-v1\0${a}\0${fp}\0${2}\0Path: ${seed}\n\nText:\n// ${canary}\n`).digest('hex');
    const fingerprints = [canary, key, 'queryCacheHits', ...normalized.map(String)];
    for (const value of normalized) {
      const bytes = Buffer.alloc(8);
      bytes.writeDoubleLE(value);
      fingerprints.push(bytes, Buffer.from(bytes).reverse());
    }
    assert(existsSync(join(a, '.dotdotgod/graph.sqlite')));
    assert(existsSync(join(a, '.dotdotgod/index.sqlite')));
    assert(existsSync(join(a, advisory)));
    const directory = join(a, '.dotdotgod');
    const artifacts = readdirSync(directory, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
      .map(({ parentPath, name }) => readFileSync(join(parentPath, name)));
    for (const bytes of [...artifacts, Buffer.concat(logs), Buffer.from(JSON.stringify(responses))]) {
      for (const fingerprint of fingerprints) assert(!bytes.includes(fingerprint));
    }
  } finally {
    held?.resolve();
    await client?.close();
    await new Promise((resolve) => { provider.close(resolve); provider.closeAllConnections(); });
    rmSync(base, { recursive: true, force: true });
  }
});

test('stdio MCP impact reuses the Load helper on semantic misses and reaps it at shutdown', { timeout: 10000 }, async (t) => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'ddg-impact-local-pool-')));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const profile = { provider: 'local', model: 'fixture' };
  const root = fixture(base, 'project', profile);
  await buildVectorIndex(root, { profile, embed: async (texts) => texts.map(() => [1, 0]) });
  const runtime = join(base, 'fake-transformers.mjs');
  const log = join(base, 'inference.log');
  writeFileSync(runtime, `
    import { appendFileSync } from 'node:fs';
    const log = ${JSON.stringify(log)};
    export const env = {};
    export async function pipeline() {
      appendFileSync(log, 'start ' + process.pid + '\\n');
      return async (texts) => {
        if (!texts.every(text => text.startsWith('query: '))) throw new Error('expected query input');
        appendFileSync(log, 'embed ' + process.pid + '\\n');
        return { tolist: () => texts.map(() => [1, 0]) };
      };
    }
  `);
  const preload = `import { registerHooks } from 'node:module';
    registerHooks({ resolve(specifier, context, next) {
      return specifier === '@huggingface/transformers'
        ? { url: ${JSON.stringify(pathToFileURL(runtime).href)}, shortCircuit: true }
        : next(specifier, context);
    } });`;
  const env = { ...process.env, HOME: base, DOTDOTGOD_PROJECT_ROOT: root };
  delete env.DOTDOTGOD_SESSION_ID;
  const transport = new StdioClientTransport({ command: process.execPath,
    args: ['--import', `data:text/javascript,${encodeURIComponent(preload)}`, bin, 'mcp'], cwd: root, env, stderr: 'pipe' });
  const client = new Client({ name: 'impact-local-pool-test', version: '1' });
  const stderr = [];
  transport.stderr?.on('data', (bytes) => stderr.push(bytes));
  let pid;
  try {
    await client.connect(transport).catch((error) => { throw new Error(Buffer.concat(stderr).toString(), { cause: error }); });
    const load = await client.callTool({ name: 'project_load', arguments: { focus: 'project' } });
    assert.deepEqual(load.structuredContent.query.results[0].retrieval, ['keyword', 'vector']);
    pid = Number(readFileSync(log, 'utf8').match(/^start (\d+)/)[1]);
    const impact = () => client.callTool({ name: 'project_impact', arguments: { paths: [seed] } });
    assert.equal((await impact()).isError, undefined);
    writeFileSync(join(root, seed), '// changed seed forces new inference\n');
    assert.equal((await impact()).isError, undefined);
    assert.equal(readFileSync(log, 'utf8'), `start ${pid}\nembed ${pid}\nembed ${pid}\nembed ${pid}\n`);
    assert.doesNotThrow(() => process.kill(pid, 0));
  } finally {
    await client.close();
  }
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
});

test('aborting during hit validation prevents the bound MCP review from clearing pending', async (t) => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'ddg-impact-hit-abort-')));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = fixture(base, 'A');
  const cache = new ImpactRuntimeCache();
  await reviewProjectImpact(root, [seed], { runtimeCache: cache });
  assert.equal(cache.root(root).reports.size, 1);
  new ImpactState(root, 'A').mark([seed]);
  const before = pending(root);
  const controller = new AbortController();
  const access = fs.accessSync;
  const mock = t.mock.method(fs, 'accessSync', (path, ...args) => {
    if (path === join(root, target)) controller.abort();
    return access(path, ...args);
  });
  syncBuiltinESMExports();
  try {
    const review = () => reviewProjectImpact(root, [seed], { signal: controller.signal, runtimeCache: cache });
    await assert.rejects(withImpactReview(root, 'A', [seed], review, controller.signal), { name: 'AbortError' });
    assert.deepEqual(pending(root), before);
  } finally { mock.mock.restore(); syncBuiltinESMExports(); }
});
