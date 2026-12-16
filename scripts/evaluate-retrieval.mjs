#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { embeddingRuntimeRoot, resolveTransformersModule } from '../packages/cli/src/query/embedding-runtime.mjs';

const baseline = process.argv[2] === '--baseline';
const pooled = process.argv[2] === '--pooled';
assert.deepEqual(process.argv.slice(2), baseline ? ['--baseline'] : pooled ? ['--pooled'] : [], 'Usage: node scripts/evaluate-retrieval.mjs [--baseline|--pooled]');
const { docs, cases, cohorts } = baseline ? await import('./retrieval-baseline-fixtures.mjs') : await import('./retrieval-fixtures.mjs');
const cli = fileURLToPath(new URL('../packages/cli/bin/dotdotgod.mjs', import.meta.url));
const embedding = { provider: 'local', model: 'Xenova/multilingual-e5-small' };
const k = 5;
const rounds = 2;

function relevance(ranks) {
  assert.ok(ranks.length && ranks.every((rank) => rank === null || (Number.isInteger(rank) && rank >= 1 && rank <= k)));
  const hits = ranks.filter((rank) => rank !== null);
  const first = hits.filter((rank) => rank === 1).length;
  return { queries: ranks.length, hitsAt1: first, hitsAt5: hits.length, hitAt1: first / ranks.length,
    hitAt5: hits.length / ranks.length, mrrAt5: hits.reduce((sum, rank) => sum + 1 / rank, 0) / ranks.length };
}
assert.deepEqual(relevance([1, 2, null]), { queries: 3, hitsAt1: 1, hitsAt5: 2, hitAt1: 1 / 3, hitAt5: 2 / 3, mrrAt5: 0.5 });
assert.equal(new Set(cases.map(({ query }) => query)).size, cases.length);
for (const { expected } of cases) assert.ok(Object.hasOwn(docs, expected));

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'ddg-retrieval-')));
const root = join(scratch, 'project');
const config = join(root, 'dotdotgod.config.json');
const home = join(scratch, 'home');
const metricsPath = join(scratch, 'timings.jsonl');
const env = { PATH: process.env.PATH, LANG: 'C.UTF-8', HOME: home, USERPROFILE: home, TMPDIR: scratch, TEMP: scratch, TMP: scratch,
  GIT_CEILING_DIRECTORIES: scratch, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
  NODE_OPTIONS: `--import=${new URL('./retrieval-profile-preload.mjs', import.meta.url).href}`, DDG_BENCH_TIMINGS: metricsPath };

function run(command, ...args) {
  writeFileSync(metricsPath, '');
  const start = performance.now();
  const child = spawnSync(process.execPath, [cli, command, root, ...args, '--json'], { cwd: root, env, encoding: 'utf8', timeout: 120_000 });
  const wall = performance.now() - start;
  if (child.error) throw child.error;
  const label = [command, ...args].join(' ');
  assert.equal(child.status, 0, `${label}: ${child.signal ?? ''}\n${child.stderr}\n${child.stdout}`);
  const data = JSON.parse(child.stdout);
  assert.equal(data.ok, true, `${label}: ${JSON.stringify(data)}`);
  const stagesMs = { wall };
  for (const line of readFileSync(metricsPath, 'utf8').trim().split('\n')) {
    for (const [name, ms] of Object.entries(JSON.parse(line))) stagesMs[name] = (stagesMs[name] ?? 0) + ms;
  }
  assert.ok(stagesMs.cliStartup > 0);
  return { data, stagesMs };
}

function offlineModel() {
  let runtime;
  try { runtime = resolveTransformersModule(); }
  catch (error) { if (error.code === 'EMBEDDING_RUNTIME_MISSING') return error.message; throw error; }
  const modelRoot = ['../.cache/', '../models/'].map((dir) => new URL(dir, runtime)).find((dir) =>
    ['config.json', 'tokenizer.json', 'tokenizer_config.json', 'onnx/model.onnx'].every((file) => existsSync(new URL(`${embedding.model}/${file}`, dir))));
  if (!modelRoot) return `No complete ${embedding.model} fp32 model in the installed runtime's .cache/ or models/.`;
  const persistent = embeddingRuntimeRoot();
  if (existsSync(persistent)) {
    const isolated = embeddingRuntimeRoot({ home });
    mkdirSync(dirname(isolated), { recursive: true });
    symlinkSync(persistent, isolated, process.platform === 'win32' ? 'junction' : 'dir');
  }
  assert.equal(resolveTransformersModule({ home }), runtime);
  env.DDG_BENCH_MODELS = fileURLToPath(modelRoot);
}

function percentiles(samples) {
  const sorted = samples.toSorted((a, b) => a - b);
  const percentile = (p) => Number(sorted[Math.ceil(sorted.length * p) - 1].toFixed(3));
  return { samples: sorted.length, p50Ms: percentile(0.5), p95Ms: percentile(0.95) };
}

function evaluate(modes, dimensions) {
  const measurements = Object.fromEntries(modes.map((mode) => [mode, { times: [], judged: [] }]));
  for (let round = 0; round < rounds; round++) {
    for (const [i, item] of cases.entries()) {
      // Rotate the starting mode to avoid a fixed ordering for each query.
      for (let j = 0; j < modes.length; j++) {
        const search = modes[(i + round + j) % modes.length];
        const { times, judged } = measurements[search];
        const { data, stagesMs } = run('query', item.query, '--scope', 'docs', '--search', search, '--prepared-only', '--limit', String(k));
        assert.deepEqual([data.command, data.query, data.scope, data.search, data.limit, data.warnings], ['query', item.query, 'docs', search, k, []]);
        const vector = search !== 'keyword';
        assert.deepEqual([data.provider, data.model, data.dimensions], vector ? ['local', embedding.model, dimensions] : [null, null, null]);
        for (const stage of ['wall', 'cliStartup', 'fusion', ...(search === 'vector' ? [] : ['fts']),
          ...(vector ? ['workerStartup', 'runtimeImport', 'modelLoad', 'inference', 'vectorSnapshot', 'vectorExactSearch'] : [])]) {
          assert.ok(Number.isFinite(stagesMs[stage]) && stagesMs[stage] > 0, `Missing ${search} timing: ${stage}`);
        }
        if (!vector) assert.equal(stagesMs.modelLoad, undefined);
        times.push(stagesMs);
        const paths = data.results.map(({ path, retrieval, score, vectorScore, keywordScore }) => {
          assert.ok(Object.hasOwn(docs, path) && Number.isFinite(score));
          if (search === 'hybrid') assert.ok(retrieval.length && retrieval.every((channel) => ['keyword', 'vector'].includes(channel)));
          else assert.deepEqual(retrieval, [search]);
          if (retrieval.includes('vector')) assert.ok(Number.isFinite(vectorScore) && Math.abs(vectorScore) <= 1);
          if (retrieval.includes('keyword')) assert.ok(Number.isFinite(keywordScore));
          return path;
        });
        assert.ok(paths.length <= k && new Set(paths).size === paths.length);
        if (vector) assert.ok(paths.length === k && data.results.some(({ retrieval }) => retrieval.includes('vector')));
        if (round === 0) judged.push({ ...item, rank: paths.indexOf(item.expected) + 1 || null, topResults: paths,
          fusedResults: data.results.filter(({ retrieval }) => retrieval.length === 2).length });
        else assert.deepEqual(paths, judged[i].topResults, `Unstable ${search} ranking: ${item.query}`);
      }
    }
  }
  return Object.fromEntries(Object.entries(measurements).map(([mode, { times, judged }]) => {
    const group = (filter) => relevance(judged.filter(filter).map(({ rank }) => rank));
    const stagesMs = Object.fromEntries(Object.keys(times[0]).map((name) => [name, percentiles(times.map((sample) => sample[name]))]));
    const queriesWithFusedResults = judged.filter(({ fusedResults }) => fusedResults > 0).length;
    if (mode === 'hybrid') assert.ok(queriesWithFusedResults > 0, 'No hybrid results with both retrieval signals');
    return [mode, { latency: stagesMs.wall, stagesMs, relevance: group(() => true), queriesWithFusedResults,
      byCohort: Object.fromEntries(cohorts.map((cohort) => [cohort, group((item) => item.cohort === cohort)])),
      ...(!baseline && { byLanguageMatch: { mono: group((q) => q.queryLanguage === q.targetLanguage), cross: group((q) => q.queryLanguage !== q.targetLanguage) } }), queries: judged }];
  }));
}

function measurePooled() {
  writeFileSync(metricsPath, '');
  const child = spawnSync(process.execPath, [fileURLToPath(new URL('./retrieval-pooled.mjs', import.meta.url))],
    { cwd: root, env, encoding: 'utf8', timeout: 120_000 });
  if (child.error) throw child.error;
  assert.equal(child.status, 0, child.stderr);
  const timings = readFileSync(metricsPath, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.equal(timings.filter(row => row.modelLoad > 0).length, 1);
  assert.equal(timings.filter(row => row.inference > 0).length, cases.length);
  const [firstMs, ...rest] = JSON.parse(child.stdout);
  console.log(JSON.stringify({ firstMs, warmed: percentiles(rest), modelLoads: 1 }));
}

try {
  mkdirSync(join(root, 'docs'), { recursive: true });
  mkdirSync(home);
  for (const [path, text] of Object.entries(docs)) writeFileSync(join(root, path), `# ${text}\n`);
  writeFileSync(config, '{}\n');
  const cold = run('index');
  assert.equal(cold.data.incremental.refreshReason, 'missing');
  assert.equal(cold.data.indexedFiles, Object.keys(docs).length + 1);
  const warm = run('index');
  assert.equal(warm.data.indexedFiles, cold.data.indexedFiles);
  assert.equal(warm.data.incremental.changedFiles, 0);
  const { query: probe, expected } = cases[0];
  const prep = run('query', probe, '--scope', 'docs', '--search', 'keyword');
  assert.ok(prep.data.results.some(({ path }) => path === expected));
  const status = run('status').data;
  assert.ok(status.incrementalIndex.docsChunks >= Object.keys(docs).length);
  assert.equal(status.incrementalIndex.vectorsCount, 0);

  const skipped = offlineModel();
  let build = { skipped };
  if (!skipped) {
    writeFileSync(config, JSON.stringify({ embedding }));
    const { data, stagesMs } = run('query', probe, '--scope', 'docs', '--search', 'vector');
    assert.equal(data.provider, 'local');
    assert.equal(data.model, embedding.model);
    assert.ok(Number.isInteger(data.dimensions) && data.dimensions > 0);
    assert.ok(data.index.embedded >= Object.keys(docs).length);
    assert.equal(data.index.reused, 0);
    build = { model: data.model, dimensions: data.dimensions, embedded: data.index.embedded, stagesMs };
  }
  if (pooled) {
    assert.ok(!skipped, skipped);
    measurePooled();
  } else {
    const results = evaluate(skipped ? ['keyword'] : ['keyword', 'vector', 'hybrid'], build.dimensions);
    if (skipped) Object.assign(results, { vector: { skipped }, hybrid: { skipped } });
    console.log(JSON.stringify({ node: process.version, platform: `${process.platform}/${process.arch}`, fixture: baseline ? 'baseline' : 'paired',
      documents: Object.keys(docs).length, queries: cases.length, k, rounds,
      notes: ['Fresh instrumented CLI and inference process per query; prepared index, not cold OS caches or a warmed MCP worker.',
        'Startup is process birth to CLI dispatch or inference entry. Model load is pipeline creation after runtime import; inference is the model call including preprocessing and pooling, excluding IPC.',
        'Search timings cover FTS, snapshot setup, exact vector scan/ranking, and fusion. Stages can overlap and do not sum to wall time.',
        'Preparation timings include first query; vector build inference sums passage batch and query inference.',
        'One judged relevant document per query; misses count as zero. Small synthetic docs only; no code or ANN-scale measurements.'],
      index: { coldMs: cold.stagesMs.wall, warmMs: warm.stagesMs.wall, coldChangedFiles: cold.data.incremental.changedFiles,
        warmChangedFiles: warm.data.incremental.changedFiles, ftsPrepAndFirstQueryMs: prep.stagesMs.wall,
        docsChunks: status.incrementalIndex.docsChunks }, vectorBuildAndFirstQuery: build, ...results }, null, 2));
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
