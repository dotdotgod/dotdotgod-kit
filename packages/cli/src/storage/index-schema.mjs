import { randomUUID } from 'node:crypto';

const SCHEMA_VERSION = '1';
const schema = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS files (
  path TEXT PRIMARY KEY, dir_path TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('doc','code','other')),
  mtime_ms REAL NOT NULL, size INTEGER NOT NULL, ino TEXT NOT NULL, sha256 TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('parsed','partial','unsupported','failed')), language TEXT, line_count INTEGER NOT NULL,
  source_length INTEGER NOT NULL, imports_json TEXT NOT NULL, updated_at INTEGER NOT NULL,
  doc_origin TEXT, doc_raw TEXT, doc_symlink INTEGER, doc_dev TEXT, doc_ctime TEXT
);
CREATE INDEX IF NOT EXISTS files_dir ON files(dir_path);
CREATE INDEX IF NOT EXISTS files_kind ON files(kind,status,path);
CREATE TABLE IF NOT EXISTS dir_hashes (
  dir_path TEXT PRIMARY KEY, parent TEXT NOT NULL, merkle_hash TEXT NOT NULL, child_count INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS dirs_parent ON dir_hashes(parent);
CREATE TABLE IF NOT EXISTS symbols (
  id TEXT PRIMARY KEY, path TEXT NOT NULL, name TEXT NOT NULL, name_lower TEXT NOT NULL,
  qualified_name TEXT NOT NULL, qualified_name_lower TEXT NOT NULL, owner_id TEXT, kind TEXT NOT NULL,
  signature TEXT NOT NULL, documentation TEXT NOT NULL, start_line INTEGER NOT NULL, end_line INTEGER NOT NULL,
  decl_start_line INTEGER NOT NULL, decl_start_offset INTEGER NOT NULL, decl_end_offset INTEGER NOT NULL,
  body_start_line INTEGER, body_end_line INTEGER, body_start_offset INTEGER, body_end_offset INTEGER, source_hash TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS symbols_path ON symbols(path);
CREATE INDEX IF NOT EXISTS symbols_name ON symbols(name_lower);
CREATE INDEX IF NOT EXISTS symbols_qname ON symbols(qualified_name_lower);
CREATE TABLE IF NOT EXISTS chunks (
  id TEXT PRIMARY KEY, corpus TEXT NOT NULL CHECK(corpus IN ('docs','code')), path TEXT NOT NULL, heading TEXT NOT NULL,
  part INTEGER, kind TEXT NOT NULL CHECK(kind IN ('document','symbol')), fingerprint TEXT NOT NULL, text TEXT NOT NULL, meta_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS chunks_path ON chunks(path);
CREATE INDEX IF NOT EXISTS chunks_fp ON chunks(fingerprint);
CREATE INDEX IF NOT EXISTS chunks_corpus ON chunks(corpus);
CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
  chunk_id UNINDEXED, corpus UNINDEXED, path, names, body, tokenize='unicode61 remove_diacritics 2'
);
CREATE TABLE IF NOT EXISTS vectors (
  id INTEGER PRIMARY KEY AUTOINCREMENT, profile_fp TEXT NOT NULL, fingerprint TEXT NOT NULL, dimensions INTEGER NOT NULL,
  vec_f32 BLOB NOT NULL, updated_at INTEGER NOT NULL, UNIQUE(profile_fp, fingerprint)
);
CREATE TABLE IF NOT EXISTS corpus_fingerprints (
  profile_fp TEXT NOT NULL, corpus TEXT NOT NULL, fingerprint TEXT NOT NULL, PRIMARY KEY(profile_fp, corpus, fingerprint)
);
CREATE INDEX IF NOT EXISTS corpus_vector ON corpus_fingerprints(profile_fp, fingerprint);
CREATE INDEX IF NOT EXISTS corpus_chunk ON corpus_fingerprints(corpus, fingerprint);
CREATE TABLE IF NOT EXISTS pending_corpora (
  profile_fp TEXT NOT NULL, corpus TEXT NOT NULL, fingerprint TEXT NOT NULL, PRIMARY KEY(profile_fp,corpus,fingerprint)
);
CREATE INDEX IF NOT EXISTS pending_vector ON pending_corpora(profile_fp, fingerprint);
CREATE TABLE IF NOT EXISTS hnsw_nodes (
  profile_fp TEXT NOT NULL, node_id INTEGER NOT NULL, fingerprint TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0 CHECK(deleted IN (0,1)),
  PRIMARY KEY(profile_fp, node_id), UNIQUE(profile_fp, fingerprint)
);
CREATE INDEX IF NOT EXISTS hnsw_active ON hnsw_nodes(profile_fp, deleted);
CREATE TABLE IF NOT EXISTS dirty_queue (path TEXT PRIMARY KEY, reason TEXT NOT NULL, enqueued_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS dirty_queue_time ON dirty_queue(enqueued_at,path);
`;

const V1_TABLES = 'meta files dir_hashes symbols chunks chunks_fts vectors corpus_fingerprints pending_corpora hnsw_nodes dirty_queue'.split(' ');
const FILE_COLUMNS = 'path dir_path kind mtime_ms size ino sha256 status language line_count source_length imports_json updated_at doc_origin doc_raw doc_symlink doc_dev doc_ctime';

export function assertCurrentSchema(store) {
  const tables = new Set(store.sql("SELECT name FROM sqlite_schema WHERE type='table'").all().map(({ name }) => name));
  // Inserts into files are positional, including the five flex columns.
  const columns = store.sql('PRAGMA table_xinfo(files)').all().map(({ name }) => name).join(' ');
  if (store.meta('schema_version') !== SCHEMA_VERSION || !V1_TABLES.every(name => tables.has(name)) || columns !== FILE_COLUMNS) {
    throw new Error('Unsupported incremental index schema. Preserve/quarantine index.sqlite and its sidecars, then run dotdotgod index.');
  }
}

export function initializeIndexSchema(store) {
  store.transaction(() => {
    store.db.exec(schema);
    store.setMeta('schema_version', SCHEMA_VERSION);
    store.setMeta('instance', randomUUID());
  });
}
