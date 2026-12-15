const DEFAULT_FUZZY_LOW_SIGNAL_TERMS = [
  'a', 'an', 'and', 'are', 'as', 'by', 'docs', 'document', 'for', 'from', 'it', 'of', 'on', 'plan', 'test', 'the', 'to', 'update', 'version', 'with',
  '계획', '문서', '수정', '업데이트', '버전', '정보', '확인', '테스트',
];

export function normalizeLowSignalTerm(value = '') {
  return String(value).trim().toLowerCase().replace(/\s+/g, ' ');
}

function uniqueNormalizedTerms(values = []) {
  return [...new Set((Array.isArray(values) ? values : []).map(normalizeLowSignalTerm).filter(Boolean))];
}

export function cloneReferenceExpansionPolicy(policy = {}) {
  const lowSignal = policy.fuzzy?.lowSignal ?? {};
  const defaults = uniqueNormalizedTerms(lowSignal.defaults ?? DEFAULT_FUZZY_LOW_SIGNAL_TERMS);
  const add = uniqueNormalizedTerms(lowSignal.add ?? []);
  const remove = uniqueNormalizedTerms(lowSignal.remove ?? []);
  const terms = new Set(defaults);
  for (const term of remove) terms.delete(term);
  for (const term of add) terms.add(term);
  return { fuzzy: { lowSignal: { defaults, add, remove, terms: [...terms].sort() } } };
}

export function normalizeReferenceExpansionPolicy(raw) {
  const lowSignal = raw?.fuzzy?.lowSignal ?? {};
  return cloneReferenceExpansionPolicy({ fuzzy: { lowSignal: { add: lowSignal.add, remove: lowSignal.remove } } });
}

export function validateReferenceExpansionPolicy(referenceExpansion, add) {
  if (referenceExpansion !== undefined) {
    if (!referenceExpansion || typeof referenceExpansion !== 'object' || Array.isArray(referenceExpansion)) {
      add('REFERENCE_EXPANSION_CONFIG_INVALID', 'referenceExpansion', 'Expected an object.');
    } else if (referenceExpansion.fuzzy !== undefined) {
      const fuzzy = referenceExpansion.fuzzy;
      if (!fuzzy || typeof fuzzy !== 'object' || Array.isArray(fuzzy)) {
        add('REFERENCE_EXPANSION_CONFIG_INVALID_FUZZY', 'referenceExpansion.fuzzy', 'Expected an object.');
      } else if (fuzzy.lowSignal !== undefined) {
        const lowSignal = fuzzy.lowSignal;
        if (!lowSignal || typeof lowSignal !== 'object' || Array.isArray(lowSignal)) {
          add('REFERENCE_EXPANSION_CONFIG_INVALID_LOW_SIGNAL', 'referenceExpansion.fuzzy.lowSignal', 'Expected an object.');
        } else {
          for (const key of ['add', 'remove']) {
            if (lowSignal[key] !== undefined && (!Array.isArray(lowSignal[key]) || lowSignal[key].some((value) => typeof value !== 'string' || !value.trim()))) add('REFERENCE_EXPANSION_CONFIG_INVALID_LOW_SIGNAL_TERMS', `referenceExpansion.fuzzy.lowSignal.${key}`, 'Expected an array of non-empty strings.');
          }
        }
      }
    }
  }
}
