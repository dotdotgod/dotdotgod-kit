import assert from 'node:assert/strict';
import fs, { chmodSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, utimesSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { computeGraphImpact } from '../src/commands/graph.mjs';
import { formatCompactImpactOutput, formatYmlImpactOutput } from '../src/impact/format.mjs';
import { prepareImpactReferences } from '../src/impact/references.mjs';
import { ImpactRuntimeCache, lookupImpactReport, retainImpactReport } from '../src/impact/runtime-cache.mjs';
import { buildIndex } from '../src/index/cache.mjs';
import { buildVectorIndex } from '../src/commands/query.mjs';

test('compact impact surfaces only missing ranked IDs and suggests a deeper read when needed', () => {
  const payload = { ok: true, status: {}, metadata: {}, changed: 'src/a' };
  const [a, b, c] = ['a', 'b', 'c'].map(id => ({ id, path: id }));
  const impact = { changed: 'src/a', related: [a, b], perSeed: [{ changed: 'src/a', related: [a] }], groups: { docs: { items: [b] } } };
  for (const format of [formatYmlImpactOutput, formatCompactImpactOutput]) {
    assert.doesNotMatch(format(payload, impact), /--json/);
    const output = format(payload, { ...impact, related: [a, b, c] });
    assert.match(output, /\["c"\]/);
    assert.match(output, /--json/);
    assert.match(format(payload, { ...impact, omittedRelated: 1 }), /--json/);
  }
});
import { embeddingProfileIdentity } from '../src/query/embedding-config.mjs';
import { profileFingerprint } from '../src/query/store.mjs';
import { chunkMarkdown } from '../src/query/chunks.mjs';
import { indexPath } from '../src/storage/index-store.mjs';
import { buildCompactImpactReport, buildImpactReport } from '../src/impact/report.mjs';

const seed = 'README.md';
function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'ddg-runtime-impact-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, 'dotdotgod.config.json'), JSON.stringify({ impactRanking: { semantic: { enabled: false } } }));
  writeFileSync(join(root, seed), '# Start\n\n[Source](source.js)\n');
  writeFileSync(join(root, 'source.js'), 'export const value = 1;\n');
  return root;
}

const review = (root, runtimeCache, paths = [seed], opts = {}) => computeGraphImpact(root, paths, { compact: true, runtimeCache, ...opts });
const uncached = (root, seeds) => buildCompactImpactReport(buildImpactReport(buildIndex(root, null), seeds, { root }));

function mockFs(t, name, replacement) {
  const original = fs[name];
  const mock = t.mock.method(fs, name, (...args) => replacement(original, ...args));
  syncBuiltinESMExports();
  t.after(() => { mock.mock.restore(); syncBuiltinESMExports(); });
  return mock;
}

function fsError(code) { return Object.assign(new Error(code), { code }); }

test('ordered seeds reuse invariant compact data and the base graph but rebuild the header', async (t) => {
  const root = fixture(t);
  const cache = new ImpactRuntimeCache();
  const seeds = [seed, 'source.js'];
  const first = await review(root, cache, seeds);
  const state = cache.root(root);
  const { ppr, index } = state;
  assert.ok(ppr);
  const hit = await review(root, cache, ['./README.md', 'source.js']);
  assert.strictEqual(hit.impact, first.impact);
  assert.strictEqual(state.index.graph, index.graph);
  assert.deepEqual(hit.impact, uncached(root, seeds));
  assert.ok(Object.isFrozen(hit.impact.perSeed[0].related));
  for (const key of ['metadata', 'status', 'structuralGraph', 'impactStatus', 'checked', 'summary', 'profiles', 'vectors']) {
    assert.equal(Object.hasOwn(hit.impact, key), false);
  }
  assert.match(formatCompactImpactOutput(first, first.impact), /fresh, refreshed index/);
  assert.match(formatCompactImpactOutput(hit, hit.impact), /\(fresh index\)/);
  const reordered = await review(root, cache, [...seeds].reverse());
  assert.notStrictEqual(reordered.impact, hit.impact);
  assert.deepEqual(reordered.impact, uncached(root, [...seeds].reverse()));
  assert.strictEqual(state.ppr, ppr);
  assert.notStrictEqual((await review(root, cache, seeds, { yml: true, compact: false })).impact, hit.impact);
  writeFileSync(join(root, 'source.js'), 'export const value = 2;\n');
  assert.notStrictEqual((await review(root, cache, seeds)).impact, hit.impact);
  assert.notStrictEqual(state.ppr, ppr);
});

test('unindexed seed hashes are bounded and safe; both LRUs retain recent entries only', async (t) => {
  const root = fixture(t);
  const cache = new ImpactRuntimeCache();
  const a = 'seed.bin';
  writeFileSync(join(root, a), 'abc');
  const first = await review(root, cache, [a]);
  const state = cache.root(root);
  assert.strictEqual((await review(root, cache, [a])).impact, first.impact);
  assert.equal(state.ppr, undefined, 'unindexed seed adds a node');
  writeFileSync(join(root, a), 'ABC');
  const edited = await review(root, cache, [a]);
  assert.notStrictEqual(edited.impact, first.impact);
  assert.equal(edited.metadata.cacheRefreshed, false);
  writeFileSync(join(root, 'oversize.bin'), Buffer.alloc(65537));
  writeFileSync(join(root, '.env'), 'CANARY_NOT_FOR_HASHING');
  symlinkSync(a, join(root, 'alias.bin'));
  mkdirSync(join(root, 'directory'));
  const forbidden = new Set(['.env', 'oversize.bin', a].map((path) => join(root, path)));
  const opens = mockFs(t, 'openSync', (open, path, ...args) => {
    assert(!forbidden.has(path), `unexpected open: ${path}`);
    return open(path, ...args);
  });
  for (const path of ['.env', 'alias.bin', 'oversize.bin', 'directory', '../outside.bin', 'missing.bin']) {
    const before = state.reports.size;
    const one = await review(root, cache, [path]);
    assert.notStrictEqual((await review(root, cache, [path])).impact, one.impact, path);
    assert.equal(state.reports.size, before);
  }
  opens.mock.restore();
  syncBuiltinESMExports();
  for (let i = 0; i < 31; ++i) {
    const path = `seed-${i}.bin`;
    writeFileSync(join(root, path), String(i));
    await review(root, cache, [path]);
  }
  assert.equal(state.reports.size, 32);
  assert(![...state.reports.values()].some(({ impact }) => impact === first.impact));
  assert.strictEqual((await review(root, cache, [a])).impact, edited.impact);
  writeFileSync(join(root, 'seed-31.bin'), '31');
  await review(root, cache, ['seed-31.bin']);
  assert.equal(state.reports.size, 32);
  assert.strictEqual((await review(root, cache, [a])).impact, edited.impact);
  const other = fixture(t);
  const third = fixture(t);
  symlinkSync(root, join(other, 'root-alias'));
  cache.root(other);
  assert.strictEqual(cache.root(join(other, 'root-alias')), state);
  cache.root(third);
  assert.strictEqual(cache.root(root), state);
  assert.equal(cache.root(other).index, undefined);
  cache.clear();
  assert.notStrictEqual(cache.root(root), state);
});

test('external existence and anchor proof stay live across edits, missing targets, coarse timestamps and access errors', async (t) => {
  const root = fixture(t);
  const cache = new ImpactRuntimeCache();
  mkdirSync(join(root, 'vendor'));
  const target = join(root, 'vendor/target.md');
  writeFileSync(target, '# Live\n');
  utimesSync(target, 1_700_000_000.123456, 1_700_000_000.123456);
  writeFileSync(join(root, seed), '# Start\n\n[Heading](vendor/target.md#live)\n');
  let coarse = false;
  let denied = false;
  mockFs(t, 'statSync', (stat, path, options) => {
    const result = stat(path, options);
    if (path === target && coarse && options?.bigint) {
      result.mtimeNs -= result.mtimeNs % 1_000_000n;
      result.ctimeNs -= result.ctimeNs % 1_000_000n;
    }
    return result;
  });
  mockFs(t, 'accessSync', (access, path, ...args) => {
    if (path === target && denied) throw fsError('EACCES');
    return access(path, ...args);
  });
  const reads = mockFs(t, 'readFileSync', (read, path, ...args) => {
    if (path === target && denied) throw fsError('EACCES');
    return read(path, ...args);
  });
  const initial = await review(root, cache);
  const state = cache.root(root);
  const { ppr } = state;
  assert(ppr);
  assert.strictEqual((await review(root, cache)).impact, initial.impact);
  assert.equal(reads.mock.calls.filter(({ arguments: [path] }) => path === target).length, 1);
  denied = true;
  const unavailable = await review(root, cache);
  assert.equal(unavailable.impact.warnings.items[0]?.reason, 'REFERENCE_UNAVAILABLE');
  assert.equal(state.reports.size, 0);
  denied = false;
  assert.deepEqual((await review(root, cache)).impact, initial.impact);
  writeFileSync(target, '# Gone\n');
  assert.equal((await review(root, cache)).impact.warnings.items[0]?.reason, 'BROKEN_ANCHOR');
  writeFileSync(target, '# Live\n');
  const time = 1_700_000_000;
  coarse = true;
  utimesSync(target, time, time);
  await review(root, cache);
  writeFileSync(target, '# Gone\n');
  utimesSync(target, time, time);
  const changed = await review(root, cache);
  assert.equal(changed.metadata.cacheRefreshed, false);
  assert.equal(changed.impact.warnings.items[0]?.reason, 'BROKEN_ANCHOR');
  assert.strictEqual(state.ppr, ppr, 'mutated topology does not replace the reusable base graph');
  assert.deepEqual(changed.impact, uncached(root, [seed]));
  assert.equal(state.reports.size, 0);
  assert.notStrictEqual((await review(root, cache)).impact, changed.impact);
  rmSync(target);
  const missing = await review(root, cache);
  assert.equal(missing.impact.warnings.items[0]?.reason, 'MISSING_FILE');
  assert.strictEqual((await review(root, cache)).impact, missing.impact);
  symlinkSync('absent.md', target);
  assert.notStrictEqual((await review(root, cache)).impact, missing.impact, 'dangling symlink is not a safe missing proof');
  assert.equal(state.reports.size, 0);
  rmSync(target);
  coarse = false;
  writeFileSync(target, '# Live\n');
  assert.deepEqual((await review(root, cache)).impact, initial.impact);
  writeFileSync(join(root, 'dotdotgod.config.json'), JSON.stringify({ impactRanking: { semantic: { enabled: false, topKPerFile: 1 } } }));
  const oldConfig = state.index.memoryConfigHash;
  const policy = await review(root, cache);
  assert.notEqual(state.index.memoryConfigHash, oldConfig);
  assert.notStrictEqual(state.ppr, ppr);
  assert.deepEqual(policy.impact, uncached(root, [seed]));
});

test('indexed anchor access on M2 hits matches a cold report with mixed references', (t) => {
  if (process.getuid?.() === 0 || process.platform === 'win32') {
    t.skip('requires chmod to deny reads for an unprivileged user');
    return;
  }
  const root = fixture(t);
  const indexedPath = 'target.md';
  const target = join(root, indexedPath);
  mkdirSync(join(root, 'vendor'));
  const externalAnchor = join(root, 'vendor/anchor.md');
  const externalFile = join(root, 'vendor/plain.md');
  for (const path of [target, externalAnchor, externalFile]) {
    writeFileSync(path, '# Live\n');
    utimesSync(path, 1_700_000_000.123456, 1_700_000_000.123456);
  }
  writeFileSync(join(root, seed), '# Start\n[Indexed](target.md#live)\n[External](vendor/anchor.md#live)\n[Plain](vendor/plain.md)\n');
  // Hold structural freshness fixed, as on the clean Git path in Rev 4.
  const index = buildIndex(root, null);
  assert(index.files.some(({ path }) => path === indexedPath));
  assert(!index.files.some(({ path }) => path.startsWith('vendor/')));
  const state = new ImpactRuntimeCache().root(root);
  const cold = () => buildCompactImpactReport(buildImpactReport(index, [seed], { root }));
  const review = () => {
    const hit = lookupImpactReport(state, 'report');
    if (hit) return hit;
    const preparedReferences = prepareImpactReferences(index, root, [seed], { anchorCache: state.anchors });
    const report = buildCompactImpactReport(buildImpactReport(index, [seed], { preparedReferences }));
    return retainImpactReport(state, 'report', report, preparedReferences);
  };
  const initial = review();
  assert.strictEqual(review(), initial);
  assert.deepEqual(initial, cold());
  assert.equal(initial.warnings.total, 0);

  const { ctimeNs } = fs.statSync(target, { bigint: true });
  chmodSync(target, 0o000);
  assert.throws(() => fs.accessSync(target, fs.constants.R_OK), { code: 'EACCES' });
  // Keep the proof tuple unchanged so stat invalidation cannot mask a missing R_OK check.
  mockFs(t, 'statSync', (stat, path, options) => {
    const result = stat(path, options);
    if (path === target && options?.bigint) result.ctimeNs = ctimeNs;
    return result;
  });
  const denied = review();
  assert.notStrictEqual(denied, initial);
  assert.deepEqual(denied, cold());
  assert.deepEqual(denied.warnings.items.map(({ targetPath, reason }) => [targetPath, reason]), [[indexedPath, 'REFERENCE_UNAVAILABLE']]);
  assert.equal(state.reports.size, 0);
  assert.equal(state.anchors.has(target), false);

  chmodSync(target, 0o600);
  const restored = review();
  assert.deepEqual(restored, cold());
  assert.deepEqual(restored, initial);
  assert.strictEqual(review(), restored);
  writeFileSync(externalAnchor, '# Gone\n');
  const changed = review();
  assert.deepEqual(changed, cold());
  assert.deepEqual(changed.warnings.items.map(({ reason }) => reason), ['BROKEN_ANCHOR']);
  assert.strictEqual(review(), changed);
  rmSync(externalFile);
  const removed = review();
  assert.deepEqual(removed, cold());
  assert.deepEqual(removed.warnings.items.map(({ reason }) => reason), ['BROKEN_ANCHOR', 'MISSING_FILE']);
});

test('the mixed target cutoff and anchor LRU are independent of index generation', async (t) => {
  const root = fixture(t);
  const cache = new ImpactRuntimeCache();
  mkdirSync(join(root, 'vendor'));
  const links = [];
  const stamp = 1_700_000_000.123456;
  for (let i = 0; i < 513; i++) {
    const path = i === 511 ? 'indexed.md' : `vendor/${i}.md`;
    writeFileSync(join(root, path), '# Heading\n');
    utimesSync(join(root, path), stamp, stamp);
    links.push(`[${i}](${path}#heading)`);
  }
  writeFileSync(join(root, seed), links.slice(0, 512).join('\n'));
  const bounded = await review(root, cache);
  assert.strictEqual((await review(root, cache)).impact, bounded.impact);
  writeFileSync(join(root, seed), links.join('\n'));
  const over = await review(root, cache);
  assert.notStrictEqual((await review(root, cache)).impact, over.impact);
  const state = cache.root(root);
  assert.equal(state.reports.size, 0);
  assert.equal(state.anchors.size, 512);
  assert.equal(state.anchors.has(join(root, 'vendor/0.md')), false);
});

test('validated SQLite slab reuse, profile and instance misses, transient retry, and ignored legacy snapshots', async (t) => {
  const root = fixture(t);
  mkdirSync(join(root, 'docs'));
  for (const name of ['A', 'B']) writeFileSync(join(root, `docs/${name}.md`), `# ${name}\n\ntext ${name}\n`);
  const profile = { provider: 'ollama', model: 'fixture', baseUrl: 'http://127.0.0.1:1' };
  const configure = (embedding) => writeFileSync(join(root, 'dotdotgod.config.json'), JSON.stringify({ embedding }));
  configure(profile);
  const cache = new ImpactRuntimeCache();
  const prepare = (profile, winner) => buildVectorIndex(root, { profile, embed: async (texts) => texts.map((text) => text.includes(`docs/${winner}.md`) ? [1, 0] : [0, 1]) });
  let fail = true;
  const fetch = t.mock.method(globalThis, 'fetch', async (url, { body }) => {
    assert.equal(url, `${profile.baseUrl}/api/embed`);
    const { input } = JSON.parse(body);
    assert(input.every((text) => text.startsWith('query: ')));
    if (fail) throw new Error('injected transient error');
    return Response.json({ embeddings: input.map(() => [1, 0]) });
  });
  const cold = await review(root, cache);
  assert.equal(cold.impact.semantic.status, 'unavailable');
  assert.equal(fetch.mock.callCount(), 0);
  await prepare(profile, 'A');
  const failed = await review(root, cache);
  const state = cache.root(root);
  assert.equal(failed.impact.semantic.status, 'unavailable');
  assert.equal(state.reports.size, 0);
  fail = false;
  const winner = (result) => result.impact.related.find((item) => item.vectorEvidence)?.path;
  const ready = await review(root, cache);
  assert.equal(winner(ready), 'docs/A.md');
  assert.strictEqual((await review(root, cache)).impact, ready.impact);
  assert.equal(fetch.mock.callCount(), 2);
  const slab = state.corpus;
  await review(root, cache, ['source.js']);
  assert.strictEqual(state.corpus, slab);
  assert.equal(fetch.mock.callCount(), 3);
  const another = { ...profile, model: 'another-fixture' };
  await prepare(another, 'B');
  configure(another);
  assert.equal(winner(await review(root, cache)), 'docs/B.md');
  configure(profile);
  const originalProfile = await review(root, cache);
  assert.equal(winner(originalProfile), 'docs/A.md');
  const beforeReplacement = state.corpus;
  rmSync(indexPath(root));
  await prepare(profile, 'B');
  const replacement = await review(root, cache);
  assert.notStrictEqual(state.corpus, beforeReplacement);
  assert.notEqual(winner(replacement), winner(originalProfile));
  assert.equal(winner(replacement), 'docs/B.md');
  assert.equal(fetch.mock.callCount(), 4, 'corpus replacement re-ranks without embedding');
  assert.deepEqual(replacement.impact, (await review(root, undefined)).impact);
  assert.equal(fetch.mock.callCount(), 5, 'standalone review bypasses the query-vector cache');
  rmSync(indexPath(root));
  const directory = join(root, '.dotdotgod/vectors');
  mkdirSync(directory, { recursive: true });
  const snapshotPath = join(directory, 'snapshots.json');
  for (const name of ['A', 'B']) {
    const path = `docs/${name}.md`;
    const bytes = JSON.stringify({ schema: 1, dimensions: 2, profile: profileFingerprint(embeddingProfileIdentity(profile)),
      docs: [{ chunk: chunkMarkdown(path, readFileSync(join(root, path), 'utf8'))[0], vector: [1, 0] }] });
    writeFileSync(snapshotPath, bytes);
    assert.equal(winner(await review(root, cache)), undefined);
    assert.equal(state.corpus, undefined);
    assert.equal(readFileSync(snapshotPath, 'utf8'), bytes);
  }
  assert.equal(fetch.mock.callCount(), 5, 'ignored legacy corpora never trigger inference');
});
