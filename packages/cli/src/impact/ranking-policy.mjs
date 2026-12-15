export const DEFAULT_IMPACT_RANKING_POLICY = {
  connectionCap: 80,
  memoryCap: 20,
  ppr: { damping: 0.85, iterations: 20, tolerance: 0.000001, reference: 0.4 },
  relationWeights: {
    links_to: 2,
    routes_to: 2,
    belongs_to_area: 2,
    vector_similarity: 2,
    includes_resource: 1,
    defines_contract: 2,
  },
  semantic: { enabled: true, threshold: 0.5, topKPerFile: 5 },
};
export const SEMANTIC_RELATIONS = new Set(['vector_similarity']);

export function cloneImpactRankingPolicy(policy = DEFAULT_IMPACT_RANKING_POLICY) {
  return {
    connectionCap: DEFAULT_IMPACT_RANKING_POLICY.connectionCap,
    memoryCap: DEFAULT_IMPACT_RANKING_POLICY.memoryCap,
    ppr: { ...DEFAULT_IMPACT_RANKING_POLICY.ppr },
    relationWeights: { ...DEFAULT_IMPACT_RANKING_POLICY.relationWeights },
    semantic: { ...DEFAULT_IMPACT_RANKING_POLICY.semantic, ...(policy.semantic ?? {}) },
  };
}

export function summarizeImpactRankingPolicy(policy) {
  const { semantic, ...fixed } = cloneImpactRankingPolicy(policy ?? DEFAULT_IMPACT_RANKING_POLICY);
  return { fixed, semantic };
}

function isFiniteNumberInRange(value, min, max) {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

export function validateImpactRankingPolicy(ranking, add, file) {
  const invalid = (field, message, fix) => add('IMPACT_RANKING_CONFIG_INVALID', field, message, fix);
  if (!ranking || typeof ranking !== 'object' || Array.isArray(ranking)) {
    invalid('impactRanking', 'Expected an object.');
  } else {
    for (const key of Object.keys(ranking)) {
      if (key !== 'semantic') invalid(`impactRanking.${key}`, 'Only semantic settings are supported; scoring is fixed.', `remove impactRanking.${key} from ${file}.`);
    }
    if (Object.hasOwn(ranking, 'semantic')) {
      const semantic = ranking.semantic;
      if (!semantic || typeof semantic !== 'object' || Array.isArray(semantic)) {
        invalid('impactRanking.semantic', 'Expected an object.');
      } else {
        for (const [key, value] of Object.entries(semantic)) {
          const field = `impactRanking.semantic.${key}`;
          if (key === 'enabled') {
            if (typeof value !== 'boolean') invalid(field, 'Expected a boolean.');
          } else if (key === 'threshold') {
            if (!isFiniteNumberInRange(value, 0, 1)) invalid(field, 'Expected a finite number from 0 to 1.');
          } else if (key === 'topKPerFile') {
            if (!Number.isInteger(value) || value < 0 || value > 20) invalid(field, 'Expected an integer from 0 to 20.');
          } else {
            invalid(field, 'Only enabled, threshold, and topKPerFile are supported.', `remove ${field} from ${file}.`);
          }
        }
      }
    }
  }
}
