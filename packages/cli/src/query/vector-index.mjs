import { readMemoryConfig } from '../memory/config.mjs';
import { documentationChunks, refreshDocs } from '../storage/change-detector.mjs';
import { chunkCorpus, openReadOnly } from '../storage/index-store.mjs';
import { vectorCacheSession } from './cache-session.mjs';
import { resolveEmbedder } from './embedder.mjs';
import { isValidNormalizedVectorValues, profileFingerprint } from './store.mjs';

const EMBED_BATCH_SIZE = 16;

export function assertVector(vector, dimensions, label) {
  if (!vector || vector.length !== dimensions || !isValidNormalizedVectorValues(vector, dimensions)) throw new Error(`${label} must be a finite normalized ${dimensions}-dimensional vector.`);
}

export function cosineScore(left, vectors, offset = 0, dimensions = left?.length) {
  assertVector(left, dimensions, 'Query vector');
  const right = vectors?.subarray ? vectors.subarray(offset, offset + dimensions) : vectors?.slice(offset, offset + dimensions);
  assertVector(right, dimensions, 'Passage vector');
  let score = 0;
  for (let index = 0; index < dimensions; index += 1) score += left[index] * right[index];
  return Math.max(-1, Math.min(1, score));
}

export function rankVectorFiles(queryVector, index) {
  const dimensions = index?.manifest?.dimensions ?? queryVector?.length;
  assertVector(queryVector, dimensions, 'Query vector');
  if (!index || !Array.isArray(index.chunks) || index.vectors?.length !== index.chunks.length * dimensions || !isValidNormalizedVectorValues(index.vectors, dimensions)) throw new Error('Vector index contains invalid passage vectors.');
  const ranked = index.chunks.map((chunk, position) => ({ ...chunk, vectorScore: cosineScore(queryVector, index.vectors, position * dimensions, dimensions) }))
    .sort((left, right) => right.vectorScore - left.vectorScore || left.path.localeCompare(right.path) || left.id.localeCompare(right.id));
  const results = []; const seen = new Set();
  for (const chunk of ranked) if (!seen.has(chunk.path)) { seen.add(chunk.path); results.push(chunk); }
  return results;
}

export async function awaitEmbedding(signal, start) {
  if (!signal) return start();
  signal.throwIfAborted();
  let abort;
  const cancelled = new Promise((_, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
  });
  try {
    const result = await Promise.race([cancelled, Promise.resolve().then(() => {
      signal.throwIfAborted();
      return start();
    })]);
    signal.throwIfAborted();
    return result;
  } finally { signal.removeEventListener('abort', abort); }
}

export async function buildVectorIndex(root, embedOrOptions = {}) {
  const options = typeof embedOrOptions === 'function' ? { embed: embedOrOptions } : embedOrOptions;
  const { signal } = options;
  const resolved = await awaitEmbedding(signal, () => resolveEmbedder(root, options));
  const { embed } = resolved;
  if (signal) resolved.embed = (...args) => awaitEmbedding(signal, () => embed(...args));
  signal?.throwIfAborted();
  const config = readMemoryConfig(root);
  const exclude = config.load.documentationSummary.exclude;
  let chunks = options.chunks;
  if (!chunks) {
    const reader = openReadOnly(root);
    try { chunks = documentationChunks(root, config, reader, true, signal); }
    finally { reader?.close(); }
  }
  const refreshed = options.corpora ?? (options.chunks ? [...new Set(chunks.map(chunkCorpus))] : ['docs']);
  const updateDocs = !options.chunks || options.refreshDocs;
  const refresh = updateDocs || options.refreshOutlines ? (store) => {
    options.refreshOutlines?.(store);
    if (updateDocs) refreshDocs(root, store, config);
  } : null;
  return vectorCacheSession(root, resolved.identity, async (session, diagnostics) => {
    signal?.throwIfAborted();
    let dimensions;
    const rows = new Array(chunks.length);
    const missing = [];
    const counters = Object.fromEntries(refreshed.map((corpus) => [corpus, { chunks: 0, embedded: 0, reused: 0, recovered: 0 }]));
    const corpora = new Map(refreshed.map((corpus) => [corpus, []]));
    chunks.forEach((chunk, index) => {
      const corpus = chunkCorpus(chunk);
      if (!counters[corpus]) throw new Error(`Chunk ${chunk.id} does not belong to a refreshed corpus.`);
      const counts = counters[corpus];
      corpora.get(corpus).push(chunk.fingerprint);
      counts.chunks += 1;
      const old = session.lookup(chunk.fingerprint);
      if (!old) { missing.push({ chunk, index }); counts.embedded += 1; return; }
      dimensions ??= old.dimensions;
      assertVector(old.vector, dimensions, 'Cached passage vector');
      rows[index] = old.vector;
      counts.reused += 1;
      if (!old.committed) counts.recovered += 1;
    });
    const isolated = resolved.profile.provider === 'local' && options.openLocal && !options.embed;
    const staged = [];
    try {
      for (let offset = 0; offset < missing.length; offset += EMBED_BATCH_SIZE) {
        const batch = missing.slice(offset, offset + EMBED_BATCH_SIZE);
        const embedded = await resolved.embed(batch.map(({ chunk }) => chunk.passage), 'document');
        signal?.throwIfAborted();
        if (!Array.isArray(embedded) || embedded.length !== batch.length) throw new Error('Embedder returned an unexpected vector count.');
        const completed = embedded.map((vector, i) => {
          dimensions ??= vector.length;
          assertVector(vector, dimensions, 'Passage vector');
          rows[batch[i].index] = vector;
          return { fingerprint: batch[i].chunk.fingerprint, corpus: chunkCorpus(batch[i].chunk), vector };
        });
        if (isolated) staged.push(...completed);
        else session.save(dimensions, completed);
      }
    } catch (error) {
      if (staged.length && !signal?.aborted) session.save(dimensions, staged);
      throw error;
    }
    signal?.throwIfAborted();
    session.commit(dimensions, staged, corpora, refresh, options.scope === 'shared');
    const vectors = new Float32Array(chunks.length * (dimensions ?? 0));
    rows.forEach((row, index) => vectors.set(row, index * dimensions));
    const storedChunks = chunks.map(({ passage, ...chunk }) => chunk);
    const metadata = { provider: resolved.profile.provider, model: resolved.profile.model, dimensions, profileFingerprint: profileFingerprint(resolved.identity), excluded: exclude, embedded: missing.length, reused: chunks.length - missing.length, diagnostics: { ...diagnostics, corpora: counters } };
    const manifest = { chunks: chunks.length, ...metadata };
    return { chunks: storedChunks, vectors, manifest, embedding: resolved };
  });
}
