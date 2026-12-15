import { isKebabCase } from '../docs/markdown.mjs';
import { isValidPathPattern, joinDocRoot, matchPathPattern, normalizePathPattern } from './paths.mjs';

const MEMORY_SCOPES = new Set(['shared', 'local']);
const MEMORY_FRESHNESS = new Set(['fresh', 'stale']);

function memoryAreasForRoot(documentationRoot) {
  const d = path => joinDocRoot(documentationRoot, path);
  return [
    { id: 'rules', label: 'Agent Rules', paths: ['AGENTS.md'], scope: 'shared', freshness: 'fresh', role: 'agent-working-rules', priority: 100, includeBodiesByDefault: true },
    { id: 'agent-entrypoint', label: 'Agent Entrypoints', paths: ['CLAUDE.md', 'CODEX.md'], scope: 'shared', freshness: 'fresh', role: 'agent-specific-entrypoint', priority: 85, includeBodiesByDefault: true },
    { id: 'project-overview', label: 'Project Overview', paths: ['README.md'], scope: 'shared', freshness: 'fresh', role: 'project-map', priority: 85, includeBodiesByDefault: true },
    { id: 'docs-index', label: 'Docs Index', paths: [d('README.md')], scope: 'shared', freshness: 'fresh', role: 'documentation-routing-map', priority: 90, includeBodiesByDefault: true },
    { id: 'spec', label: 'Product Specs', paths: [d('spec/**')], scope: 'shared', freshness: 'fresh', role: 'behavior-truth', priority: 80, includeBodiesByDefault: true },
    { id: 'architecture', label: 'Architecture', paths: [d('arch/**')], scope: 'shared', freshness: 'fresh', role: 'architecture-rationale', priority: 75, includeBodiesByDefault: true },
    { id: 'test', label: 'Tests', paths: [d('test/**')], scope: 'shared', freshness: 'fresh', role: 'verification-knowledge', priority: 70, includeBodiesByDefault: true },
    { id: 'active-plan', label: 'Active Plans', paths: [d('plan/**')], scope: 'local', freshness: 'fresh', role: 'active-task-intent', priority: 95, includeBodiesByDefault: true },
    { id: 'archive-map', label: 'Archive Map', paths: [d('archive/README.md')], scope: 'local', freshness: 'stale', role: 'historical-memory-map', priority: 65, includeBodiesByDefault: true },
    { id: 'archive-body', label: 'Archive Body', paths: [d('archive/**')], excludePaths: [d('archive/README.md')], scope: 'local', freshness: 'stale', role: 'historical-memory-body', priority: 20, includeBodiesByDefault: false },
    { id: 'docs', label: 'Project Documentation', paths: [documentationRoot === '.' ? '**/*.md' : d('**')], scope: 'shared', freshness: 'fresh', role: 'project-documentation', priority: 60, includeBodiesByDefault: true },
  ].filter(area => documentationRoot !== '.' || area.id !== 'docs-index');
}

function cloneClarifyGuidance(clarify) {
  if (!clarify || typeof clarify !== 'object' || Array.isArray(clarify)) return undefined;
  return {
    ...(Array.isArray(clarify.audience) ? { audience: [...clarify.audience] } : {}),
    ...(typeof clarify.documentType === 'string' ? { documentType: clarify.documentType } : {}),
    ...(typeof clarify.clarityGoal === 'string' ? { clarityGoal: clarify.clarityGoal } : {}),
    ...(Array.isArray(clarify.editRules) ? { editRules: [...clarify.editRules] } : {}),
  };
}

function withOptionalAreaMetadata(target, area) {
  const description = typeof area.description === 'string' ? area.description.trim() : '';
  const clarify = cloneClarifyGuidance(area.clarify);
  return {
    ...target,
    ...(description ? { description } : {}),
    ...(clarify && Object.keys(clarify).length > 0 ? { clarify } : {}),
  };
}

function cloneArea(area) {
  return withOptionalAreaMetadata({
    ...area,
    paths: [...(area.paths ?? [])],
    excludePaths: [...(area.excludePaths ?? [])],
  }, area);
}

export function defaultMemoryAreas(root, rawRoot) {
  const areas = memoryAreasForRoot(root).map(cloneArea);
  if (rawRoot !== root) {
    const rawAreas = memoryAreasForRoot(rawRoot.replaceAll('\\', '/').replace(/\/+$/, ''));
    for (const area of areas) {
      const paths = rawAreas.find(other => other.id === area.id).paths;
      if (!area.paths.includes('**/*.md') && paths.some((path, index) => path !== area.paths[index])) area.rawPaths = paths;
    }
  }
  return areas;
}

function areaMatchesPath(area, path) {
  const excluded = (area.excludePaths ?? []).some((pattern) => matchPathPattern(path, pattern));
  if (excluded) return false;
  return (area.paths ?? []).some((pattern) => matchPathPattern(path, pattern));
}

export function findMemoryArea(path, areas) {
  return areas.find((area) => areaMatchesPath(area, path));
}

export function normalizeMemoryArea(raw) {
  const rawPaths = Array.isArray(raw.paths) ? raw.paths : [];
  const paths = rawPaths.map(normalizePathPattern);
  return withOptionalAreaMetadata({
    id: raw.id,
    label: raw.label ?? raw.id,
    paths,
    ...(paths.some((path, index) => path !== rawPaths[index]) ? { rawPaths: [...rawPaths] } : {}),
    excludePaths: Array.isArray(raw.excludePaths) ? raw.excludePaths.map(normalizePathPattern) : [],
    scope: raw.scope,
    freshness: raw.freshness,
    role: raw.role ?? raw.id,
    priority: typeof raw.priority === 'number' ? raw.priority : 30,
    includeBodiesByDefault: raw.includeBodiesByDefault !== false,
  }, raw);
}

export function serializableMemoryArea(area) {
  return withOptionalAreaMetadata({
    id: area.id,
    label: area.label,
    paths: [...(area.paths ?? [])],
    excludePaths: [...(area.excludePaths ?? [])],
    scope: area.scope,
    freshness: area.freshness,
    role: area.role,
    priority: area.priority,
    includeBodiesByDefault: area.includeBodiesByDefault !== false,
  }, area);
}

export function validateMemoryAreas(areas, add) {
  if (areas === undefined) return;
  if (!Array.isArray(areas)) {
    add('MEMORY_CONFIG_INVALID_FIELD', 'memory.areas', 'Expected an array.');
    return;
  }
  const ids = new Set();
  const exactIncluded = new Map();
  for (const [index, area] of areas.entries()) {
    const prefix = `memory.areas[${index}]`;
    if (!area || typeof area !== 'object' || Array.isArray(area)) {
      add('MEMORY_CONFIG_INVALID_AREA', prefix, 'Expected an object.');
      continue;
    }
    if (typeof area.id !== 'string' || !isKebabCase(area.id)) add('MEMORY_CONFIG_INVALID_ID', `${prefix}.id`, 'Expected a kebab-case string.');
    else if (ids.has(area.id)) add('MEMORY_CONFIG_DUPLICATE_ID', `${prefix}.id`, `Duplicate memory area id: ${area.id}`);
    else ids.add(area.id);
    if (!Array.isArray(area.paths) || area.paths.length === 0 || area.paths.some((value) => !isValidPathPattern(value))) add('MEMORY_CONFIG_INVALID_PATHS', `${prefix}.paths`, 'Expected a non-empty array of path strings using exact paths, /** subtree patterns, or **/suffix patterns.');
    if (area.excludePaths !== undefined && (!Array.isArray(area.excludePaths) || area.excludePaths.some((value) => !isValidPathPattern(value)))) add('MEMORY_CONFIG_INVALID_EXCLUDE_PATHS', `${prefix}.excludePaths`, 'Expected an array of path strings using exact paths, /** subtree patterns, or **/suffix patterns.');
    if (!MEMORY_SCOPES.has(area.scope)) add('MEMORY_CONFIG_INVALID_SCOPE', `${prefix}.scope`, 'Expected "shared" or "local".');
    if (!MEMORY_FRESHNESS.has(area.freshness)) add('MEMORY_CONFIG_INVALID_FRESHNESS', `${prefix}.freshness`, 'Expected "fresh" or "stale".');
    if (area.priority !== undefined && (!Number.isInteger(area.priority) || area.priority < 0 || area.priority > 100)) add('MEMORY_CONFIG_INVALID_PRIORITY', `${prefix}.priority`, 'Expected an integer from 0 to 100.');
    if (area.includeBodiesByDefault !== undefined && typeof area.includeBodiesByDefault !== 'boolean') add('MEMORY_CONFIG_INVALID_INCLUDE_POLICY', `${prefix}.includeBodiesByDefault`, 'Expected a boolean.');
    if (area.description !== undefined && (typeof area.description !== 'string' || !area.description.trim())) add('MEMORY_CONFIG_INVALID_DESCRIPTION', `${prefix}.description`, 'Expected a non-empty string.');
    if (area.clarify !== undefined) {
      const clarify = area.clarify;
      if (!clarify || typeof clarify !== 'object' || Array.isArray(clarify)) {
        add('MEMORY_CONFIG_INVALID_CLARIFY', `${prefix}.clarify`, 'Expected an object.');
      } else {
        if (clarify.audience !== undefined && (!Array.isArray(clarify.audience) || clarify.audience.some((value) => typeof value !== 'string' || !value.trim()))) add('MEMORY_CONFIG_INVALID_CLARIFY_AUDIENCE', `${prefix}.clarify.audience`, 'Expected an array of non-empty strings.');
        if (clarify.documentType !== undefined && (typeof clarify.documentType !== 'string' || !clarify.documentType.trim())) add('MEMORY_CONFIG_INVALID_CLARIFY_DOCUMENT_TYPE', `${prefix}.clarify.documentType`, 'Expected a non-empty string.');
        if (clarify.clarityGoal !== undefined && (typeof clarify.clarityGoal !== 'string' || !clarify.clarityGoal.trim())) add('MEMORY_CONFIG_INVALID_CLARITY_GOAL', `${prefix}.clarify.clarityGoal`, 'Expected a non-empty string.');
        if (clarify.editRules !== undefined && (!Array.isArray(clarify.editRules) || clarify.editRules.some((value) => typeof value !== 'string' || !value.trim()))) add('MEMORY_CONFIG_INVALID_CLARIFY_EDIT_RULES', `${prefix}.clarify.editRules`, 'Expected an array of non-empty strings.');
      }
    }
    const canonicalExcludes = Array.isArray(area.excludePaths) ? area.excludePaths.map(normalizePathPattern) : [];
    for (const raw of Array.isArray(area.paths) ? area.paths : []) {
      const pattern = normalizePathPattern(raw);
      if (!pattern) continue;
      if (exactIncluded.has(pattern) && !canonicalExcludes.includes(pattern)) add('MEMORY_CONFIG_OVERLAP', `${prefix}.paths`, `Path pattern also appears in ${exactIncluded.get(pattern)}: ${pattern}`);
      else exactIncluded.set(pattern, `${prefix}.paths`);
    }
  }
}
