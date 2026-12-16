import { setImmediate as yieldTurn } from 'node:timers/promises';
import { DotdotgodServiceError } from '../memory/service-error.mjs';
import { docsPolicy, refreshDocs } from '../storage/change-detector.mjs';
import { chunkCorpus, inspectIndexPath, openReadOnly, openWriter } from '../storage/index-store.mjs';
import { ftsCandidates } from '../storage/fts-search.mjs';
import { sqliteVectorSnapshot } from './cache-session.mjs';
import { resolveEmbedder, withEmbeddingOperation } from './embedder.mjs';
import { DEFAULT_EMBEDDING_PROFILE, embeddingProfileIdentity, resolveEmbeddingProfile } from './embedding-config.mjs';
import { projectCorpus, keywordCandidates, fuseCandidates, attachRelationships, indexPathFilter } from './hybrid.mjs';
import { profileFingerprint } from './store.mjs';
import { QueryVectorCache } from './vector-cache.mjs';
import { assertVector, awaitEmbedding, buildVectorIndex, cosineScore } from './vector-index.mjs';

export const DEFAULT_LIMIT = 30;

export async function queryProject(root, query, options = {}) {
  if (options.indexPolicy !== 'prepared-only') return withEmbeddingOperation(options, (operation) => queryWithEmbedding(root, query, operation));
  const controller = new AbortController();
  const signal = options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal;
  return withEmbeddingOperation({ ...options, signal }, async (operation) => {
    try { return await queryWithEmbedding(root, query, operation); }
    catch (error) { controller.abort(error); throw error; }
  });
}

async function queryWithEmbedding(root, query, options) {
  const { signal } = options;
  signal?.throwIfAborted();
  let store;
  try {
    const scope = options.scope ?? 'all';
    const search = options.readOnly ? 'keyword' : options.search ?? 'hybrid';
    const limit = options.limit ?? DEFAULT_LIMIT;
    const preparedOnly = options.indexPolicy === 'prepared-only';
    const resolveProfile = () => options.profile || options.embed
      ? { profile: options.profile ?? DEFAULT_EMBEDDING_PROFILE, source: options.source ?? 'injected' }
      : resolveEmbeddingProfile(root, options);
    let selection; let configurationError;
    if (!preparedOnly && search !== 'keyword') {
      try { selection = resolveProfile(); } catch (error) { configurationError = error; }
    }
    const stageOutlines = selection?.profile?.provider === 'local' && !options.embed;
    const corpus = await projectCorpus(root, scope, options.readOnly, { preparedOnly, stageOutlines, config: options.config, signal });
    signal?.throwIfAborted();
    const response = { ok: true, command: 'query', root, query, scope, search, limit };
    if (corpus.missingDocumentationRoot) {
      return { ...response, provider: null, model: null, embeddingSource: 'not-used', dimensions: null, index: null, outlines: null, results: [],
        warnings: [`Documentation root "${corpus.documentationRoot}" is missing. Select a repository with a configured documentation directory and retry.`] };
    }
    const corpora = scope === 'all' || scope === 'shared' ? ['docs', 'code'] : [scope];
    const writable = !preparedOnly && !options.readOnly;
    const refresh = (docs, outlines) => {
      const writer = openWriter(root);
      try {
        if (outlines) corpus.outlines?.publish?.(writer);
        if (docs) refreshDocs(root, writer, corpus.config);
      } finally { writer.close(); }
    };
    if (!writable) store = openReadOnly(root);
    let allowed = store && indexPathFilter(root, store, corpus, scope, options.readOnly);
    let vector = []; let index; let vectorError; let refreshed = false; let publishedOutlines = false;
    let keyword;
    let readingKeyword = false;
    const readKeyword = () => {
      const docsIndexed = !options.readOnly && store?.meta('docs_policy') === docsPolicy(corpus.config);
      const indexed = !store ? [] : corpora.filter((kind) => kind !== 'docs' || docsIndexed);
      const fallback = corpora.filter((kind) => !indexed.includes(kind));
      const candidates = indexed.length ? ftsCandidates(store, query, indexed, limit, allowed) : [];
      if (fallback.length) candidates.push(...keywordCandidates(query, corpus.chunks(store, fallback)));
      return candidates;
    };
    const rank = (queryVector) => index.rank ? index.rank(queryVector)
      : index.chunks.map((chunk, position) => ({ ...chunk, vectorScore: cosineScore(queryVector, index.vectors, position * index.manifest.dimensions, index.manifest.dimensions) }))
        .sort((a, b) => b.vectorScore - a.vectorScore || a.id.localeCompare(b.id));
    if (search !== 'keyword') {
      try {
        if (configurationError) throw configurationError;
        const { profile, source } = selection ?? resolveProfile();
        const embeddingOptions = { ...options, profile, source };
        if (!profile) {
          if (search === 'vector') throw new Error('Embedding is not configured. Set embedding in project or global configuration to use vector search.');
        } else if (preparedOnly) {
          const identity = embeddingProfileIdentity(profile);
          const prepared = store ? sqliteVectorSnapshot(root, store, identity, corpora, allowed, limit, { lazyGraph: true })
            : { ready: false, reason: inspectIndexPath(root).exists ? 'unusable' : 'missing' };
          if (!prepared.ready) throw new Error(`Prepared snapshot not ready (${prepared.reason}).`);
          const { dimensions } = prepared.manifest;
          const cache = options.queryVectorCache;
          const cacheKey = cache && `${profileFingerprint(identity)}\0${QueryVectorCache.normalizeQuery(query)}`;
          const generation = cache?.generation;
          const cached = cache?.get(cacheKey, dimensions);
          const embedPromise = cached ? null : (async () => {
            const embedding = await awaitEmbedding(signal, () => resolveEmbedder(root, embeddingOptions));
            index = { ...prepared, embedding };
            const [queryVector] = await awaitEmbedding(signal, () => embedding.embed([query], 'query'));
            assertVector(queryVector, dimensions, 'Query vector');
            return cache ? Float32Array.from(queryVector) : queryVector;
          })();
          if (embedPromise) {
            void embedPromise.catch(() => {});
            await yieldTurn();
          } else index = { ...prepared, embedding: { profile, source } };
          signal?.throwIfAborted();
          prepared.prepareGraph();
          if (search !== 'vector') {
            readingKeyword = true;
            keyword = readKeyword();
            readingKeyword = false;
          }
          const queryVector = cached ?? await embedPromise;
          signal?.throwIfAborted();
          if (queryVector) {
            vector = prepared.rank(queryVector);
            if (!cached && vector.length) cache?.set(cacheKey, queryVector, generation);
          }
        } else {
          const cached = openReadOnly(root);
          let chunks;
          try { chunks = corpus.chunks(cached); }
          finally { cached?.close(); }
          index = await buildVectorIndex(root, { ...embeddingOptions, chunks, corpora, refreshDocs: scope !== 'code', refreshOutlines: corpus.outlines?.publish });
          refreshed = scope !== 'code';
          publishedOutlines = true;
          store = openReadOnly(root);
          if (store) {
            allowed = indexPathFilter(root, store, corpus, scope);
            const prepared = sqliteVectorSnapshot(root, store, embeddingProfileIdentity(profile), corpora, allowed, limit);
            if (prepared.ready) index.rank = prepared.rank;
          }
        }
        if (!preparedOnly && (index?.rank || index?.chunks.length)) {
          const [queryVector] = await awaitEmbedding(signal, () => index.embedding.embed([query], 'query'));
          signal?.throwIfAborted();
          assertVector(queryVector, index.manifest.dimensions, 'Query vector');
          vector = rank(queryVector);
        }
      } catch (error) {
        signal?.throwIfAborted();
        if (search === 'vector' || readingKeyword) throw error;
        vectorError = error instanceof Error ? error.message : String(error);
      }
    }
    if (writable) {
      const refreshDocumentation = scope !== 'code' && !refreshed;
      const refreshOutlines = !publishedOutlines && Boolean(corpus.outlines?.publish);
      if (refreshDocumentation || refreshOutlines) refresh(refreshDocumentation, refreshOutlines);
      if (!store) {
        store = openReadOnly(root);
        allowed = store && indexPathFilter(root, store, corpus, scope);
      }
    }
    keyword ??= search === 'vector' ? [] : readKeyword();
    signal?.throwIfAborted();
    // Provider work may yield between the initial SQL check and the response.
    if (store && search !== 'keyword') {
      const live = indexPathFilter(root, store, corpus, scope, options.readOnly);
      vector = vector.filter(hit => chunkCorpus(hit) !== 'docs' || live(hit.path, 'docs'));
      if (!options.readOnly && store.meta('docs_policy') === docsPolicy(corpus.config)) {
        keyword = keyword.filter(hit => chunkCorpus(hit) !== 'docs' || live(hit.path, 'docs'));
      }
    }
    const results = attachRelationships(fuseCandidates(keyword, vector, limit), null, scope === 'docs' ? null : store, allowed).map(({ passage, ...result }) => result);
    let summary = null;
    if (scope !== 'docs' && store?.meta('outline_policy')) {
      const rows = store.sql("SELECT path,status FROM files WHERE kind='code' AND status IN ('failed','partial','unsupported') ORDER BY path").all();
      summary = { refresh: corpus.outlines?.refresh,
        indexedFiles: Number(store.meta('outline_count') ?? 0),
        diagnostics: rows.filter(({ path }) => corpus.allowPath(path, 'code')).map(({ path, status }) => ({ path, status })) };
    }
    return { ...response,
      provider: index?.embedding.profile.provider ?? null, model: index?.embedding.profile.model ?? null,
      embeddingSource: index?.embedding.source ?? 'not-used', dimensions: index?.manifest.dimensions ?? null,
      index: index?.manifest ?? null, outlines: summary,
      warnings: [...(vectorError ? [`Vector retrieval unavailable; keyword results only: ${vectorError}`] : []), ...(summary?.diagnostics.map((file) => `Outline ${file.status}: ${file.path}`) ?? [])], results };
  } catch (error) {
    signal?.throwIfAborted();
    throw DotdotgodServiceError.from(error, 'QUERY_FAILED');
  } finally { store?.close(); }
}
