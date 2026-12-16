import { join, resolve } from 'node:path';
import { rel } from '../primitives.mjs';
import { DEFAULT_TRACEABILITY_POLICY, cloneTraceabilityPolicy, matchesTraceabilityPolicy, normalizeTraceabilityPolicy, validateTraceabilityPolicy } from '../docs/traceability-policy.mjs';
import { cloneImpactRankingPolicy, summarizeImpactRankingPolicy, validateImpactRankingPolicy } from '../impact/ranking-policy.mjs';
import { DEFAULT_VALIDATION_POLICY, cloneValidationPolicy, matchesMarkdownSizeExclusion, normalizeValidationPolicy, validateValidationPolicy } from '../validate/markdown-policy.mjs';
import { validateEmbeddingProfile } from '../query/embedding-config.mjs';
import { validateDecisionProfile } from '../decision/profile.mjs';
import { readConfigJson } from './config-json.mjs';
import { cloneReferenceExpansionPolicy, normalizeReferenceExpansionPolicy, validateReferenceExpansionPolicy } from '../reference/expansion-policy.mjs';
import { DEFAULT_DOCUMENTATION_ROOT } from './area-routes.mjs';
import { defaultMemoryAreas, findMemoryArea, normalizeMemoryArea, serializableMemoryArea, validateMemoryAreas } from './areas.mjs';
import { cloneLoadPolicy, defaultLoadPolicyForRoot, loadExclusionsForRoutes, normalizeLoadPolicy, validateLoadPolicy } from './load-policy.mjs';
import { isValidDocumentationRoot, joinDocRoot, normalizeDocumentationRoot } from './paths.mjs';
import { clonePlanModePolicy, normalizePlanModePolicy, validatePlanModePolicy } from './plan-mode-policy.mjs';

export { BUILT_IN_GRAPH_RELATIONS, DEFAULT_TRACEABILITY_KEYS, DEFAULT_TRACEABILITY_POLICY, cloneTraceabilityPolicy, traceabilityRelationWeights } from '../docs/traceability-policy.mjs';
export { DEFAULT_IMPACT_RANKING_POLICY, SEMANTIC_RELATIONS, cloneImpactRankingPolicy } from '../impact/ranking-policy.mjs';
export { cloneReferenceExpansionPolicy, normalizeLowSignalTerm } from '../reference/expansion-policy.mjs';
export { DEFAULT_VALIDATION_POLICY, cloneValidationPolicy } from '../validate/markdown-policy.mjs';
export { DEFAULT_DOCUMENTATION_ROOT, resolveArchiveDirectory, resolvePlanDirectory } from './area-routes.mjs';
export { DEFAULT_LOAD_POLICY, cloneLoadPolicy } from './load-policy.mjs';
export { isSecretLikePathPattern, isValidDocumentationRoot, isValidPathPattern, matchPathPattern, normalizeDocumentationRoot, normalizePathPattern } from './paths.mjs';
export { DEFAULT_PLAN_MODE_POLICY, clonePlanModePolicy, normalizePlanModePolicy, validatePlanModePolicy } from './plan-mode-policy.mjs';

const MEMORY_CONFIG_FILE = 'dotdotgod.config.json';

export function defaultMemoryConfig({ documentationRoot = DEFAULT_DOCUMENTATION_ROOT } = {}) {
  const root = normalizeDocumentationRoot(documentationRoot);
  if (root === null) throw new TypeError('Invalid documentation root.');
  const rawRoot = documentationRoot.trim();
  return {
    source: 'default',
    documentation: { root, ...(rawRoot !== root ? { rawRoot } : {}) },
    areas: defaultMemoryAreas(root, rawRoot),
    traceability: cloneTraceabilityPolicy({ ...DEFAULT_TRACEABILITY_POLICY, required: [joinDocRoot(root, 'spec/**')] }),
    validation: cloneValidationPolicy(),
    impactRanking: cloneImpactRankingPolicy(),
    referenceExpansion: cloneReferenceExpansionPolicy(),
    load: defaultLoadPolicyForRoot(root),
    planMode: clonePlanModePolicy(),
  };
}

export function resolveMemoryArea(path = '', config = defaultMemoryConfig()) {
  return findMemoryArea(path, config.areas ?? []);
}

export function memoryAreaForPath(path = '', config = defaultMemoryConfig()) {
  return resolveMemoryArea(path, config)?.id;
}

export function isMarkdownSizeExcluded(path = '', config = defaultMemoryConfig()) {
  return matchesMarkdownSizeExclusion(path, config.validation ?? DEFAULT_VALIDATION_POLICY);
}

export function requiresTraceability(path = '', config = defaultMemoryConfig()) {
  return matchesTraceabilityPolicy(path, config.traceability ?? DEFAULT_TRACEABILITY_POLICY);
}

export function validateMemoryConfigData(data, root = '.', file = MEMORY_CONFIG_FILE, profiles = {}) {
  const errors = [];
  const add = (code, field, message, fix = null) => errors.push({
    file: rel(root, resolve(root, file)),
    code,
    message: `${field ? `Field "${field}": ` : ''}${message}\nFix: ${fix ?? `update ${field ?? 'this config'} in ${file} to match the expected dotdotgod config schema.`}`,
  });
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    add('MEMORY_CONFIG_INVALID', null, 'Config must be a JSON object.');
    return errors;
  }
  if (data.documentation !== undefined) {
    if (!data.documentation || typeof data.documentation !== 'object' || Array.isArray(data.documentation)) add('DOCUMENTATION_CONFIG_INVALID', 'documentation', 'Expected an object.');
    else if (!isValidDocumentationRoot(data.documentation.root)) add('DOCUMENTATION_CONFIG_INVALID_ROOT', 'documentation.root', 'Expected a safe repository-relative directory without traversal, glob syntax, secrets, or reserved config/cache overlap.');
  }
  const indexing = data.indexing;
  if (indexing !== undefined) {
    if (!indexing || typeof indexing !== 'object' || Array.isArray(indexing)) {
      add('INDEXING_CONFIG_INVALID', 'indexing', 'Expected an object.');
    } else {
      for (const [key, value] of Object.entries(indexing)) {
        if (!['watch', 'backgroundEmbeddings'].includes(key) || typeof value !== 'boolean') {
          add('INDEXING_CONFIG_INVALID', `indexing.${key}`, 'Only boolean watch and backgroundEmbeddings fields are supported.');
        }
      }
    }
  }
  if (data.embedding !== undefined) {
    try { profiles.embedding = validateEmbeddingProfile(data.embedding); }
    catch (error) { add('EMBEDDING_CONFIG_INVALID', 'embedding', error.message); }
  }
  if (data.decision !== undefined) {
    try { profiles.decision = validateDecisionProfile(data.decision); }
    catch (error) { add('DECISION_CONFIG_INVALID', 'decision', error.message); }
  }
  validateTraceabilityPolicy(data.traceability, add);
  validateValidationPolicy(data.validation, add);
  validateLoadPolicy(data.load, add, file);
  const planMode = data.planMode;
  if (planMode !== undefined) {
    for (const { field, message } of validatePlanModePolicy(planMode)) add('PLAN_MODE_CONFIG_INVALID', field, message);
  }
  validateReferenceExpansionPolicy(data.referenceExpansion, add);
  if (Object.hasOwn(data, 'impactRanking')) validateImpactRankingPolicy(data.impactRanking, add, file);
  validateMemoryAreas(data.memory?.areas, add);
  return errors;
}

export function readProjectConfig(root) {
  const path = join(root, MEMORY_CONFIG_FILE);
  const profiles = {};
  let data;
  try { data = readConfigJson(path); }
  catch (error) {
    const message = `${error.message}\nFix: repair ${MEMORY_CONFIG_FILE} or remove it before regenerating it with \`dotdotgod config init <root>\`.`;
    return { path, profiles, errors: [{ file: MEMORY_CONFIG_FILE, code: 'MEMORY_CONFIG_INVALID_JSON', message }] };
  }
  const errors = data === undefined ? [] : validateMemoryConfigData(data, root, MEMORY_CONFIG_FILE, profiles);
  return { path, data, profiles, errors };
}

export function readMemoryConfig(root = '.', { data, errors } = readProjectConfig(root)) {
  const indexing = { watch: true, backgroundEmbeddings: true };
  if (errors.length > 0) return { ...defaultMemoryConfig(), indexing, source: MEMORY_CONFIG_FILE, errors };
  if (data === undefined) return { ...defaultMemoryConfig(), indexing, errors: [] };
  const defaults = defaultMemoryConfig({ documentationRoot: data.documentation?.root ?? DEFAULT_DOCUMENTATION_ROOT });
  const configuredAreas = data.memory?.areas?.map(normalizeMemoryArea) ?? [];
  const areas = configuredAreas.length > 0 ? configuredAreas : defaults.areas;
  const loadExclude = loadExclusionsForRoutes({ documentation: defaults.documentation, areas });
  return {
    ...defaults,
    source: MEMORY_CONFIG_FILE,
    indexing: { ...indexing, ...data.indexing },
    areas,
    traceability: data.traceability === undefined ? defaults.traceability : normalizeTraceabilityPolicy(data.traceability),
    validation: data.validation === undefined ? defaults.validation : normalizeValidationPolicy(data.validation),
    impactRanking: cloneImpactRankingPolicy(data.impactRanking),
    referenceExpansion: normalizeReferenceExpansionPolicy(data.referenceExpansion),
    load: normalizeLoadPolicy(data.load, loadExclude),
    planMode: data.planMode === undefined ? defaults.planMode : normalizePlanModePolicy(data.planMode),
    errors: [],
  };
}

export function defaultDotdotgodConfigData({ documentationRoot = DEFAULT_DOCUMENTATION_ROOT } = {}) {
  const config = defaultMemoryConfig({ documentationRoot });
  return {
    documentation: { root: config.documentation.root },
    memory: {
      areas: (config.areas ?? []).map(serializableMemoryArea),
    },
    traceability: cloneTraceabilityPolicy(config.traceability),
    validation: cloneValidationPolicy(config.validation),
    impactRanking: { semantic: { ...config.impactRanking.semantic } },
    referenceExpansion: { fuzzy: { lowSignal: { add: [], remove: [] } } },
    load: cloneLoadPolicy(config.load),
    planMode: clonePlanModePolicy(config.planMode),
  };
}

export function defaultDotdotgodConfigText() {
  return `${JSON.stringify(defaultDotdotgodConfigData(), null, 2)}\n`;
}

export function memoryConfigSummary(config) {
  return {
    source: config.source ?? 'default',
    documentation: { root: config.documentation?.root ?? DEFAULT_DOCUMENTATION_ROOT },
    areas: (config.areas ?? []).map(serializableMemoryArea),
    traceability: cloneTraceabilityPolicy(config.traceability ?? DEFAULT_TRACEABILITY_POLICY),
    validation: cloneValidationPolicy(config.validation ?? DEFAULT_VALIDATION_POLICY),
    impactRanking: summarizeImpactRankingPolicy(config.impactRanking),
    referenceExpansion: cloneReferenceExpansionPolicy(config.referenceExpansion),
    load: cloneLoadPolicy(config.load),
    planMode: clonePlanModePolicy(config.planMode),
  };
}
