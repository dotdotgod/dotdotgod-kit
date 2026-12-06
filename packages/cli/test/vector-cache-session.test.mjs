import test from 'node:test';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import fs from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { buildVectorIndex } from '../src/commands/query.mjs';
import { projectLoad } from '../src/context/project.mjs';
import { vectorCacheSession } from '../src/query/cache-session.mjs';
import { DEFAULT_EMBEDDING_PROFILE, embeddingProfileIdentity } from '../src/query/embedding-config.mjs';
import { profileFingerprint } from '../src/query/store.mjs';
import { openReadOnly } from '../src/storage/index-store.mjs';

const chunk = (fingerprint, kind = 'document') => ({ fingerprint, kind, id: fingerprint, path: fingerprint, passage: fingerprint });
test('scope snapshots preserve other corpora, prune empty corpora and recover batches', async () => {
  const root = mkdtempSync(join(tmpdir(), 'vector-session-'));
  let calls = 0;
  const embed = async (texts) => { calls += texts.length; return texts.map(() => [1, 0]); };
  const build = (chunks, corpora, extra = {}) => buildVectorIndex(root, { embed, chunks, corpora, ...extra });
  try {
    const docs = [chunk('docs')]; const code = [chunk('code', 'symbol')];
    await build([...docs, ...code], ['docs', 'code']);
    await build(docs, ['docs']);
    const all = await build([...docs, ...code], ['docs', 'code']);
    assert.equal(all.manifest.embedded, 0); assert.equal(calls, 2);
    await build([], ['code']);
    const committed = (corpus) => {
      const db = openReadOnly(root);
      try { return db.sql('SELECT fingerprint FROM corpus_fingerprints WHERE corpus=?').all(corpus).map(({ fingerprint }) => fingerprint); }
      finally { db.close(); }
    };
    assert.deepEqual(committed('code'), []);
    assert.deepEqual(committed('docs'), ['docs']);
    const many = Array.from({ length: 20 }, (_, i) => chunk(`new-${i}`));
    let batches = 0;
    await assert.rejects(build(many, ['docs'], { embed: async (texts) => { if (++batches === 2) throw new Error('interrupted'); return embed(texts); } }), /interrupted/);
    const resumed = await build(many, ['docs']);
    assert.equal(resumed.manifest.embedded, 4);
    assert.equal(resumed.manifest.diagnostics.corpora.docs.recovered, 16);
    assert.equal(committed('docs').length, 20);
    assert.equal(existsSync(join(root, '.dotdotgod/vectors/snapshots.json')), false);
    const simultaneous = [chunk('concurrent')];
    const results = await Promise.all([build(simultaneous, ['docs']), build(simultaneous, ['docs'])]);
    assert.deepEqual(results.map((result) => result.manifest.embedded), [1, 0]);
    const moduleUrl = new URL('../src/commands/query.mjs', import.meta.url).href;
    const script = `import { buildVectorIndex } from ${JSON.stringify(moduleUrl)};
      const result = await buildVectorIndex(${JSON.stringify(root)}, { chunks: [${JSON.stringify(chunk('multiprocess'))}], corpora: ['docs'], embed: async texts => { await new Promise(resolve => setTimeout(resolve, 150)); return texts.map(() => [1,0]); } });
      console.log(result.manifest.embedded);`;
    const child = () => new Promise((resolve, reject) => {
      const process = spawn('node', ['--input-type=module', '-e', script]);
      let output = ''; let errors = '';
      process.stdout.on('data', (data) => { output += data; });
      process.stderr.on('data', (data) => { errors += data; });
      process.on('error', reject);
      process.on('exit', (code) => code === 0 ? resolve(Number(output.trim())) : reject(new Error(errors)));
    });
    assert.deepEqual((await Promise.all([child(), child()])).sort(), [0, 1]);
    writeFileSync(join(root, '.dotdotgod/vectors/snapshots.json'), '{broken');
    const rebuilt = await build([chunk('fresh')], ['docs']);
    assert.equal(rebuilt.manifest.diagnostics.reason, 'valid'); // A stale/corrupt legacy export cannot override SQLite.
    assert.equal(rebuilt.manifest.embedded, 1);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('focused Load returns keywords before releasing a live writer barrier', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'prepared-vector-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, '.dotdotgod/vectors');
  const snapshot = join(dir, 'snapshots.json');
  const lock = join(dir, 'build.lock');
  const identity = embeddingProfileIdentity(DEFAULT_EMBEDDING_PROFILE);
  mkdirSync(dir, { recursive: true });
  writeFileSync(snapshot, JSON.stringify({ schema: 1, profile: profileFingerprint(identity), dimensions: 2,
    docs: [{ chunk: chunk('current'), vector: [1, 0] }], code: [], pending: [] }));
  mkdirSync(join(root, 'docs'));
  writeFileSync(join(root, 'docs/README.md'), '# Fixture keyword');
  writeFileSync(join(root, 'dotdotgod.config.json'), JSON.stringify({ embedding: DEFAULT_EMBEDDING_PROFILE }));
  const entered = Promise.withResolvers();
  const barrier = Promise.withResolvers();
  const writer = vectorCacheSession(root, identity, async () => {
    entered.resolve();
    await barrier.promise;
  });
  const timer = new AbortController();
  try {
    await entered.promise;
    const cacheState = () => [lock, snapshot].map((path) => {
      const { ino, mtimeMs } = lstatSync(path);
      return [ino, mtimeMs, readFileSync(path, 'utf8')];
    });
    const before = cacheState();
    const outcome = await Promise.race([
      projectLoad({ root, focus: 'keyword' }),
      sleep(1500, null, { signal: timer.signal }).then(() => assert.fail('reader waited on writer')),
    ]);
    assert.deepEqual(outcome.query.results.map(({ retrieval }) => retrieval), [['keyword']]);
    assert.match(outcome.query.warnings[0], /missing/);
    assert.equal(outcome.vectorUnavailable, undefined);
    assert.deepEqual(cacheState(), before);
    assert.deepEqual(fs.readdirSync(dir), ['build.lock', 'snapshots.json']);
    assert.equal(fs.existsSync(join(root, '.dotdotgod/outlines.json')), false);
  } finally {
    timer.abort();
    barrier.resolve();
    await writer;
  }
});
