import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs, { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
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
  let held;
  const received = Promise.withResolvers();
  const provider = createServer(async (req, res) => {
    const chunks = [];
    for await (const bytes of req) chunks.push(bytes);
    const { input } = JSON.parse(Buffer.concat(chunks));
    calls += 1;
    if (held) { received.resolve(); await held.promise; }
    res.end(JSON.stringify({ embeddings: input.map(() => [1, 0]) }));
  });
  let client;
  try {
    await new Promise((resolve) => provider.listen(0, '127.0.0.1', resolve));
    const profile = { provider: 'ollama', model: 'fixture', baseUrl: `http://127.0.0.1:${provider.address().port}` };
    const a = fixture(base, 'A', profile);
    const b = fixture(base, 'B', profile);
    const cli = fixture(base, 'cli-oracle', profile, 'A');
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
    await client.connect(transport);
    const call = (contextSessionId, options) => client.callTool({ name: 'project_impact', arguments: { paths: [seed], contextSessionId } }, undefined, options);
    const review = async (session) => {
      const result = await call(session);
      assert.equal(result.isError, undefined, JSON.stringify(result));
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
    assert.equal(calls, 6, 'switching back must not revive the old report');
  } finally {
    held?.resolve();
    await client?.close();
    await new Promise((resolve) => { provider.close(resolve); provider.closeAllConnections(); });
    rmSync(base, { recursive: true, force: true });
  }
});

test('aborting during hit validation prevents the bound MCP review from clearing pending', async (t) => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'ddg-impact-hit-abort-')));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = fixture(base, 'A');
  const cache = new ImpactRuntimeCache();
  await reviewProjectImpact(root, [seed], undefined, cache);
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
    const review = () => reviewProjectImpact(root, [seed], controller.signal, cache);
    await assert.rejects(withImpactReview(root, 'A', [seed], review, controller.signal), { name: 'AbortError' });
    assert.deepEqual(pending(root), before);
  } finally { mock.mock.restore(); syncBuiltinESMExports(); }
});
