import { addAbortListener } from 'node:events';
import { realpathSync } from 'node:fs';
import { readMemoryConfig } from '../memory/config.mjs';
import { readImpactDocsVectors, readPreparedVectorSnapshot } from '../query/cache-session.mjs';
import { resolveEmbedder } from '../query/embedder.mjs';
import { DEFAULT_EMBEDDING_PROFILE, embeddingProfileIdentity, resolveEmbeddingProfile } from '../query/embedding-config.mjs';
import { isValidNormalizedVectorValues, profileFingerprint } from '../query/store.mjs';
import { containedStat, documentationChunks, inspectFile, pathEligibility } from '../storage/change-detector.mjs';
import { inspectIndexPath, openReadOnly } from '../storage/index-store.mjs';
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
      const eligible = pathEligibility(base, readMemoryConfig(root), 'docs');
      const hashes = new Map(index?.files?.map(({ path, sha256 }) => [path, sha256]));
      const snapshot = readImpactDocsVectors(store, profileFingerprint(identity), (path) => {
        if (!eligible(path, 'docs') || !containedStat(base, path)) return undefined;
        return hashes.get(path) ?? inspectFile(base, path, null, { verify: true })?.hash;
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

export async function buildVectorImpactOverlay(root, index, changedPaths, options = {}) {
  const { signal } = options;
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
    const paths = [...new Set(changedPaths.map((path) => canonicalizeChangedPath(root, path)).filter(Boolean))];
    const profiles = paths.map((path) => buildChangedFileProfile(root, path, index?.graph)).filter(Boolean);
    const edges = [];
    const { profile, source } = injected ? corpus.embedding ?? {} : state;
    if (profiles.length) {
      const batch = await awaitInference(signal, async () => {
        const embed = injected ? corpus.embedding?.embed ?? options.embed
          : (await resolveEmbedder(root, { ...options, profile, source })).embed;
        signal?.throwIfAborted();
        return embed(profiles.map(({ text }) => text), 'query');
      });
      signal?.throwIfAborted();
      const dimensions = corpus.manifest?.dimensions ?? batch?.[0]?.length;
      if (!Array.isArray(batch) || batch.length !== profiles.length || Array.from(batch).some((vector) =>
        vector?.length !== dimensions || !isValidNormalizedVectorValues(vector, dimensions))) {
        return { ...unavailable('Invalid changed-file embedding batch.'), edges: [] };
      }
      if (injected && (corpus.vectors?.length !== corpus.chunks.length * dimensions || !isValidNormalizedVectorValues(corpus.vectors, dimensions))) {
        return { ...unavailable('Invalid prepared document vectors.'), edges: [] };
      }
      for (const [position, { path }] of profiles.entries()) {
        const matches = exactFileMatches(batch[position], corpus, dimensions, path, threshold).slice(0, topK);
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
    }
    const { manifest } = corpus;
    return { status: 'available', cacheable, vectorToken, edges, diagnostics: { enabled: true,
      provider: profile?.provider ?? 'injected', model: profile?.model ?? 'injected', source: source ?? 'injected',
      corpusChunks: corpus.chunks.length, threshold, topK,
      embedded: injected ? manifest?.embedded : (manifest?.embedded ?? 0),
      reused: injected ? manifest?.reused : (manifest?.reused ?? corpus.chunks.length) } };
  } catch {
    signal?.throwIfAborted();
    // Provider errors may echo changed-file inputs; never surface those strings.
    return { ...unavailable('Changed-file semantic inference failed.'), edges: [] };
  }
}
