import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

export const SCHEMA_VERSION = 4;

const TABLE_COLUMNS = {
  sources: 'id scope session_id label kind metadata created_at expires_at',
  chunks: 'source_id scope session_id ordinal body',
  ingestion_jobs: 'id state kind input result error created_at updated_at session_id expires_at',
  schema_migrations: 'version applied_at',
};
const REQUIRED_NOT_NULL = {
  sources: ['scope', 'label', 'kind', 'metadata', 'created_at'],
  ingestion_jobs: ['state', 'kind', 'input', 'created_at', 'updated_at'],
  schema_migrations: ['applied_at'],
};
const REQUIRED_INDEXES = {
  ingestion_jobs_state_created: ['ingestion_jobs', 'state created_at'],
  ingestion_jobs_expiry: ['ingestion_jobs', 'expires_at'],
  sources_expiry: ['sources', 'expires_at'],
};

export function inspectContextSchema(path) {
  // Read active WAL state, but don't create sidecars for a checkpointed store.
  const active = existsSync(`${path}-wal`) || existsSync(`${path}-journal`);
  const uri = active ? path : `${pathToFileURL(path).href}?immutable=1`;
  const db = new DatabaseSync(uri, { readOnly: true });
  try { return inspectSchema(db); } finally { db.close(); }
}

export function inspectSchema(db) {
  const objects = new Map(db.prepare('SELECT name, type, tbl_name, sql FROM sqlite_schema').all().map(row => [row.name, row]));
  const missing = [...Object.keys(TABLE_COLUMNS), ...['data', 'idx', 'content', 'docsize', 'config'].map(name => `chunks_${name}`)]
    .filter(name => objects.get(name)?.type !== 'table');
  const invalid = [];
  for (const [name, columns] of Object.entries(TABLE_COLUMNS)) {
    if (missing.includes(name)) continue;
    const rows = db.prepare(`PRAGMA table_info(${name})`).all();
    if (rows.map(row => row.name).join(' ') !== columns
      || (name !== 'chunks' && rows.some((row, i) => row.pk !== (i === 0 ? 1 : 0)))
      || rows.some(row => REQUIRED_NOT_NULL[name]?.includes(row.name) && row.notnull !== 1)) invalid.push(name);
  }
  const chunkSql = objects.get('chunks')?.sql?.toLowerCase() ?? '';
  if (!missing.includes('chunks') && (!chunkSql.includes('using fts5') || !chunkSql.includes("tokenize='porter unicode61'"))) invalid.push('chunks');
  for (const [name, [table, columns]] of Object.entries(REQUIRED_INDEXES)) {
    if (!objects.has(name)) missing.push(name);
    else if (objects.get(name).type !== 'index' || objects.get(name).tbl_name !== table
      || db.prepare(`PRAGMA index_info(${name})`).all().map(row => row.name).join(' ') !== columns) invalid.push(name);
  }
  const versions = missing.includes('schema_migrations') || invalid.includes('schema_migrations') ? []
    : db.prepare('SELECT version FROM schema_migrations ORDER BY version').all().map(row => row.version);
  const schemaProfile = versions.at(-1) ?? null;
  const ledger = versions.join(',');
  return { compatible: missing.length === 0 && invalid.length === 0 && (ledger === String(SCHEMA_VERSION) || ledger === '1,2,3,4'), schemaProfile, missing, invalid };
}

export function requireCurrentSchema(result) {
  if (!result.compatible) throw new Error(`Incompatible context database schema; only complete v${SCHEMA_VERSION} stores can be opened or healed. Run doctor for details.`);
}

export function initializeContextSchema(db) {
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec(`
    CREATE TABLE sources (
      id TEXT PRIMARY KEY,
      scope TEXT NOT NULL,
      session_id TEXT,
      label TEXT NOT NULL,
      kind TEXT NOT NULL,
      metadata TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER
    );
    CREATE VIRTUAL TABLE chunks USING fts5(
      source_id UNINDEXED,
      scope UNINDEXED,
      session_id UNINDEXED,
      ordinal UNINDEXED,
      body,
      tokenize='porter unicode61'
    );
    CREATE TABLE ingestion_jobs (
      id TEXT PRIMARY KEY, state TEXT NOT NULL CHECK(state IN ('queued','running','completed','failed','cancelled')),
      kind TEXT NOT NULL, input TEXT NOT NULL, result TEXT, error TEXT,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, session_id TEXT, expires_at INTEGER
    );
    CREATE INDEX ingestion_jobs_state_created ON ingestion_jobs(state, created_at);
    CREATE INDEX ingestion_jobs_expiry ON ingestion_jobs(expires_at);
    CREATE INDEX sources_expiry ON sources(expires_at);
    CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL);
    `);
    db.prepare('INSERT INTO schema_migrations(version, applied_at) VALUES (?, ?)').run(SCHEMA_VERSION, Date.now());
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}
