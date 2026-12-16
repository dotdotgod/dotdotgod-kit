import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { composeEnvironment, ContextStore, fetchAndIndex, healContextDatabase, INGESTION_JOB_LIMITS, IngestionJobRunner, validateSessionId, runDoctor } from '../../src/context/index.mjs';

import { contextDbPath } from '../../src/context/store.mjs';
import { ImpactState } from '../../src/context/impact-state.mjs';

function fixture() { return mkdtempSync(join(tmpdir(), 'ddg-phase3-')); }

test('bounded trigram retrieval tolerates a typo and preserves scope SQL filtering', () => {
  const root = fixture(); const store = new ContextStore(root);
  try {
    store.index({ id: 'wanted', scope: 'project', label: 'architecture', text: 'transactional migration ledger' });
    store.index({ id: 'other', scope: 'session', label: 'architecture', text: 'transactional migration ledger' });
    const rows = store.search({ query: 'transactonal', scope: 'project' });
    assert.equal(rows[0].sourceId, 'wanted'); assert.ok(rows.every((row) => row.scope === 'project'));
  } finally { store.destroy(); }
});

test('fresh v4 has one ledger entry and restart recovery requeues running jobs', () => {
  const root = fixture(); let store = new ContextStore(root);
  const job = store.createJob({ kind: 'index', input: { path: 'x' } });
  assert.equal(store.claimNextJob().id, job.id); store.close();
  store = new ContextStore(root);
  try {
    assert.equal(store.getJob(job.id).state, 'queued');
    assert.throws(() => store.createJob({ kind: 'index', input: { value: 'x'.repeat(70 * 1024) } }), /64 KiB/);
    const db = new DatabaseSync(store.path, { readOnly: true });
    assert.deepEqual(db.prepare('SELECT version FROM schema_migrations ORDER BY version').all().map((r) => r.version), [4]); db.close();
  } finally { store.destroy(); }
});

test('historical v4 ledger opens normally and survives explicit backup and heal', () => {
  const root = fixture(); const store = new ContextStore(root); const path = store.path;
  store.index({ id: 'wal-source', scope: 'project', label: 'wal', text: 'checkpointed content' });
  store.db.exec('INSERT INTO schema_migrations VALUES (1, 0), (2, 0), (3, 0)');
  store.close();
  const current = new ContextStore(root);
  assert.equal(current.search({ query: 'checkpointed' }).length, 1);
  current.close();
  const result = healContextDatabase(root);
  assert.equal(result.ok, true); assert.equal(result.rebuilt, true);
  assert.equal(result.fromVersion, 4); assert.equal(result.toVersion, 4);
  const backup = new DatabaseSync(result.backupPath, { readOnly: true });
  assert.equal(backup.prepare("SELECT count(*) AS count FROM sources WHERE id = 'wal-source'").get().count, 1);
  assert.deepEqual(backup.prepare('SELECT version FROM schema_migrations ORDER BY version').all().map(row => row.version), [1, 2, 3, 4]);
  backup.close();
  assert.equal(existsSync(`${path}-wal`), false); assert.equal(existsSync(`${path}-shm`), false);
  const reopened = new ContextStore(root); assert.equal(reopened.stats().sources, 1); reopened.destroy(); rmSync(result.backupPath, { force: true });
});

for (const [name, change] of [
  ['pre-v4', 'DROP INDEX ingestion_jobs_expiry; DROP INDEX sources_expiry; ALTER TABLE ingestion_jobs DROP COLUMN expires_at; UPDATE schema_migrations SET version = 3'],
  ['future', 'UPDATE schema_migrations SET version = 5'],
  ['v4 without jobs', 'DROP TABLE ingestion_jobs'],
  ['v4 with composite jobs primary key', `DROP TABLE ingestion_jobs;
    CREATE TABLE ingestion_jobs (
      id TEXT, state TEXT NOT NULL, kind TEXT NOT NULL, input TEXT NOT NULL, result TEXT, error TEXT,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, session_id TEXT, expires_at INTEGER,
      PRIMARY KEY (id, state)
    );
    CREATE INDEX ingestion_jobs_state_created ON ingestion_jobs(state, created_at);
    CREATE INDEX ingestion_jobs_expiry ON ingestion_jobs(expires_at)`],
  ['v4 job columns incomplete', 'ALTER TABLE ingestion_jobs DROP COLUMN session_id'],
  ['v4 without an expiry index', 'DROP INDEX sources_expiry'],
  ['missing ledger', 'DROP TABLE schema_migrations'],
  ['empty file', null],
]) {
  test(`${name}: open, doctor and heal reject without writing any files`, t => {
    const root = fixture();
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const path = contextDbPath(root);
    const directory = dirname(path);
    if (change) {
      new ContextStore(root).close();
      const db = new DatabaseSync(path);
      try { db.exec(`PRAGMA journal_mode=DELETE; ${change};`); } finally { db.close(); }
    } else {
      mkdirSync(directory, { recursive: true });
      writeFileSync(path, '');
    }
    const before = readFileSync(path);
    assert.throws(() => new ContextStore(root), /Incompatible context database schema/);
    assert.equal(runDoctor({ root }).checks.find(entry => entry.id === 'schema-compatibility').status, 'FAIL');
    assert.throws(() => healContextDatabase(root), /Incompatible context database schema/);
    assert.deepEqual(readFileSync(path), before);
    assert.deepEqual(readdirSync(directory), ['context.sqlite']);
  });
}

for (const suffix of ['-wal', '-shm', '-journal']) test(`orphan context ${suffix} is preserved without creating a database`, t => {
  const root = fixture();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = contextDbPath(root);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path + suffix, 'preserve');
  assert.throws(() => new ContextStore(root), /Orphan SQLite sidecars/);
  assert.throws(() => healContextDatabase(root), /No context database exists/);
  assert.equal(readFileSync(path + suffix, 'utf8'), 'preserve');
  assert.deepEqual(readdirSync(dirname(path)), ['context.sqlite' + suffix]);
});

test('rejection inspects active WAL without checkpointing and does not affect current impact state', t => {
  const root = fixture();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = new ContextStore(root);
  t.after(() => store.close());
  const impact = new ImpactState(root, 'mixed');
  impact.mark(['pending.ts']);
  store.db.exec('UPDATE schema_migrations SET version = 3');
  const path = store.path;
  const before = [path, `${path}-wal`].map(file => readFileSync(file));
  assert.throws(() => new ContextStore(root), /Incompatible context database schema/);
  assert.throws(() => healContextDatabase(root), /Incompatible context database schema/);
  assert.deepEqual([path, `${path}-wal`].map(file => readFileSync(file)), before);
  assert.equal(impact.status().count, 1);
});

test('trigram lane samples old and new rows rather than excluding old relevant content', () => {
  const root = fixture(); const store = new ContextStore(root);
  try {
    store.index({ id: 'old', scope: 'project', label: 'old', text: 'persistant historical marker' });
    for (let index = 0; index < 220; index += 1) store.index({ id: `new-${index}`, scope: 'project', label: `new-${index}`, text: `unrelated recent value ${index}` });
    assert.equal(store.search({ query: 'persistent', scope: 'project', limit: 1 })[0]?.sourceId, 'old');
  } finally { store.destroy(); }
});

test('durable worker persists enqueue-time session identity and completes ingestion', async () => {
  const root = fixture(); writeFileSync(join(root, 'note.txt'), 'durable background content'); const store = new ContextStore(root);
  const runner = new IngestionJobRunner(store, { sessionId: 'resume-1' });
  try {
    const job = runner.enqueue('index', { root, path: 'note.txt' });
    runner.sessionId = 'resume-2';
    for (let attempt = 0; attempt < 50 && !['completed', 'failed'].includes(runner.status(job.id).state); attempt += 1) await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(runner.status(job.id).state, 'completed'); assert.equal(runner.status(job.id).sessionId, 'resume-1');
    assert.equal(store.search({ query: 'durable', sessionId: 'resume-1' }).length, 1);
    assert.equal(store.search({ query: 'durable', sessionId: 'resume-2' }).length, 0);
  } finally {
    await runner.close();
    store.destroy();
  }
});

test('durable worker closes before its store and rejects later enqueue', async () => {
  const root = fixture(); writeFileSync(join(root, 'note.txt'), 'shutdown content'); const store = new ContextStore(root);
  const runner = new IngestionJobRunner(store);
  runner.enqueue('index', { root, path: 'note.txt' });
  await runner.close();
  assert.equal(runner.running, false);
  assert.throws(() => runner.enqueue('index', { root, path: 'note.txt' }), /runner is closed/);
  store.destroy();
});

test('queue capacity check and insertion are one transaction', () => {
  const root = fixture(); const store = new ContextStore(root);
  try {
    for (let index = 0; index < INGESTION_JOB_LIMITS.maxPendingJobs; index += 1) store.createJob({ id: crypto.randomUUID(), kind: 'index', input: { path: `${index}` } });
    assert.throws(() => store.createJob({ kind: 'index', input: { path: 'overflow' } }), /queue is full/);
    assert.equal(store.listPendingJobs(100).length, 100);
  } finally { store.destroy(); }
});

test('allowlist environment mode is opt-in and reports names only', () => {
  const result = composeEnvironment({ inherited: { PATH: '/bin', SECRET: 'hidden' }, overrides: { PATH: '/usr/bin' }, mode: 'allowlist-v1', allow: ['PATH'] });
  assert.deepEqual(result.env, { PATH: '/usr/bin' }); assert.deepEqual(result.policy.allowedNames, ['PATH']); assert.ok(!JSON.stringify(result.policy).includes('hidden'));
  assert.throws(() => composeEnvironment({ inherited: {}, overrides: { SECRET: 'x' }, mode: 'allowlist-v1', allow: ['PATH'] }), /not in the explicit allowlist/);
});

test('session IDs are explicit opaque validated values', () => {
  assert.equal(validateSessionId('resume_2026-01~retry'), 'resume_2026-01~retry');
  assert.throws(() => validateSessionId('resume:2026'), /sessionId/);
  assert.throws(() => validateSessionId('../bad'), /sessionId/);
});

test('browser renderer is absent by default and injected capability stays bounded and untrusted', async () => {
  const root = fixture(); const store = new ContextStore(root);
  try {
    await assert.rejects(fetchAndIndex(store, { url: 'https://example.test', browser: true }, 's'), /unavailable/);
    const result = await fetchAndIndex(store, { url: 'https://example.test', browser: true, maxBytes: 1024 }, 's', undefined, { renderer: async () => ({ text: '<title>T</title><p>Rendered</p>' }) });
    const row = store.search({ query: 'Rendered' })[0]; assert.equal(row.trust, 'external-untrusted'); assert.equal(result.bytes > 0, true);
    await assert.rejects(fetchAndIndex(store, { url: 'https://example.test', browser: true, timeoutMs: 10 }, 's', undefined, { renderer: () => new Promise(() => {}) }), /timed out/);
    await assert.rejects(fetchAndIndex(store, { url: 'https://example.test', browser: true }, 's', undefined, { renderer: async () => ({ text: 'x', status: 999 }) }), /invalid HTTP status/);
  } finally { store.destroy(); }
});
