import { createHash } from 'node:crypto';
import { addAbortListener } from 'node:events';
import { realpathSync } from 'node:fs';
import { readMemoryConfig } from '../memory/config.mjs';
import { readImpactDocsVectors, readPreparedVectorSnapshot } from '../query/cache-session.mjs';
import { resolveEmbedder } from '../query/embedder.mjs';
import { DEFAULT_EMBEDDING_PROFILE, embeddingProfileIdentity, resolveEmbeddingProfile } from '../query/embedding-config.mjs';
import { isValidNormalizedVectorValues, profileFingerprint } from '../query/store.mjs';
import { documentationChunks, documentationPolicy, inspectDocument, inspectFile, resolveCachedDocument } from '../storage/change-detector.mjs';
import { inspectIndexPath, openReadOnly } from '../storage/index-store.mjs';
import { hasCanonicalSeedSpelling } from './runtime-cache.mjs';
import { buildChangedFileProfile, canonicalizeChangedPath } from './vector-profile.mjs';

export const VECTOR_RELATION_WEIGHT = 2;
export const MAX_VECTOR_EVIDENCE_HEADING_CHARS = 160;
export const MAX_VECTOR_EVIDENCE_CHUNK_ID_CHARS = 200;

function boundedEvidence(value, limit) {
  return typeof value === 'string' ? value.slice(0, limit) : undefined;
}

function disabled(reason) {
  return { status: 'disabled', cacheable: true, vectorToken: reason ? 'not-configured' : 'disabled', diagnostics: { enabled: false, reason } };
}

function unavailable(reason, identity = { cacheable: false }) {
  return { ...identity, status: 'unavailable', diagnostics: { enabled: true, reason } };
}

// Request-local snapshot. Retain only `corpus` in M1 if cacheable; M2 keys on
// vectorToken and must also require a cacheable overlay on a miss.
export function prepareVectorImpactCorpus(root, index, options = {}) {
  options.signal?.throwIfAborted();
  const semantic = index?.memoryConfig?.impactRanking?.semantic ?? {};
  if (semantic.enabled === false || semantic.topKPerFile === 0) return disabled();
  try {
    const { profile, source } = options.profile || options.embed
      ? { profile: options.profile ?? DEFAULT_EMBEDDING_PROFILE, source: options.source ?? 'injected' }
      : resolveEmbeddingProfile(root, options);
    if (!profile) return disabled('Embedding is not configured.');
    const identity = embeddingProfileIdentity(profile);
    const ready = (snapshot) => ({ ...snapshot, status: 'ready', profile, source });
    if (!inspectIndexPath(root).exists) {
      const legacy = readPreparedVectorSnapshot(root, identity, () => documentationChunks(root, readMemoryConfig(root), null), ['docs']);
      return legacy.ready ? ready({ cacheable: false, corpus: legacy }) : unavailable(`Prepared docs vectors: ${legacy.reason}.`);
    }
    const store = openReadOnly(root);
    if (!store) return unavailable('Prepared docs vector store is unavailable.');
    try {
      const base = realpathSync(root);
      const config = readMemoryConfig(base);
      const policy = documentationPolicy(base, config);
      const hashes = new Map(index?.files?.map(({ path, sha256 }) => [path, sha256]));
      const snapshot = readImpactDocsVectors(store, profileFingerprint(identity), path => {
        const entry = resolveCachedDocument(base, store.file(path), config, policy);
        if (!entry) return undefined;
        if (!entry.isSymlink) return hashes.get(path) ?? inspectFile(base, path, null, { verify: true })?.hash;
        return inspectDocument(base, entry, null)?.hash;
      }, options.cachedCorpus);
      return snapshot.corpus ? ready(snapshot) : unavailable(`Prepared docs vectors: ${snapshot.reason}.`, snapshot);
    } finally {
      store.close();
    }
  } catch {
    options.signal?.throwIfAborted();
    return unavailable('Could not read prepared docs vectors or embedding configuration.');
  }
}

async function awaitInference(signal, run) {
  if (!signal) return run();
  signal.throwIfAborted();
  let listener;
  const aborted = new Promise((_, reject) => { listener = addAbortListener(signal, () => reject(signal.reason)); });
  try { return await Promise.race([aborted, run()]); }
  finally { listener[Symbol.dispose](); }
}

const compareMatches = (a, b) => b.vectorScore - a.vectorScore || a.path.localeCompare(b.path) || a.id.localeCompare(b.id);

function exactFileMatches(query, { chunks, vectors }, dimensions, changed, threshold) {
  const best = new Map();
  for (const [position, chunk] of chunks.entries()) {
    if (chunk.path === changed) continue;
    const offset = position * dimensions;
    let dot = 0;
    for (let i = 0; i < dimensions; i += 1) dot += query[i] * vectors[offset + i];
    const vectorScore = Math.max(-1, Math.min(1, dot));
    if (vectorScore < threshold) continue;
    const match = { ...chunk, vectorScore };
    const previous = best.get(chunk.path);
    if (!previous || compareMatches(match, previous) < 0) best.set(chunk.path, match);
  }
  return [...best.values()].sort(compareMatches);
}

async function embedMissingSeeds(root, options, { injected, profile, source, corpus, misses, vectors, dimensions }) {
  const { signal } = options;
  const batch = await awaitInference(signal, async () => {
    const embed = injected ? corpus.embedding?.embed ?? options.embed
      : (await resolveEmbedder(root, { ...options, profile, source })).embed;
    signal?.throwIfAborted();
    return embed(misses.map(({ text }) => text), 'query');
  });
  signal?.throwIfAborted();
  dimensions ??= batch?.[0]?.length;
  if (!Array.isArray(batch) || batch.length !== misses.length || Array.from(batch).some((vector) =>
    vector?.length !== dimensions || !isValidNormalizedVectorValues(vector, dimensions))) {
    return { error: 'Invalid changed-file embedding batch.' };
  }
  if (injected && (corpus.vectors?.length !== corpus.chunks.length * dimensions || !isValidNormalizedVectorValues(corpus.vectors, dimensions))) {
    return { error: 'Invalid prepared document vectors.' };
  }
  for (const [i, { position }] of misses.entries()) vectors[position] = Float64Array.from(batch[i]);
  return { dimensions };
}

export async function buildVectorImpactOverlay(root, index, changedPaths, options = {}) {
  const { signal, runtimeCache } = options;
  signal?.throwIfAborted();
  const semantic = index?.memoryConfig?.impactRanking?.semantic ?? {};
  const threshold = semantic.threshold ?? 0.5;
  const topK = semantic.topKPerFile ?? 5;
  if (semantic.enabled === false || topK === 0) return { ...disabled(), edges: [] };
  try {
    // The build hook is explicit test injection only; never use a builder on a miss.
    const injected = Boolean(options.buildIndex);
    const state = injected
      ? { status: 'ready', cacheable: false, corpus: await awaitInference(signal, () => options.buildIndex(root, options)) }
      : options.preparedCorpus ?? prepareVectorImpactCorpus(root, index, options);
    const { status, diagnostics, cacheable, vectorToken, corpus } = state;
    if (status !== 'ready') return { status, diagnostics, cacheable, vectorToken, edges: [] };
    const requestedPaths = options.requestedPaths ?? changedPaths.map((path) => [String(path ?? ''), canonicalizeChangedPath(root, path)]);
    const paths = [...new Set(requestedPaths.map(([, path]) => path).filter(Boolean))];
    const profiles = paths.map((path) => buildChangedFileProfile(root, path, index?.graph)).filter(Boolean);
    const edges = [];
    const { profile, source } = injected ? corpus.embedding ?? {} : state;
    const { manifest } = corpus;
    let dimensions = manifest?.dimensions;
    const cacheRoot = runtimeCache && !injected && !options.embed && profile && Number.isInteger(dimensions) && dimensions > 0 &&
      Array.isArray(corpus.chunks) && corpus.vectors?.length === corpus.chunks.length * dimensions && runtimeCache.root(root);
    const token = cacheRoot?.lifecycleToken;
    const providerIdentityFp = cacheRoot && profileFingerprint(embeddingProfileIdentity(profile));
    // Compare the original spelling verbatim: normalization would hide aliases.
    const unsafeSeeds = cacheRoot && new Set(requestedPaths.filter(([original, canonical]) =>
      canonical && !hasCanonicalSeedSpelling(cacheRoot.root, original, canonical)).map(([, path]) => path));
    const vectors = new Array(profiles.length);
    const misses = [];
    for (const [position, { path, text }] of profiles.entries()) {
      const key = cacheRoot && !unsafeSeeds.has(path) ? createHash('sha256')
        .update(`impact-seed-vec-v1\0${cacheRoot.root}\0${providerIdentityFp}\0${dimensions}\0${text}`).digest('hex') : null;
      const vector = key && runtimeCache.lookupQueryVector(cacheRoot, key, dimensions);
      if (vector) vectors[position] = vector;
      else misses.push({ position, key, text });
    }
    const counters = cacheRoot ? { queryCacheHits: profiles.length - misses.length, queryCacheMisses: misses.length } : {};
    if (misses.length) {
      const batch = await embedMissingSeeds(root, options, { injected, profile, source, corpus, misses, vectors, dimensions });
      signal?.throwIfAborted();
      if (batch.error) return { ...unavailable(batch.error), ...counters, edges: [] };
      dimensions = batch.dimensions;
      for (const { key, position } of misses) {
        if (key) runtimeCache.retainQueryVector(cacheRoot, token, key, vectors[position]);
      }
    }
    for (const [position, { path }] of profiles.entries()) {
      const matches = exactFileMatches(vectors[position], corpus, dimensions, path, threshold).slice(0, topK);
      for (const match of matches) {
        edges.push({
          source: `file:${path}`,
          target: `file:${match.path}`,
          relation: 'vector_similarity',
          weight: VECTOR_RELATION_WEIGHT * match.vectorScore,
          score: Number(match.vectorScore.toFixed(6)),
          confidence: 'INFERRED_VECTOR_SEMANTIC',
          heading: boundedEvidence(match.heading, MAX_VECTOR_EVIDENCE_HEADING_CHARS),
          chunkId: boundedEvidence(match.id, MAX_VECTOR_EVIDENCE_CHUNK_ID_CHARS),
        });
      }
    }
    return { status: 'available', cacheable, vectorToken, edges, ...counters, diagnostics: { enabled: true,
      provider: profile?.provider ?? 'injected', model: profile?.model ?? 'injected', source: source ?? 'injected',
      corpusChunks: corpus.chunks.length, threshold, topK,
      embedded: injected ? manifest?.embedded : (manifest?.embedded ?? 0),
      reused: injected ? manifest?.reused : (manifest?.reused ?? corpus.chunks.length) } };
  } catch (error) {
    signal?.throwIfAborted();
    if (error?.name === 'AbortError') throw error;
    // Provider errors may echo changed-file inputs; never surface those strings.
    return { ...unavailable('Changed-file semantic inference failed.'), edges: [] };
  }
}
