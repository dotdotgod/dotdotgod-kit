#!/usr/bin/env node
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_EMBEDDING_PROFILE, embeddingInputFormat } from '../packages/cli/src/query/embedding-config.mjs';
import { resolveTransformersModule } from '../packages/cli/src/query/embedding-runtime.mjs';
import { chunkMarkdown } from '../packages/cli/src/query/markdown-chunks.mjs';
import * as fixtures from './retrieval-fixtures.mjs';

const rerankDepth = 10;
const noPrefixes = { queryPrefix: '', documentPrefix: '' };
const minilm = 'Xenova/paraphrase-multilingual-MiniLM-L12-v2';
const modelRoot = process.env.DDG_MODEL_ROOT && resolve(process.env.DDG_MODEL_ROOT);
const holdoutUrl = new URL('./retrieval-holdout.mjs', import.meta.url);
const holdout = existsSync(holdoutUrl) ? await import(holdoutUrl.href) : null;

function prepare({ docs, cases }) {
  const paths = Object.keys(docs).sort();
  assert.ok(paths.length >= rerankDepth, 'Need at least ten documents to test top-ten reranking');
  const views = { production: [], titleBody: [], titleBodyPath: [], title: [] };
  for (const path of paths) {
    // shortcut: one production chunk per fixture document; aggregate by path before using multi-chunk documents.
    const chunks = chunkMarkdown(path, `# ${docs[path]}\n`);
    assert.equal(chunks.length, 1, `Expected one production chunk for ${path}`);
    const { heading, text, passage } = chunks[0];
    const titleBody = `${heading}\n\n${text}`;
    views.production.push(passage);
    views.titleBody.push(titleBody);
    views.titleBodyPath.push(`${titleBody}\n\nPath: ${path}`);
    views.title.push(heading);
  }
  assert.equal(new Set(cases.map(({ query }) => query)).size, cases.length, 'Duplicate queries');
  const judged = cases.map(({ query, expected, queryLanguage, targetLanguage }) => {
    assert.ok(typeof query === 'string' && query.trim() && queryLanguage && targetLanguage, 'Query and both language labels required');
    assert.ok(Object.hasOwn(docs, expected), `Unknown expected path: ${expected}`);
    return { query, target: paths.indexOf(expected), group: queryLanguage === targetLanguage ? 'mono' : 'cross' };
  });
  assert.equal(new Set(judged.map(({ group }) => group)).size, 2, 'Need both mono- and cross-language cases');
  return { views, judged };
}

function relevance(ranks) {
  const reciprocalSum = (items) => items.reduce((sum, rank) => sum + 1 / rank, 0);
  const hits = ranks.filter((rank) => rank <= 5);
  return { queries: ranks.length, hit1: ranks.filter((rank) => rank === 1).length, hit5: hits.length,
    mrr: reciprocalSum(ranks) / ranks.length, mrrAt5: reciprocalSum(hits) / ranks.length };
}

function score(query, document) {
  return query.reduce((sum, value, i) => sum + value * document[i], 0);
}

function rank(scores) {
  // Input order is sorted by path; stable ties preserve that order.
  return scores.map((_, id) => id).sort((a, b) => scores[b] - scores[a]);
}

function rerank(initial, scores) {
  const head = initial.slice(0, rerankDepth).sort((a, b) => scores[b] - scores[a]);
  return head.concat(initial.slice(rerankDepth));
}

assert.deepEqual(relevance([1, 2, 10]), { queries: 3, hit1: 1, hit5: 2, mrr: 1.6 / 3, mrrAt5: 0.5 });
assert.deepEqual(rank([0.25, 0.25, 0.75]), [2, 0, 1]);
const probe = Array.from({ length: 12 }, (_, i) => i);
assert.deepEqual(rerank(probe, probe), [9, 8, 7, 6, 5, 4, 3, 2, 1, 0, 10, 11]);

async function evaluate(extractor, format, { views, judged }) {
  let dimensions;
  async function embed(texts, prefix) {
    const vectors = [];
    for (let i = 0; i < texts.length; i += 16) {
      const batch = texts.slice(i, i + 16).map((text) => prefix + text);
      const rows = (await extractor(batch, { pooling: 'mean', normalize: true })).tolist();
      assert.equal(rows.length, batch.length);
      for (const row of rows) {
        dimensions ??= row.length;
        assert.ok(dimensions > 0 && row.length === dimensions && row.every(Number.isFinite), 'Invalid embedding');
        assert.ok(Math.abs(score(row, row) - 1) < 1e-5, 'Expected unit-normalized embeddings');
        vectors.push(row);
      }
    }
    return vectors;
  }
  const queries = await embed(judged.map(({ query }) => query), format.queryPrefix);
  const documents = {};
  for (const [view, texts] of Object.entries(views)) documents[view] = await embed(texts, format.documentPrefix);

  const measures = {};
  for (const [i, query] of queries.entries()) {
    const scores = Object.fromEntries(Object.entries(documents).map(([view, vectors]) => [view, vectors.map((doc) => score(query, doc))]));
    const initial = rank(scores.production);
    const rankings = { production: initial, titleBody: rank(scores.titleBody), titleBodyPath: rank(scores.titleBodyPath),
      productionRerankTitleBody: rerank(initial, scores.titleBody), productionRerankTitle: rerank(initial, scores.title) };
    const { target, group } = judged[i];
    for (const [experiment, ranking] of Object.entries(rankings)) {
      const position = ranking.indexOf(target) + 1;
      assert.ok(position >= 1 && position <= initial.length);
      const groups = measures[experiment] ??= { all: [], mono: [], cross: [] };
      groups.all.push(position);
      groups[group].push(position);
    }
  }
  const results = Object.fromEntries(Object.entries(measures).map(([experiment, groups]) => [experiment,
    Object.fromEntries(Object.entries(groups).map(([group, ranks]) => [group, relevance(ranks)]))]));
  return { dimensions, documents: views.production.length, results };
}

const runtime = resolveTransformersModule();
const roots = ['../.cache/', '../models/'].map((dir) => fileURLToPath(new URL(dir, runtime)));
function hasWeights(root, model) {
  return ['config.json', 'tokenizer.json', 'tokenizer_config.json', 'onnx/model.onnx']
    .every((file) => existsSync(join(root, model, file)));
}
const e5 = DEFAULT_EMBEDDING_PROFILE.model;
const e5Root = [modelRoot, ...roots].find((root) => root && hasWeights(root, e5));
assert.ok(e5Root, `No cached fp32 ${e5}; set DDG_MODEL_ROOT to the directory containing Xenova/`);
const models = [[e5, e5Root, embeddingInputFormat(DEFAULT_EMBEDDING_PROFILE)]];
const skipped = [];
if (modelRoot && hasWeights(modelRoot, minilm)) models.push([minilm, modelRoot, noPrefixes]);
else skipped.push(`${minilm}: no complete fp32 assets under DDG_MODEL_ROOT`);
if (!holdout) skipped.push('Holdout: scripts/retrieval-holdout.mjs not supplied');

const datasets = { fixtures: prepare(fixtures), ...(holdout && { holdout: prepare(holdout) }) };
const { env, pipeline } = await import(runtime);
Object.assign(env, { allowLocalModels: true, allowRemoteModels: false, useFSCache: false, useBrowserCache: false, useWasmCache: false });
const runs = [];
for (const [model, root, format] of models) {
  env.localModelPath = root;
  const extractor = await pipeline('feature-extraction', model, { device: 'cpu', dtype: 'fp32', local_files_only: true });
  try {
    for (const [dataset, data] of Object.entries(datasets)) {
      runs.push({ model, dataset, ...await evaluate(extractor, format, data) });
    }
  } finally {
    await extractor.dispose();
  }
}
console.log(JSON.stringify({ rerankDepth, skipped, runs }));
if (!holdout) process.exitCode = 1;
