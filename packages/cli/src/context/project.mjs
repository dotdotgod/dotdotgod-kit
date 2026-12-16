import { statSync } from 'node:fs';
import { resolve } from 'node:path';
import { setImmediate as yieldTurn } from 'node:timers/promises';
import { DotdotgodServiceError } from '../memory/service-error.mjs';
import { readMemoryConfig } from '../memory/config.mjs';
import { isSecretLikePathPattern, resolveContainedPath } from '../memory/paths.mjs';
import { buildDecisionDocsMap, buildDocumentationMap } from '../memory/documentation-map.mjs';
import { queryProject } from '../query/project.mjs';
import { expandReferences } from '../reference/resolve.mjs';
import { getEmbeddingStatus, installProjectEmbedding } from '../query/embedding-service.mjs';
import { computeGraphImpact } from '../graph/compute-impact.mjs';
import { formatCompactImpactOutput } from '../impact/format.mjs';
import { initializeProject } from '../init.mjs';

function embeddingRuntimeRecovery() {
  return {
    code: 'EMBEDDING_RUNTIME_MISSING',
    message: 'Semantic vectors need an optional runtime; continue with keyword/map retrieval or ask before installation.',
    recovery: { kind: 'embedding-runtime-install', requiresConfirmation: true, statusTool: 'embedding_status', installTool: 'embedding_install', cliCommand: 'dotdotgod embedding install --confirm' },
  };
}

export async function projectLoad(input) {
  return loadProject(input, input.readOnly || input.maxDepth == null || Number.isInteger(input.maxDepth) && input.maxDepth > 0);
}

export async function loadProject(input, validDepth = true) {
  const root = resolve(input.root || process.cwd());
  const focus = input.focus?.trim() ?? '';
  const { readOnly, signal, refs, queryVectorCache, poolLocal } = input;
  signal?.throwIfAborted();
  let documentationMap;
  let config;
  let queryPromise;
  let queryController;
  const startQuery = (querySignal) => queryProject(root, focus, {
    limit: Math.min(input.limit ?? 30, 30), signal: querySignal, cwd: root, readOnly, config,
    ...(readOnly ? { scope: 'shared' } : { scope: 'all', indexPolicy: 'prepared-only', queryVectorCache, poolLocal }),
  });
  try {
    if (!validDepth) throw new DotdotgodServiceError('INVALID_DEPTH', '--depth requires a positive integer.');
    config = readMemoryConfig(root);
    if (config.errors?.length) throw new Error('Project configuration is invalid.');
    const primary = resolveContainedPath(root, config.documentation.rawRoot ?? config.documentation.root, {
      allowRoot: true, mustExist: false, noSymlinks: true,
    });
    if (primary.stat && !primary.stat.isDirectory()) throw new Error('Documentation root must be a directory.');
    if (readOnly) documentationMap = buildDecisionDocsMap(root, { config });
    else {
      if (focus) {
        queryController = new AbortController();
        queryPromise = startQuery(signal ? AbortSignal.any([signal, queryController.signal]) : queryController.signal);
        void queryPromise.catch(() => {});
        // Let embedder startup reach fetch or IPC before traversing the map.
        await yieldTurn();
      }
      signal?.throwIfAborted();
      documentationMap = buildDocumentationMap(root, { depth: input.maxDepth ?? (focus ? 3 : 5), config });
    }
    if (!documentationMap.ok) throw new Error('MAP_UNAVAILABLE');
  } catch {
    queryController?.abort();
    await queryPromise?.catch(() => {});
    signal?.throwIfAborted();
    return { ok: false, root, focus, documentationTree: [], query: null,
      mapUnavailable: { code: 'MAP_UNAVAILABLE', message: 'Configured documentation map is unavailable; inspect project settings and README indexes with host tools. Do not treat this as an empty project map.' } };
  }
  const tree = documentationMap.paths?.length ? documentationMap.tree.split('\n') : [];
  let query = null;
  let queryUnavailable;
  let vectorUnavailable;
  if (focus) {
    try {
      query = await (queryPromise ?? startQuery(signal));
      if (query.warnings?.some((warning) => warning.includes('Optional local embedding runtime is not installed'))) vectorUnavailable = embeddingRuntimeRecovery();
    } catch (error) {
      signal?.throwIfAborted();
      if (readOnly) throw error;
      const missingRuntime = String(error?.message ?? error).includes('Optional local embedding runtime is not installed');
      queryUnavailable = missingRuntime ? embeddingRuntimeRecovery() : {
        code: 'QUERY_UNAVAILABLE',
        message: 'Semantic project query is unavailable; continue with the documentation map and targeted reads.',
      };
    }
  }
  let references;
  if (readOnly && refs?.length) {
    references = expandReferences(root, refs.map((ref) => `[[${ref}]]`).join(' '), { readOnly: true, scope: 'shared', signal }).refs;
  }
  signal?.throwIfAborted();
  return { ok: true, root, focus, documentationTree: tree, documentationRoot: documentationMap.documentationRoot, query, ...(references ? { references } : {}), ...(queryUnavailable ? { queryUnavailable } : {}), ...(vectorUnavailable ? { vectorUnavailable } : {}) };
}

export async function projectEmbeddingStatus(input = {}) {
  const root = resolve(input.root || process.cwd());
  return getEmbeddingStatus(root, { signal: input.signal });
}

export async function projectEmbeddingInstall(input = {}) {
  if (input.confirm !== true) throw new DotdotgodServiceError('CONFIRMATION_REQUIRED', 'confirm: true is required after explicit user approval.');
  const root = resolve(input.root || process.cwd());
  return installProjectEmbedding(root, { confirm: input.confirm, signal: input.signal });
}

export async function reviewProjectImpact(root, paths, { signal, runtimeCache, poolLocal } = {}) {
  signal?.throwIfAborted();
  if (paths.length === 0) throw new DotdotgodServiceError('MISSING_CHANGED', 'paths must contain at least one changed path');
  if (paths.length > 20) throw new DotdotgodServiceError('TOO_MANY_CHANGED', 'paths is limited to 20 entries per call');
  if (paths.some((path) => typeof path === 'string' && path.includes('\u0000'))) throw new DotdotgodServiceError('INVALID_CHANGED_PATH', 'Changed paths must not contain NUL characters.');
  if (!statSync(root, { throwIfNoEntry: false })?.isDirectory()) throw new DotdotgodServiceError('ROOT_NOT_FOUND', `Project root not found: ${root}`);
  const checked = [...new Set(paths.map((path) => {
    try {
      const { canonicalId } = resolveContainedPath(root, path, { allowAbsolute: true, checkExcluded: false, mustExist: false });
      if (!isSecretLikePathPattern(path) && !isSecretLikePathPattern(canonicalId)) return canonicalId;
    } catch { /* Report a generic error without echoing an unsafe path. */ }
    throw new DotdotgodServiceError('INVALID_CHANGED_PATH', 'Changed paths must be safe targets inside the project.');
  }))];
  const result = await computeGraphImpact(root, checked, { compact: true, signal, cwd: root, runtimeCache, poolLocal });
  signal?.throwIfAborted();
  return { ok: true, checked, summary: formatCompactImpactOutput(result, result.impact).trim() };
}

export async function projectImpact(input) {
  const { ok, summary } = await reviewProjectImpact(resolve(input.root || process.cwd()), input.paths ?? [], { signal: input.signal });
  return { ok, summary };
}

export async function projectInitialize(input) {
  const root = resolve(input.root || process.cwd());
  const dryRun = input.dryRun !== false;
  if (!dryRun && input.confirmWrite !== true) throw new DotdotgodServiceError('CONFIRMATION_REQUIRED', 'confirmWrite: true is required when dryRun is false');
  return initializeProject(root, {
    dryRun, projectName: input.projectName || undefined, template: input.template || undefined, signal: input.signal,
    ...(input.documentationRoot !== undefined ? { documentationRoot: input.documentationRoot, documentationRootExplicit: true } : {}),
  });
}
