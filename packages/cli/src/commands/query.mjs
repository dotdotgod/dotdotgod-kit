import { resolve } from 'node:path';
import { usage } from '../cli/usage.mjs';
import { DEFAULT_LIMIT, queryProject } from '../query/project.mjs';

export { queryProject } from '../query/project.mjs';
export { QueryVectorCache } from '../query/vector-cache.mjs';
export { buildVectorIndex, cosineScore, rankVectorFiles } from '../query/vector-index.mjs';

const MAX_LIMIT = 100;

export function parseQueryOptions(argv) {
  const options = { root: '.', query: '', limit: DEFAULT_LIMIT, json: false, scope: 'all', search: 'hybrid' };
  const operands = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--') {
      operands.push(...argv.slice(i + 1));
      break;
    }
    if (arg === '--json') options.json = true;
    else if (arg === '--no-write') options.readOnly = true;
    else if (arg === '--prepared-only') options.indexPolicy = 'prepared-only';
    else if (arg === '--scope') { options.scope = argv[++i]; if (!['docs', 'code', 'all', 'shared'].includes(options.scope)) usage('--scope must be docs, code, all or shared.', 'query'); }
    else if (arg === '--search') { options.search = argv[++i]; if (!['hybrid', 'keyword', 'vector'].includes(options.search)) usage('--search must be hybrid, keyword or vector.', 'query'); }
    else if (arg === '--limit') { const value = Number(argv[++i]); if (!Number.isInteger(value) || value < 1 || value > MAX_LIMIT) usage(`--limit must be an integer from 1 to ${MAX_LIMIT}.`, 'query'); options.limit = value; }
    else if (arg.startsWith('-')) usage(`Unknown option: ${arg}`, 'query');
    else operands.push(arg);
  }
  const [root = '.', ...queryParts] = operands;
  options.root = resolve(root);
  options.query = queryParts.join(' ').trim();
  if (!options.query) usage('query requires search text.', 'query');
  return options;
}

function formatQueryResult(payload) {
  const lines = [`dotdotgod query: ${payload.query}`, `- embedding: ${payload.provider ? `${payload.provider}/${payload.model}` : 'not used'} (${payload.embeddingSource})`, `- results: ${payload.results.length}`, ...(payload.warnings ?? [])];
  payload.results.forEach((result, index) => { lines.push(`${index + 1}. ${result.path}${result.startLine ? `:${result.startLine}–${result.endLine}` : ''}${result.heading ? ` — ${result.heading}` : ''} (${result.score.toFixed(3)})`); const excerpt = result.text.replace(/\s+/g, ' ').trim().slice(0, 240); if (excerpt) lines.push(`   ${excerpt}${result.text.length > 240 ? '…' : ''}`); });
  return lines.join('\n');
}

export async function runQuery(argv) {
  const options = parseQueryOptions(argv);
  try { const payload = await queryProject(options.root, options.query, options); console.log(options.json ? JSON.stringify(payload, null, 2) : formatQueryResult(payload)); }
  catch (error) { const message = `dotdotgod query failed: ${error instanceof Error ? error.message : String(error)}`; if (options.json) console.log(JSON.stringify({ ok: false, command: 'query', root: options.root, query: options.query, error: message }, null, 2)); else console.error(message); process.exitCode = 1; }
}
