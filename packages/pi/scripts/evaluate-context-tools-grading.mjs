import { parseJsonFence } from '@dotdotgod/cli/decision';

const word = '[\\p{L}\\p{N}\\p{M}_-]';
const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export async function gradeFixtureAnswer(answer, { wordBoundaryTokens, phrases = [], fields }, judge) {
  const prose = answer.replace(/\*\*([^*]+)\*\*|`([^`]+)`/g, '$1$2');
  const literalFixtureMatch = [...wordBoundaryTokens, ...phrases].every(term => {
    const pattern = term.split(/\s+/).map(escape).join('\\s+');
    return new RegExp(`(?<!${word})${pattern}(?!${word})`, 'iu').test(prose);
  });
  let structuredMatch = null;
  if (fields) {
    const block = /(?:^|\n)(`{3,})json[ \t]*\r?\n[\s\S]*?\r?\n\1[ \t]*(?=\r?\n|$)/gi;
    const matches = [...answer.matchAll(block)];
    if (matches.length || /(?:^|\n)`{3,}json\b/i.test(answer)) {
      structuredMatch = false;
      if (matches.length === 1 && !answer.slice(matches[0].index + matches[0][0].length).trim()) {
        try {
          const result = parseJsonFence(matches[0][0]);
          structuredMatch = !!result && typeof result === 'object' && !Array.isArray(result)
            && Object.keys(result).length === Object.keys(fields).length
            && Object.entries(fields).every(([key, value]) => Object.hasOwn(result, key) && result[key] === value);
        } catch { /* A malformed final verdict is a failed structured check. */ }
      }
    }
  }
  const semanticRubric = judge ? await judge(answer, fields) : null;
  return {
    literalFixtureMatch, structuredMatch, semanticRubric,
    gradingMode: judge ? 'semanticRubric' : structuredMatch !== null ? 'structuredMatch' : 'literalFixtureMatch',
    correct: semanticRubric?.pass ?? structuredMatch ?? literalFixtureMatch,
  };
}

export function parseFixtureJudgment(raw) {
  const verdict = parseJsonFence(raw);
  if (!verdict || typeof verdict !== 'object' || Object.keys(verdict).length !== 1 || typeof verdict.pass !== 'boolean') {
    throw new Error('response_invalid');
  }
  return { pass: verdict.pass };
}
