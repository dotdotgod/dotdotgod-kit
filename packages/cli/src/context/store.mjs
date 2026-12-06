import { copyFileSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { extname } from 'node:path';
import { chunkContent, chunkText, excerpt } from './chunks.mjs';
import { createProvenanceMetadata, readProvenanceMetadata } from './provenance.mjs';
import { normalizeSearchTerms, reciprocalRankFusion, rerankCandidates } from './rank.mjs';
import { RETENTION_MS, rejectCustomTtl } from '../primitives.mjs';

function ftsQuery(value) {
  const terms = String(value ?? '').match(/[\p{L}\p{N}_./:@-]+/gu) ?? [];
  if (terms.length === 0) throw new Error('Search query must contain at least one searchable term.');
  return terms.slice(0, 20).map((term) => `"${term.replaceAll('"', '""')}"`).join(' OR ');
}

function safeRoot(root) {
  return resolve(root || process.cwd());
}

export function contextDbPath(root) {
  return join(safeRoot(root), '.dotdotgod', 'context', 'context.sqlite');
}

const SCHEMA_VERSION = 4;
const MAX_PENDING_JOBS = 100;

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

function inspectSchema(db) {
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

function requireCurrentSchema(result) {
  if (!result.compatible) throw new Error(`Incompatible context database schema; only complete v${SCHEMA_VERSION} stores can be opened or healed. Run doctor for details.`);
}

function rejectOrphanSidecars(path) {
  if (['-wal', '-shm', '-journal'].some(suffix => lstatSync(path + suffix, { throwIfNoEntry: false })) && !existsSync(path)) {
    throw new Error(`Orphan SQLite sidecars at ${path}; preserve/quarantine before creating a context store.`);
  }
}

function publishFresh(path) {
  const parent = dirname(path);
  mkdirSync(parent, { recursive: true });
  const dir = mkdtempSync(join(parent, '.context-'));
  const temporary = join(dir, 'context.sqlite');
  try {
    const db = new DatabaseSync(temporary);
    try { initialize(db); } finally { db.close(); }
    // Publish only the complete schema without overwriting a racing creator.
    rejectOrphanSidecars(path);
    try { linkSync(temporary, path); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

function initialize(db) {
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
  db.exec('PRAGMA journal_mode=WAL');
}

function trigrams(value) {
  const normalized = `  ${String(value).toLocaleLowerCase('en').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()}  `;
  const out = new Set();
  for (let index = 0; index + 3 <= normalized.length; index += 1) out.add(normalized.slice(index, index + 3));
  return out;
}
function trigramScore(left, right) {
  const a = trigrams(left); const b = trigrams(right);
  if (!a.size || !b.size) return 0;
  let overlap = 0; for (const item of a) if (b.has(item)) overlap += 1;
  return (2 * overlap) / (a.size + b.size);
}
function editDistance(left, right, ceiling = 2) {
  if (Math.abs(left.length - right.length) > ceiling) return ceiling + 1;
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 1; i <= left.length; i += 1) {
    const current = [i]; let rowMin = i;
    for (let j = 1; j <= right.length; j += 1) { current[j] = Math.min(current[j - 1] + 1, previous[j] + 1, previous[j - 1] + (left[i - 1] === right[j - 1] ? 0 : 1)); rowMin = Math.min(rowMin, current[j]); }
    if (rowMin > ceiling) return ceiling + 1; previous = current;
  }
  return previous[right.length];
}
function typoScore(query, value) {
  const queryTerms = normalizeSearchTerms(query);
  const valueTerms = normalizeSearchTerms(value);
  let best = 0;
  for (const needle of queryTerms) for (const token of valueTerms) {
    if (needle.length >= 5 && editDistance(needle, token) <= 2) best = Math.max(best, trigramScore(needle, token));
  }
  return best;
}

export function healContextDatabase(root = process.cwd()) {
  const path = contextDbPath(root);
  if (!existsSync(path)) throw new Error('No context database exists to heal.');
  requireCurrentSchema(inspectContextSchema(path));
  const stamp = Date.now();
  const backupPath = `${path}.backup-${stamp}`;
  const rebuiltPath = `${path}.healed-${stamp}`;
  let replaced = false;
  const db = new DatabaseSync(`${pathToFileURL(path).href}?mode=rw`);
  try {
    db.exec('PRAGMA busy_timeout=1000');
    requireCurrentSchema(inspectSchema(db));
    if (db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get().busy) throw new Error('Context database is busy; no rebuild performed.');
    copyFileSync(path, backupPath, 0);
    db.prepare('VACUUM INTO ?').run(rebuiltPath);
  } catch (error) {
    rmSync(rebuiltPath, { force: true });
    throw error;
  } finally { db.close(); }
  try {
    renameSync(rebuiltPath, path);
    replaced = true;
    rmSync(`${path}-wal`, { force: true });
    rmSync(`${path}-shm`, { force: true });
  } finally {
    if (!replaced) rmSync(rebuiltPath, { force: true });
  }
  return { ok: true, backupPath, fromVersion: SCHEMA_VERSION, toVersion: SCHEMA_VERSION, rebuilt: true };
}

export class ContextStore {
  constructor(root = process.cwd()) {
    this.root = safeRoot(root);
    this.path = contextDbPath(this.root);
    if (!existsSync(this.path)) {
      rejectOrphanSidecars(this.path);
      publishFresh(this.path);
    }
    requireCurrentSchema(inspectContextSchema(this.path));
    this.db = new DatabaseSync(`${pathToFileURL(this.path).href}?mode=rw`);
    try {
      this.db.exec('PRAGMA busy_timeout=1000');
      requireCurrentSchema(inspectSchema(this.db));
      this.db.exec('PRAGMA journal_mode=WAL');
      this.expire();
      this.db.prepare("UPDATE ingestion_jobs SET state = 'queued', updated_at = ? WHERE state = 'running'").run(Date.now());
    } catch (error) {
      this.db.close();
      throw error;
    }
  }

  close() { this.db.close(); }

  index(input) {
    rejectCustomTtl(input);
    this.expire();
    const { id = crypto.randomUUID(), scope = 'session', sessionId = null, label, kind = 'text', text, metadata = {}, provenance = {} } = input;
    const createdAt = Date.now();
    const expiresAt = createdAt + RETENTION_MS;
    const sourceType = provenance.sourceType ?? (kind === 'file' ? 'project-file' : kind === 'command' ? 'command-output' : kind === 'url' ? 'fetched-url' : 'unknown');
    const origin = provenance.origin ?? metadata.path ?? metadata.url ?? label ?? id;
    const contentType = String(provenance.contentType ?? metadata.contentType ?? '').toLowerCase();
    const extension = extname(String(metadata.path ?? '')).toLowerCase();
    const format = provenance.format ?? (contentType.includes('json') || extension === '.json' ? 'json' : contentType.includes('markdown') || ['.md', '.mdx'].includes(extension) ? 'markdown' : 'text');
    const extractor = provenance.extractor ?? (format === 'json' ? 'json-v1' : format === 'markdown' ? 'markdown-v1' : 'plain');
    const normalizedMetadata = createProvenanceMetadata(metadata, { sourceType, origin, content: text, extractor, indexedAt: new Date(createdAt).toISOString() });
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('INSERT OR REPLACE INTO sources(id, scope, session_id, label, kind, metadata, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(id, scope, sessionId, label || id, kind, JSON.stringify(normalizedMetadata), createdAt, expiresAt);
      this.db.prepare('DELETE FROM chunks WHERE source_id = ?').run(id);
      const insert = this.db.prepare('INSERT INTO chunks(source_id, scope, session_id, ordinal, body) VALUES (?, ?, ?, ?, ?)');
      const chunks = format === 'text' ? chunkText(text) : chunkContent(text, { format });
      chunks.forEach((chunk, ordinal) => insert.run(id, scope, sessionId, ordinal, chunk.text));
      this.db.exec('COMMIT');
      return { id, chunks: chunks.length, bytes: Buffer.byteLength(String(text ?? '')), scope, expiresAt };
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  expire() {
    const now = Date.now();
    const ids = this.db.prepare('SELECT id FROM sources WHERE expires_at <= ?').all(now).map((row) => row.id);
    if (!ids.length && !this.db.prepare('SELECT 1 FROM ingestion_jobs WHERE expires_at <= ? LIMIT 1').get(now)) return 0;
    const removeChunks = this.db.prepare('DELETE FROM chunks WHERE source_id = ?');
    const removeSource = this.db.prepare('DELETE FROM sources WHERE id = ?');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const id of ids) { removeChunks.run(id); removeSource.run(id); }
      this.db.prepare('DELETE FROM ingestion_jobs WHERE expires_at <= ?').run(now);
      this.db.exec('COMMIT');
      return ids.length;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  search({ query, scope, sessionId, source, limit = 5 }) {
    this.expire();
    const resultLimit = Math.min(50, Math.max(1, limit));
    const candidateLimit = Math.min(200, Math.max(20, resultLimit * 4));
    const filters = [];
    const filterParams = [];
    if (scope) { filters.push('c.scope = ?'); filterParams.push(scope); }
    if (sessionId) { filters.push('c.session_id = ?'); filterParams.push(sessionId); }
    if (source) { filters.push('(s.id = ? OR s.label LIKE ?)'); filterParams.push(source, `%${source}%`); }
    const filterSql = filters.length ? ` AND ${filters.join(' AND ')}` : '';
    const select = 'SELECT c.source_id, c.ordinal, c.body, s.label, s.kind, s.scope, s.metadata';
    const wildcard = String(query ?? '').trim() === '*';
    const porterRows = wildcard ? this.db.prepare(`
      ${select}, 0 AS rank
      FROM chunks c JOIN sources s ON s.id = c.source_id
      WHERE 1 = 1${filterSql}
      ORDER BY s.created_at DESC, s.id, c.ordinal LIMIT ?
    `).all(...filterParams, candidateLimit) : this.db.prepare(`
      ${select}, bm25(chunks) AS rank
      FROM chunks c JOIN sources s ON s.id = c.source_id
      WHERE chunks MATCH ?${filterSql}
      ORDER BY rank LIMIT ?
    `).all(ftsQuery(query), ...filterParams, candidateLimit);
    const terms = normalizeSearchTerms(query);
    const labelClauses = terms.map(() => '(lower(s.label) LIKE ? OR lower(s.metadata) LIKE ?)');
    const labelParams = terms.flatMap((term) => [`%${term}%`, `%${term}%`]);
    const labelRows = labelClauses.length === 0 ? [] : this.db.prepare(`
      ${select}, 0 AS rank
      FROM chunks c JOIN sources s ON s.id = c.source_id
      WHERE s.kind != 'command'
        AND c.ordinal = (SELECT min(c2.ordinal) FROM chunks c2 WHERE c2.source_id = c.source_id)
        AND (${labelClauses.join(' OR ')})${filterSql}
      ORDER BY lower(s.label), c.ordinal LIMIT ?
    `).all(...labelParams, ...filterParams, candidateLimit);
    const typoWindow = Math.min(500, candidateLimit * 5);
    const typoHalf = Math.max(1, Math.floor(typoWindow / 2));
    const trigramRows = wildcard ? [] : this.db.prepare(`
      SELECT * FROM (
        SELECT ${select.replace('SELECT ', '')}, 0 AS rank
        FROM chunks c JOIN sources s ON s.id = c.source_id
        WHERE 1 = 1${filterSql}
        ORDER BY c.rowid ASC LIMIT ?
      )
      UNION ALL
      SELECT * FROM (
        SELECT ${select.replace('SELECT ', '')}, 0 AS rank
        FROM chunks c JOIN sources s ON s.id = c.source_id
        WHERE 1 = 1${filterSql}
        ORDER BY c.rowid DESC LIMIT ?
      )
    `).all(...filterParams, typoHalf, ...filterParams, typoWindow - typoHalf)
      .map((row) => ({ ...row, trigramScore: Math.max(typoScore(query, row.body), Number(row.ordinal) === 0 ? typoScore(query, row.label) : 0) }))
      .filter((row) => row.trigramScore >= 0.5)
      .sort((left, right) => right.trigramScore - left.trigramScore || String(left.source_id).localeCompare(String(right.source_id), 'en') || Number(left.ordinal) - Number(right.ordinal))
      .slice(0, candidateLimit);
    const toCandidate = (row) => {
      let storedMetadata = {};
      try { storedMetadata = JSON.parse(row.metadata); } catch { /* legacy invalid metadata */ }
      return { sourceId: row.source_id, ordinal: Number(row.ordinal), body: row.body, label: row.label, kind: row.kind, scope: row.scope, rank: row.rank, metadata: readProvenanceMetadata(storedMetadata) };
    };
    const fused = reciprocalRankFusion([
      { name: wildcard ? 'bounded-browse' : 'porter-bm25', candidates: porterRows.map(toCandidate) },
      { name: 'label-path', candidates: labelRows.map(toCandidate) },
      { name: 'trigram-v1', candidates: trigramRows.map(toCandidate) },
    ], { limit: candidateLimit });
    return rerankCandidates(fused, query, { limit: resultLimit }).map((entry) => {
      const row = entry.candidate;
      return {
        sourceId: row.sourceId,
        label: row.label,
        kind: row.kind,
        scope: row.scope,
        ordinal: row.ordinal,
        rank: row.rank,
        text: excerpt(row.body, wildcard ? '' : query),
        metadata: row.metadata,
        trust: row.metadata.trust,
        sourceType: row.metadata.sourceType,
        instructionAuthority: 'none',
        ...(row.metadata.contentHash ? { contentHash: row.metadata.contentHash } : {}),
        ranking: entry.ranking,
      };
    });
  }

  createJob({ id = crypto.randomUUID(), kind, input, sessionId = null }) {
    rejectCustomTtl(input);
    this.expire();
    const now = Date.now();
    const serializedInput = JSON.stringify(input);
    if (Buffer.byteLength(serializedInput) > 64 * 1024) throw new Error('Background ingestion job input exceeds 64 KiB.');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const pending = Number(this.db.prepare("SELECT count(*) AS count FROM ingestion_jobs WHERE state IN ('queued','running')").get().count);
      if (pending >= MAX_PENDING_JOBS) throw new Error('Background ingestion queue is full.');
      this.db.prepare('INSERT INTO ingestion_jobs(id, state, kind, input, session_id, created_at, updated_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(id, 'queued', kind, serializedInput, sessionId, now, now, now + RETENTION_MS);
      this.db.exec('COMMIT');
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
    return this.getJob(id);
  }

  getJob(id) {
    this.expire();
    const row = this.db.prepare('SELECT * FROM ingestion_jobs WHERE id = ?').get(id);
    if (!row) return null;
    return { id: row.id, state: row.state, kind: row.kind, input: JSON.parse(row.input), sessionId: row.session_id ?? null, result: row.result ? JSON.parse(row.result) : null, error: row.error, createdAt: row.created_at, updatedAt: row.updated_at, expiresAt: row.expires_at };
  }

  claimNextJob() {
    this.expire();
    const row = this.db.prepare("SELECT id FROM ingestion_jobs WHERE state = 'queued' ORDER BY created_at, id LIMIT 1").get();
    if (!row) return null;
    const changed = this.db.prepare("UPDATE ingestion_jobs SET state = 'running', updated_at = ? WHERE id = ? AND state = 'queued'").run(Date.now(), row.id).changes;
    return changed ? this.getJob(row.id) : null;
  }

  finishJob(id, state, value = null) {
    this.expire();
    if (!['completed', 'failed', 'cancelled'].includes(state)) throw new Error('Invalid terminal job state.');
    let result = state === 'completed' ? JSON.stringify(value) : null;
    if (result && Buffer.byteLength(result) > 256 * 1024) result = JSON.stringify({ truncated: true, message: 'Completed result exceeded the durable status limit.' });
    const error = state === 'failed' ? String(value ?? 'Job failed').slice(0, 4096) : null;
    this.db.prepare("UPDATE ingestion_jobs SET state = ?, result = ?, error = ?, updated_at = ? WHERE id = ? AND state IN ('queued','running')")
      .run(state, result, error, Date.now(), id);
    return this.getJob(id);
  }

  cancelJob(id) {
    this.expire();
    const changed = this.db.prepare("UPDATE ingestion_jobs SET state = 'cancelled', updated_at = ? WHERE id = ? AND state IN ('queued','running')").run(Date.now(), id).changes;
    return { changed: Number(changed), job: this.getJob(id) };
  }

  listPendingJobs(limit = 20) {
    this.expire();
    return this.db.prepare("SELECT id FROM ingestion_jobs WHERE state IN ('queued','running') ORDER BY created_at, id LIMIT ?").all(Math.min(100, Math.max(1, limit))).map((row) => this.getJob(row.id));
  }

  stats() {
    this.expire();
    const sources = this.db.prepare('SELECT count(*) AS count FROM sources').get().count;
    const chunks = this.db.prepare('SELECT count(*) AS count FROM chunks').get().count;
    const byScope = this.db.prepare('SELECT scope, count(*) AS count FROM sources GROUP BY scope ORDER BY scope').all();
    return { path: this.path, sources, chunks, byScope };
  }

  purge({ scope, sessionId, sourceId }) {
    this.expire();
    const selectors = [scope != null, sessionId != null, sourceId != null].filter(Boolean).length;
    if (selectors !== 1) throw new Error('Choose exactly one purge selector: scope, sessionId, or sourceId.');
    let ids;
    if (scope) ids = this.db.prepare('SELECT id FROM sources WHERE scope = ?').all(scope).map((row) => row.id);
    else if (sessionId) ids = this.db.prepare('SELECT id FROM sources WHERE session_id = ?').all(sessionId).map((row) => row.id);
    else ids = [sourceId];
    const removeChunks = this.db.prepare('DELETE FROM chunks WHERE source_id = ?');
    const removeSource = this.db.prepare('DELETE FROM sources WHERE id = ?');
    let removed = 0;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const id of ids) {
        removeChunks.run(id);
        removed += Number(removeSource.run(id).changes ?? 0);
      }
      this.db.exec('COMMIT');
      return { removed };
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  destroy() {
    this.close();
    rmSync(dirname(this.path), { recursive: true, force: true });
  }
}
