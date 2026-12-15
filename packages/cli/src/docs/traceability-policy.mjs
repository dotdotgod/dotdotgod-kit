import { isValidPathPattern, matchPathPattern, normalizePathPattern } from '../memory/paths.mjs';

export const DEFAULT_TRACEABILITY_KEYS = [
  { key: 'implementedBy', label: 'Implemented by', description: 'Files that implement the behavior.', target: 'path', relation: 'implemented_by', weight: 4 },
  { key: 'verifiedBy', label: 'Verified by', description: 'Tests or maintained verification documents.', target: 'path', relation: 'verified_by', weight: 4 },
  { key: 'relatedDocs', label: 'Related docs', description: 'Documents needed to interpret the behavior.', target: 'path', relation: 'related_doc', weight: 3 },
  { key: 'designDecisions', label: 'Design decisions', description: 'Maintained architecture or design decision documents that constrain the behavior.', target: 'path', relation: 'design_decision', weight: 3 },
];
export const DEFAULT_TRACEABILITY_POLICY = {
  required: ['docs/spec/**'],
  exclude: ['**/README.md'],
  keys: DEFAULT_TRACEABILITY_KEYS,
};

const TRACEABILITY_TARGETS = new Set(['path', 'command']);
const TRACEABILITY_RESERVED_KEYS = new Set(['kind', 'contracts', 'id', 'title', 'sections']);
export const BUILT_IN_GRAPH_RELATIONS = new Set([
  'belongs_to_area', 'includes_resource', 'defines_contract', 'contains_heading', 'links_to', 'routes_to',
  'declares_package', 'declares_script', 'declares_bin', 'depends_on', 'vector_similarity',
]);
const TRACEABILITY_RESERVED_RELATIONS = BUILT_IN_GRAPH_RELATIONS;

function cloneTraceabilityKey(definition) {
  return { key: definition.key, label: definition.label, description: definition.description, target: definition.target, relation: definition.relation, weight: definition.weight };
}

export function cloneTraceabilityPolicy(policy = DEFAULT_TRACEABILITY_POLICY) {
  return {
    required: [...(policy.required ?? [])],
    exclude: [...(policy.exclude ?? [])],
    keys: (policy.keys ?? DEFAULT_TRACEABILITY_KEYS).map(cloneTraceabilityKey),
  };
}

export function traceabilityRelationWeights(policy = DEFAULT_TRACEABILITY_POLICY) {
  return Object.fromEntries((policy.keys ?? DEFAULT_TRACEABILITY_KEYS).map((definition) => [definition.relation, definition.weight]));
}

export function normalizeTraceabilityPolicy(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return cloneTraceabilityPolicy();
  return {
    required: Array.isArray(raw.required) ? raw.required.map(normalizePathPattern) : [],
    exclude: Array.isArray(raw.exclude) ? raw.exclude.map(normalizePathPattern) : [],
    keys: (raw.keys === undefined ? DEFAULT_TRACEABILITY_KEYS : raw.keys).map(cloneTraceabilityKey),
  };
}

export function matchesTraceabilityPolicy(path, policy = DEFAULT_TRACEABILITY_POLICY) {
  const excluded = (policy.exclude ?? []).some((pattern) => matchPathPattern(path, pattern));
  if (excluded) return false;
  return (policy.required ?? []).some((pattern) => matchPathPattern(path, pattern));
}

function isFiniteNumberInRange(value, min, max) {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

export function validateTraceabilityPolicy(traceability, add) {
  if (traceability !== undefined) {
    if (!traceability || typeof traceability !== 'object' || Array.isArray(traceability)) {
      add('TRACEABILITY_CONFIG_INVALID', 'traceability', 'Expected an object.');
    } else {
      if (!Array.isArray(traceability.required)) add('TRACEABILITY_CONFIG_INVALID_REQUIRED', 'traceability.required', 'Expected an array of path strings.');
      else if (traceability.required.some((value) => !isValidPathPattern(value))) add('TRACEABILITY_CONFIG_INVALID_REQUIRED', 'traceability.required', 'Expected path strings using exact paths, /** subtree patterns, or **/suffix patterns.');
      if (traceability.exclude !== undefined && !Array.isArray(traceability.exclude)) add('TRACEABILITY_CONFIG_INVALID_EXCLUDE', 'traceability.exclude', 'Expected an array of path strings.');
      else if (Array.isArray(traceability.exclude) && traceability.exclude.some((value) => !isValidPathPattern(value))) add('TRACEABILITY_CONFIG_INVALID_EXCLUDE', 'traceability.exclude', 'Expected path strings using exact paths, /** subtree patterns, or **/suffix patterns.');
      if (traceability.keys !== undefined && !Array.isArray(traceability.keys)) add('TRACEABILITY_CONFIG_INVALID_KEYS', 'traceability.keys', 'Expected an array of traceability key definitions.');
      else if (Array.isArray(traceability.keys)) {
        const keys = new Set();
        const labels = new Set();
        const relations = new Set();
        for (const [index, definition] of traceability.keys.entries()) {
          const prefix = `traceability.keys[${index}]`;
          if (!definition || typeof definition !== 'object' || Array.isArray(definition)) { add('TRACEABILITY_CONFIG_INVALID_KEY', prefix, 'Expected an object.'); continue; }
          const allowed = new Set(['key', 'label', 'description', 'target', 'relation', 'weight']);
          if (Object.keys(definition).some((key) => !allowed.has(key))) add('TRACEABILITY_CONFIG_INVALID_KEY', prefix, 'Contains unsupported fields.');
          if (typeof definition.key !== 'string' || !/^[A-Za-z][A-Za-z0-9]*$/.test(definition.key) || TRACEABILITY_RESERVED_KEYS.has(definition.key) || keys.has(definition.key)) add('TRACEABILITY_CONFIG_INVALID_KEY', `${prefix}.key`, 'Expected a unique non-reserved identifier.'); else keys.add(definition.key);
          const trimmedLabel = typeof definition.label === 'string' ? definition.label.trim() : '';
          const normalizedLabel = trimmedLabel.toLocaleLowerCase();
          if (!normalizedLabel || /[\u0000-\u001f\u007f]/.test(trimmedLabel) || labels.has(normalizedLabel)) add('TRACEABILITY_CONFIG_INVALID_LABEL', `${prefix}.label`, 'Expected a unique single-line non-empty label after trimming and case normalization.'); else labels.add(normalizedLabel);
          if (typeof definition.description !== 'string' || !definition.description.trim()) add('TRACEABILITY_CONFIG_INVALID_DESCRIPTION', `${prefix}.description`, 'Expected a non-empty description.');
          if (!TRACEABILITY_TARGETS.has(definition.target)) add('TRACEABILITY_CONFIG_INVALID_TARGET', `${prefix}.target`, 'Expected "path" or "command".');
          if (typeof definition.relation !== 'string' || !/^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/.test(definition.relation) || TRACEABILITY_RESERVED_RELATIONS.has(definition.relation) || relations.has(definition.relation)) add('TRACEABILITY_CONFIG_INVALID_RELATION', `${prefix}.relation`, 'Expected a unique canonical snake_case relation not reserved by the graph.'); else relations.add(definition.relation);
          if (!isFiniteNumberInRange(definition.weight, 0, 20)) add('TRACEABILITY_CONFIG_INVALID_WEIGHT', `${prefix}.weight`, 'Expected a finite number from 0 to 20.');
        }
      }
    }
  }
}
