#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { embeddingRuntimeRoot, resolveTransformersModule } from '../packages/cli/src/query/embedding-runtime.mjs';
import { QueryVectorCache } from '../packages/cli/src/query/vector-cache.mjs';
import { cases, docs } from './retrieval-fixtures.mjs';

const require = createRequire(new URL('../packages/cli/package.json', import.meta.url));
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');
const cli = fileURLToPath(new URL('../packages/cli/bin/dotdotgod.mjs', import.meta.url));
const embedding = { provider: 'local', model: 'Xenova/multilingual-e5-small' };
const limit = 5;
const timeout = 120_000;
// project_memory_load is the Pi wrapper's name, not a stdio MCP tool name.
const tool = 'project_load';
const runtime = resolveTransformersModule();
const modelRoot = ['../.cache/', '../models/'].map(dir => new URL(dir, runtime)).find(dir =>
  ['config.json', 'tokenizer.json', 'tokenizer_config.json', 'onnx/model.onnx'].every(file => existsSync(new URL(`${embedding.model}/${file}`, dir))));
assert.ok(modelRoot, `No complete local ${embedding.model} fp32 model in the installed runtime's .cache/ or models/.`);
assert.equal(new Set(cases.map(({ query }) => QueryVectorCache.normalizeQuery(query))).size, cases.length);

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'ddg-retrieval-mcp-')));
const root = join(scratch, 'project');
const home = join(scratch, 'home');
const timings = join(scratch, 'mcp-timings.jsonl');
const env = {
  PATH: process.env.PATH, LANG: 'C.UTF-8', HOME: home, USERPROFILE: home,
  XDG_CONFIG_HOME: home, XDG_CACHE_HOME: home, XDG_DATA_HOME: home,
  TMPDIR: scratch, TEMP: scratch, TMP: scratch,
  GIT_CEILING_DIRECTORIES: scratch, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
  NODE_OPTIONS: `--import=${new URL('./retrieval-profile-preload.mjs', import.meta.url).href}`,
  DDG_BENCH_MODELS: fileURLToPath(modelRoot), DDG_BENCH_TIMINGS: timings, DOTDOTGOD_PROJECT_ROOT: root,
};

function prepare() {
  mkdirSync(join(root, 'docs'), { recursive: true });
  mkdirSync(home);
  if (existsSync(embeddingRuntimeRoot())) {
    const isolated = embeddingRuntimeRoot({ home });
    mkdirSync(dirname(isolated), { recursive: true });
    symlinkSync(embeddingRuntimeRoot(), isolated, process.platform === 'win32' ? 'junction' : 'dir');
  }
  assert.equal(resolveTransformersModule({ home }), runtime);
  for (const [path, text] of Object.entries(docs)) writeFileSync(join(root, path), `# ${text}\n`);
  writeFileSync(join(root, 'dotdotgod.config.json'), JSON.stringify({ embedding, indexing: { watch: false } }));
  const child = spawnSync(process.execPath, [cli, 'query', root, cases[0].query, '--scope', 'docs', '--search', 'vector', '--json'], {
    cwd: root, env: { ...env, DDG_BENCH_TIMINGS: join(scratch, 'prep-timings.jsonl') }, encoding: 'utf8', timeout,
  });
  if (child.error) throw child.error;
  assert.equal(child.status, 0, `Vector preparation failed: ${child.signal ?? ''}\n${child.stderr}\n${child.stdout}`);
  const data = JSON.parse(child.stdout);
  assert.equal(data.ok, true);
  assert.deepEqual([data.provider, data.model, data.warnings], [embedding.provider, embedding.model, []]);
  assert.ok(data.index.embedded >= Object.keys(docs).length);
  return data.dimensions;
}

function assertInference(inferences, modelLoads) {
  const rows = readFileSync(timings, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
  assert.equal(rows.filter(row => row.inference > 0).length, inferences, 'MCP inference count');
  assert.equal(rows.filter(row => row.modelLoad > 0).length, modelLoads, 'MCP model load count');
}

function assertResponse(result, focus, dimensions) {
  const { isError, content, structuredContent: data } = result;
  assert.ok(!isError && data?.ok && data.query?.ok, JSON.stringify(result));
  assert.deepEqual([data.root, data.focus, data.documentationRoot], [root, focus, 'docs']);
  assert.ok(data.documentationTree.some(line => line.includes('NOTE_01.md')));
  assert.match(content[0].text, /^## project load\b/);
  const query = data.query;
  assert.deepEqual([query.query, query.scope, query.search, query.limit, query.provider, query.model, query.dimensions, query.warnings],
    [focus, 'all', 'hybrid', limit, embedding.provider, embedding.model, dimensions, []]);
  assert.equal(query.results.length, limit);
  assert.equal(new Set(query.results.map(hit => hit.path)).size, limit);
  assert.ok(query.results.every(hit => Object.hasOwn(docs, hit.path) && Number.isFinite(hit.score)));
  assert.ok(query.results.some(hit => hit.retrieval.includes('vector') && Number.isFinite(hit.vectorScore)), `No vector result for ${focus}`);
}

const round = value => Number(value.toFixed(3));

async function measure(client, inputs, concurrency, dimensions) {
  const samples = [];
  const start = performance.now();
  for (let i = 0; i < inputs.length; i += concurrency) {
    samples.push(...await Promise.all(inputs.slice(i, i + concurrency).map(async ({ query: focus }) => {
      const sent = performance.now();
      const result = await client.callTool({ name: tool, arguments: { focus, limit } }, undefined, { timeout });
      return { result, focus, ms: performance.now() - sent };
    })));
  }
  const wall = performance.now() - start;
  for (const { result, focus } of samples) assertResponse(result, focus, dimensions);
  const sorted = samples.map(({ ms }) => ms).sort((a, b) => a - b);
  const percentile = p => round(sorted[Math.ceil(sorted.length * p) - 1]);
  return { samples: sorted.length, concurrency, wallMs: round(wall), p50Ms: percentile(0.5), p95Ms: percentile(0.95), queriesPerSecond: round(1000 * sorted.length / wall) };
}

const client = new Client({ name: 'retrieval-benchmark', version: '1.0.0' });
try {
  const dimensions = prepare();
  assert.ok(Number.isInteger(dimensions) && dimensions > 0);
  writeFileSync(timings, '');
  const transport = new StdioClientTransport({ command: process.execPath, args: [cli, 'mcp'], cwd: root, env });
  const start = performance.now();
  await client.connect(transport, { timeout });
  const startupMs = round(performance.now() - start);
  assert.equal(client.getServerVersion()?.name, 'dotdotgod-context');
  assertInference(0, 0);
  const cold = await measure(client, cases.slice(0, 1), 1, dimensions);
  assertInference(1, 1);
  // Split each topic's four variants evenly by language and direct/paraphrase.
  const sequential = await measure(client, cases.filter((_, i) => i > 0 && (i % 4 === 0 || i % 4 === 3)), 1, dimensions);
  assertInference(1 + sequential.samples, 1);
  const concurrent = await measure(client, cases.filter((_, i) => i % 4 === 1 || i % 4 === 2), 4, dimensions);
  await client.close();
  assert.equal(1 + sequential.samples + concurrent.samples, cases.length);
  assertInference(cases.length, 1);
  console.log(JSON.stringify({ node: process.version, platform: `${process.platform}/${process.arch}`, tool, model: embedding.model,
    documents: Object.keys(docs).length, dimensions, limit, startupMs, firstLoadMs: cold.p50Ms, sequential, concurrent,
    inferences: cases.length, modelLoads: 1 }, null, 2));
} finally {
  try { await client.close(); }
  finally { rmSync(scratch, { recursive: true, force: true }); }
}
