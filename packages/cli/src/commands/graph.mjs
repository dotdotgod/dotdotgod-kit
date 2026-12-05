import { DotdotgodServiceError } from './map.mjs';
import { commandUsage, parseCommon, usage } from '../cli/usage.mjs';
import { mkdir, writeFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { exportTraceability } from '../graph-view/traceability.mjs';
import { buildCommunities } from '../graph/communities.mjs';
import { graphSummary, readFreshIndex } from '../index/cache.mjs';
import { buildCompactImpactReport, buildImpactReport, prepareImpactRankingGraph } from '../impact/report.mjs';
import { prepareImpactReferences } from '../impact/references.mjs';
import { impactReportKey, lookupImpactReport, retainImpactIndex, retainImpactReport } from '../impact/runtime-cache.mjs';
import { buildVectorImpactOverlay, prepareVectorImpactCorpus } from '../impact/vector-overlay.mjs';
import { withEmbeddingOperation } from '../query/embedder.mjs';
import { canonicalizeChangedPath } from '../impact/vector-profile.mjs';
import { startImpactGraphServer } from '../graph-view/server.mjs';
import { formatCompactImpactOutput, formatImpactWarnings, formatYmlGraphImpactError, formatYmlImpactOutput } from '../impact/format.mjs';

const MAX_CHANGED_FILES = 20;

export function parseGraphOptions(argv) {
  const filtered = [];
  const changed = [];
  let compact = false;
  let yml = false;
  let host = '127.0.0.1';
  let port = 0;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--changed') {
      const next = argv[i + 1];
      if (next && !next.startsWith('-')) {
        changed.push(next);
        i += 1;
      }
    } else if (argv[i] === '--compact') compact = true;
    else if (argv[i] === '--yml' || argv[i] === '--yaml') yml = true;
    else if (argv[i] === '--host' && argv[i + 1] && !argv[i + 1].startsWith('-')) { host = argv[i + 1]; i += 1; }
    else if (argv[i] === '--port' && argv[i + 1] && !argv[i + 1].startsWith('-')) { port = Number(argv[i + 1]); i += 1; }
    else filtered.push(argv[i]);
  }
  const options = parseCommon(filtered);
  options.changed = [...new Set(changed)];
  options.compact = compact;
  options.yml = yml;
  options.host = host;
  options.port = Number.isInteger(port) && port >= 0 && port <= 65535 ? port : NaN;
  return options;
}

export async function computeGraphImpact(root, paths, { compact, json, yml, signal, cwd, runtimeCache } = {}) {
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
      const overlay = await withEmbeddingOperation({ signal, cwd }, (options) =>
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

export async function runGraph(argv) {
  const sub = argv[0];
  const isImpact = sub === 'impact';
  const isServe = sub === 'serve';
  if (!['impact', 'communities', 'serve', 'export'].includes(sub)) usage(sub ? `Unknown graph command: ${sub}` : 'Missing graph command.', 'graph');
  const options = parseGraphOptions(argv.slice(1));
  if (sub === 'export') {
    const graph = await exportTraceability(options.root);
    delete graph.projectRoot;
    const directory = join(options.root, '.dotdotgod');
    await mkdir(directory, { recursive: true });
    const path = join(directory, 'traceability.json');
    const temporary = `${path}.${process.pid}.tmp`;
    try {
      await writeFile(temporary, JSON.stringify(graph, null, 2));
      await rename(temporary, path);
    } finally { await rm(temporary, { force: true }); }
    console.log(options.json ? JSON.stringify({ ok: true, path, edges: graph.edges.length }) : `graph export: ${path} (${graph.edges.length} relations)`);
    return;
  }
  if (isServe && options.changed.length > 0) usage('graph serve now shows project traceability. Use graph impact for --changed analysis.', 'graph serve');
  if (isServe && !Number.isInteger(options.port)) usage('Invalid --port. Use an integer from 0 through 65535.', 'graph serve');
  if (isServe) {
    options.changed = [...new Set(options.changed.map((path) => canonicalizeChangedPath(options.root, path)).filter(Boolean))];
    const running = await startImpactGraphServer({ root: options.root, changed: options.changed, host: options.host, port: options.port });
    console.log(`graph serve: ${running.url}`);
    return;
  }
  if (isImpact && [options.json, options.compact, options.yml].filter(Boolean).length > 1) {
    const message = 'Choose only one graph impact output mode: --compact, --json, or --yml/--yaml.';
    if (options.json) console.log(JSON.stringify({ ok: false, command: 'graph impact', compact: options.compact || undefined, yml: options.yml || undefined, root: options.root, error: { code: 'OUTPUT_MODE_CONFLICT', message }, usage: commandUsage('graph impact') }, null, 2));
    else if (options.yml) console.log(formatYmlGraphImpactError(options, message, 'OUTPUT_MODE_CONFLICT'));
    else usage(message, 'graph impact');
    process.exit(2);
  }
  if (isImpact && options.changed.length === 0) {
    const message = 'Missing required option: --changed <path>. Run `dotdotgod graph impact <root> --changed <path>`.';
    if (options.json) {
      console.log(JSON.stringify({ ok: false, command: 'graph impact', compact: options.compact || undefined, root: options.root, error: { code: 'MISSING_CHANGED', message }, usage: commandUsage('graph impact') }, null, 2));
      process.exit(2);
    }
    if (options.yml) {
      console.log(formatYmlGraphImpactError(options, message, 'MISSING_CHANGED'));
      process.exit(2);
    }
    usage(message, 'graph impact');
  }
  if (isImpact && options.changed.length > MAX_CHANGED_FILES) {
    const message = `Too many changed files: received ${options.changed.length}; maximum is ${MAX_CHANGED_FILES}.`;
    if (options.json) {
      console.log(JSON.stringify({ ok: false, command: 'graph impact', root: options.root, error: { code: 'TOO_MANY_CHANGED', message }, usage: commandUsage('graph impact') }, null, 2));
      process.exit(2);
    }
    if (options.yml) {
      console.log(formatYmlGraphImpactError(options, message, 'TOO_MANY_CHANGED'));
      process.exit(2);
    }
    usage(message, 'graph impact');
  }
  let payload;
  if (isImpact) payload = await computeGraphImpact(options.root, options.changed, options);
  else {
    const { status, index, metadata } = readFreshIndex(options.root);
    payload = { ok: status.ok, command: 'graph communities', root: options.root, status, metadata, graph: graphSummary(index), communities: buildCommunities(index) };
  }
  const { impact, status, metadata } = payload;
  const refreshNote = metadata.cacheRefreshed ? ', refreshed' : '';
  if (options.json) console.log(JSON.stringify(payload, null, 2));
  else if (isImpact && options.yml) console.log(formatYmlImpactOutput(payload, impact));
  else if (isImpact && options.compact) console.log(formatCompactImpactOutput(payload, impact));
  else if (isImpact) console.log([`graph impact: ${payload.related.length} related node(s), ${impact.omittedRelated ?? 0} omitted (${status.status}${refreshNote} index)`, ...formatImpactWarnings(impact.warnings)].join('\n'));
  else console.log(`graph communities: ${payload.communities.communities.length}/${payload.communities.total} shown, ${payload.communities.omitted} omitted (${status.status}${refreshNote} index)`);
}
