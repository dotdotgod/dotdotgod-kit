import { DotdotgodServiceError } from '../memory/service-error.mjs';
import { readFreshIndex } from '../index/cache.mjs';
import { buildCompactImpactReport, buildImpactReport, prepareImpactRankingGraph } from '../impact/report.mjs';
import { prepareImpactReferences } from '../impact/references.mjs';
import { impactReportKey, lookupImpactReport, retainImpactIndex, retainImpactReport } from '../impact/runtime-cache.mjs';
import { buildVectorImpactOverlay, prepareVectorImpactCorpus } from '../impact/vector-overlay.mjs';
import { withEmbeddingOperation } from '../query/embedder.mjs';
import { canonicalizeChangedPath } from '../impact/vector-profile.mjs';

export async function computeGraphImpact(root, paths, { compact, json, yml, signal, cwd, runtimeCache, poolLocal } = {}) {
  signal?.throwIfAborted();
  try {
    const requestedPaths = paths.map((path) => [String(path ?? ''), canonicalizeChangedPath(root, path)]);
    const changed = [...new Set(requestedPaths.map(([, path]) => path).filter(Boolean))];
    const state = runtimeCache?.root(root);
    const lifecycleToken = state?.lifecycleToken;
    const { status, index, metadata } = readFreshIndex(root, { forceHashPaths: changed, cachedIndex: state?.index });
    if (state) retainImpactIndex(state, index);
    const preparedCorpus = prepareVectorImpactCorpus(root, index, { signal, cachedCorpus: state?.corpus });
    if (state) state.corpus = preparedCorpus.status === 'ready' && preparedCorpus.cacheable ? preparedCorpus.corpus : undefined;
    const mode = yml ? 'yml' : compact ? 'compact' : undefined;
    const key = status.ok && state && impactReportKey(state, index, changed, requestedPaths, preparedCorpus, mode, Boolean(json));
    let impact = key ? lookupImpactReport(state, key) : undefined;
    signal?.throwIfAborted();
    if (!impact) {
      const preparedReferences = prepareImpactReferences(index, root, changed, { anchorCache: state?.anchors });
      const reusable = state && !preparedReferences.hasUnavailableReference && Object.values(preparedReferences.mutations).every((count) => count === 0);
      const preparedPprGraph = (reusable && state.ppr) || prepareImpactRankingGraph(preparedReferences.index);
      if (reusable) state.ppr = preparedPprGraph;
      const overlay = await withEmbeddingOperation({ signal, cwd, poolLocal }, (options) =>
        buildVectorImpactOverlay(root, index, changed, { ...options, preparedCorpus, requestedPaths, runtimeCache }));
      signal?.throwIfAborted();
      const report = buildImpactReport(index, changed, { overlay, verboseSemantic: json, preparedReferences, preparedPprGraph });
      impact = mode ? buildCompactImpactReport(report) : report;
      if (key && state.lifecycleToken === lifecycleToken && overlay.cacheable && overlay.vectorToken === preparedCorpus.vectorToken &&
        state.index.generation === index.generation && state.index.memoryConfigHash === index.memoryConfigHash) {
        impact = retainImpactReport(state, key, impact, preparedReferences);
      }
    }
    return { ok: status.ok, command: 'graph impact', compact: compact || undefined, root, status, metadata, changed: changed[0], changedFiles: changed, related: impact.related, impact };
  } catch (error) {
    signal?.throwIfAborted();
    if (error?.name === 'AbortError') throw error;
    throw DotdotgodServiceError.from(error, 'GRAPH_IMPACT_FAILED');
  }
}
