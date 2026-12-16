import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

const { DDG_BENCH_TIMINGS: timings, DDG_BENCH_MODELS: models } = process.env;
const stages = Object.create(null);
const add = (name, ms) => { stages[name] = (stages[name] ?? 0) + ms; };
const flush = () => {
  appendFileSync(timings, `${JSON.stringify(stages)}\n`);
  for (const name of Object.keys(stages)) delete stages[name];
};
globalThis.ddgBenchmark = { add, flush, time(name, run) {
  const start = performance.now();
  try { return run(); } finally { add(name, performance.now() - start); }
} };
globalThis.fetch = () => { throw new Error('Network disabled in retrieval benchmark'); };
process.on('exit', flush);

// Instrument the actual CLI and worker as they load; never write patched production files.
const src = new URL('../packages/cli/src/', import.meta.url).href;
const wrappers = new Map([
  [`${src}storage/fts-search.mjs`, ['ftsCandidates', 'fts']],
  [`${src}query/cache-session.mjs`, ['sqliteVectorSnapshot', 'vectorSnapshot']],
  [`${src}query/hnsw-index.mjs`, ['exactSearch', 'vectorExactSearch']],
  [`${src}query/hybrid.mjs`, ['fuseCandidates', 'fusion']],
]);
function replace(source, oldText, newText) {
  assert.equal(source.split(oldText).length, 2, `Benchmark timing anchor changed: ${oldText}`);
  return source.replace(oldText, newText);
}
registerHooks({ load(url, context, nextLoad) {
  const loaded = nextLoad(url, context);
  const wrapper = wrappers.get(url);
  if (wrapper) {
    const [fn, stage] = wrapper;
    const source = replace(loaded.source.toString(), `export function ${fn}(`, `function ${fn}Impl(`);
    return { ...loaded, source: `${source}\nexport function ${fn}(...args) { return globalThis.ddgBenchmark.time('${stage}', () => ${fn}Impl(...args)); }` };
  }
  if (url === `${src}core.mjs`) {
    const anchor = 'export async function runCli(argv = process.argv.slice(2)) {';
    return { ...loaded, source: replace(loaded.source.toString(), anchor,
      `${anchor}\n  globalThis.ddgBenchmark.add('cliStartup', process.uptime() * 1000);`) };
  }
  if (url === `${src}query/local-inference.mjs`) {
    assert.ok(models, 'Local inference requires a preflighted offline model directory');
    let source = replace(loaded.source.toString(), 'const { env, pipeline } = await import(runtime);', `
    const { add, flush } = globalThis.ddgBenchmark;
    add('workerStartup', process.uptime() * 1000);
    const importStart = performance.now();
    const { env, pipeline } = await import(runtime);
    add('runtimeImport', performance.now() - importStart);
    Object.assign(env, { allowRemoteModels: false, useFSCache: false, localModelPath: process.env.DDG_BENCH_MODELS });`);
    source = replace(source, "const model = await pipeline('feature-extraction', modelName);", `
    const loadStart = performance.now();
    const model = await pipeline('feature-extraction', modelName);
    add('modelLoad', performance.now() - loadStart);`);
    source = replace(source, "const output = await model(texts, { pooling: 'mean', normalize: true });", `
      const inferenceStart = performance.now();
      const output = await model(texts, { pooling: 'mean', normalize: true });
      add('inference', performance.now() - inferenceStart);
      flush(); // The parent terminates this helper, so do not wait for an exit event.`);
    return { ...loaded, source };
  }
  return loaded;
} });
