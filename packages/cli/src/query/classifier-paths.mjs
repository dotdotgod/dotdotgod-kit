const MAX_CLASSIFIER_REF_CANDIDATES = 16;
const lexicalTokens = text => text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}\p{M}]+/gu) ?? [];

export function rankClassifierPaths(excerpt, paths) {
  const promptTokens = new Set(lexicalTokens(excerpt));
  return paths.map((path) => ({ path, score: new Set(lexicalTokens(path).filter(token => promptTokens.has(token))).size }))
    .sort((a, b) => b.score - a.score).slice(0, MAX_CLASSIFIER_REF_CANDIDATES).map(({ path }) => path);
}

export function selectClassifierRefs(candidates, primary) {
  return !primary || primary.choice === 'none' ? [] : candidates.map((path, i) => ({ path, p: primary.probabilities[`p${i}`] }))
    .filter(({ p }) => p >= 0.20).sort((a, b) => b.p - a.p).slice(0, 3).map(({ path }) => path);
}

export function classifierFocus(refs) {
  return [...new Set(refs.flatMap(lexicalTokens).filter(token => !['docs', 'readme', 'md', 'index'].includes(token)))]
    .slice(0, 12).join(' ').slice(0, 120).replace(/[\uD800-\uDBFF]$/, '').trimEnd();
}
