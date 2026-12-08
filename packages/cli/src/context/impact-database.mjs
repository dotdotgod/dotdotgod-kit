import { existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { RETENTION_MS } from '../primitives.mjs';

const CREATE_PENDING = 'CREATE TABLE pending (session TEXT NOT NULL, path TEXT NOT NULL, revision TEXT NOT NULL, fingerprint TEXT, created_at INTEGER, expires_at INTEGER, notified INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (session, path))';
const CREATE_PLAN_NOTICES = 'CREATE TABLE plan_notices (session TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, notified INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL)';

const CREATE_LOAD_STATE = `CREATE TABLE load_state (
  session TEXT PRIMARY KEY,
  assessed INTEGER NOT NULL DEFAULT 0 CHECK (assessed IN (0,1)),
  loaded INTEGER NOT NULL DEFAULT 0 CHECK (loaded IN (0,1)),
  notified INTEGER NOT NULL DEFAULT 0 CHECK (notified IN (0,1)),
  skip_count INTEGER NOT NULL DEFAULT 0 CHECK (skip_count >= 0),
  last_prompt_hash TEXT,
  inflight_token TEXT,
  inflight_until INTEGER NOT NULL DEFAULT 0 CHECK (inflight_until >= 0),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK (expires_at > created_at)
)`;
export const BUSY_MS = 5000;
const lockWait = new Int32Array(new SharedArrayBuffer(4));

export function enableWal(db) {
  const deadline = performance.now() + BUSY_MS;
  for (;;) {
    try { db.exec('PRAGMA journal_mode=WAL'); return; }
    catch (error) {
      // SQLite may bypass busy_timeout when two writers both try to upgrade DELETE to WAL.
      if (error.errcode !== 5 || performance.now() >= deadline) throw error;
      Atomics.wait(lockWait, 0, 0, 5);
    }
  }
}

export const V3_COLUMNS = {
  pending: 'session path revision fingerprint created_at expires_at notified',
  plan_notices: 'session fingerprint notified created_at expires_at',
  load_state: 'session assessed loaded notified skip_count last_prompt_hash inflight_token inflight_until created_at expires_at',
};

const LOAD_ZERO_DEFAULTS = ['assessed', 'loaded', 'notified', 'skip_count', 'inflight_until'];

export function requireV3(db) {
  if (![0, 3].includes(db.prepare('PRAGMA user_version').get().user_version)) {
    throw new Error('Incompatible impact database schema version; expected complete v3.');
  }
  for (const [table, columns] of Object.entries(V3_COLUMNS)) {
    const rows = db.prepare(`PRAGMA table_info(${table})`).all();
    const expected = columns.split(' ');
    if (rows.length !== expected.length || rows.some(({ name, pk, notnull, dflt_value }) =>
      !expected.includes(name) || pk !== (name === 'session' ? 1 : table === 'pending' && name === 'path' ? 2 : 0)
      || (table === 'load_state' && (LOAD_ZERO_DEFAULTS.includes(name) ? notnull !== 1 || dflt_value !== '0'
        : ['created_at', 'expires_at'].includes(name) && notnull !== 1)))) {
      throw new Error(`Incompatible impact database schema; expected complete v3 table ${table}.`);
    }
  }
}

function rejectOrphanSidecars(path) {
  if (['-wal', '-shm', '-journal'].some(suffix => lstatSync(path + suffix, { throwIfNoEntry: false })) && !existsSync(path)) {
    throw new Error(`Orphan SQLite sidecars at ${path}; preserve/quarantine before creating an impact store.`);
  }
}

export function publishFresh(path) {
  rejectOrphanSidecars(path);
  const parent = dirname(path);
  mkdirSync(parent, { recursive: true });
  const dir = mkdtempSync(join(parent, '.impact-'));
  const temporary = join(dir, 'impact.sqlite');
  try {
    const db = new DatabaseSync(temporary);
    try {
      db.exec(`BEGIN IMMEDIATE; ${CREATE_PENDING}; ${CREATE_PLAN_NOTICES}; ${CREATE_LOAD_STATE}; PRAGMA user_version=3; COMMIT;`);
      enableWal(db);
    } finally { db.close(); }
    // Publish only the complete schema; racing JS/Python creators must not overwrite the winner.
    rejectOrphanSidecars(path);
    try { linkSync(temporary, path); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

// Compare the shipped DDL, not just column names: never run DDL on a partial or custom store.
const ttl = ', created_at INTEGER, expires_at INTEGER';
const notification = ', notified INTEGER NOT NULL DEFAULT 0';
const normal = sql => sql.toLowerCase().replace(/\s*([(),])\s*/g, '$1').replace(/\s+/g, ' ');
const layouts = [
  [CREATE_PENDING.replace(ttl + notification, '')],
  [CREATE_PENDING.replace(notification, '')],
  [CREATE_PENDING, CREATE_PLAN_NOTICES],
].map(layout => layout.map(normal));

function legacyLayout(db) {
  if (db.prepare('PRAGMA user_version').get().user_version !== 0 || db.prepare('PRAGMA application_id').get().application_id !== 0) return -1;
  const rows = db.prepare('SELECT sql FROM sqlite_schema WHERE sql IS NOT NULL ORDER BY name').all();
  return layouts.findIndex(layout => rows.length === layout.length && rows.every(({ sql }, i) => normal(sql) === layout[i]));
}

function migrate(path, uri) {
  const db = new DatabaseSync(uri + '?mode=rw', { timeout: BUSY_MS });
  try {
    db.exec('BEGIN IMMEDIATE');
    const layout = legacyLayout(db);
    if (layout !== -1) {
      // A separate SQLite reader sees the locked, committed snapshot including WAL frames.
      const backup = join(mkdtempSync(join(dirname(path), '.impact-before-v3-')), 'impact.sqlite');
      const reader = new DatabaseSync(path, { readOnly: true, timeout: BUSY_MS });
      try { reader.prepare('VACUUM INTO ?').run(backup); } finally { reader.close(); }
      if (layout === 0) {
        db.exec('ALTER TABLE pending ADD COLUMN created_at INTEGER; ALTER TABLE pending ADD COLUMN expires_at INTEGER');
        const now = Date.now();
        db.prepare('UPDATE pending SET created_at=?, expires_at=?').run(now, now + RETENTION_MS);
      }
      if (layout < 2) db.exec('ALTER TABLE pending ADD COLUMN notified INTEGER NOT NULL DEFAULT 0; ' + CREATE_PLAN_NOTICES);
      db.exec(CREATE_LOAD_STATE + '; PRAGMA user_version=3');
    }
    requireV3(db); // Another opener may already have migrated it.
    db.exec('COMMIT');
    enableWal(db);
  } finally { db.close(); } // Closing rolls back an uncommitted migration.
}

export function openImpactReader(path) {
  if (!existsSync(path)) return undefined;
  const uri = pathToFileURL(path).href;
  const open = () => new DatabaseSync(existsSync(path + '-wal') || existsSync(path + '-journal') ? path : uri + '?immutable=1',
    { readOnly: true, timeout: BUSY_MS });
  const db = open();
  try {
    db.exec('BEGIN');
    try { requireV3(db); db.exec('COMMIT'); return db; }
    catch (error) { if (legacyLayout(db) === -1) throw error; }
  } catch (error) { db.close(); throw error; }
  db.close();
  migrate(path, uri);
  return open();
}
