// Run via evaluate-retrieval.mjs --pooled against the isolated, offline fixture.
import assert from 'node:assert/strict';
import { queryProject } from '../packages/cli/src/query/project.mjs';
import { closeLocalInferencePool } from '../packages/cli/src/query/embedder.mjs';
import { cases } from './retrieval-fixtures.mjs';

assert.ok(process.env.DDG_BENCH_MODELS && globalThis.ddgBenchmark);
const times = [];
try {
  for (const { query } of cases) {
    const start = performance.now();
    const result = await queryProject(process.cwd(), query, {
      scope: 'docs', search: 'vector', indexPolicy: 'prepared-only', poolLocal: true, limit: 5,
    });
    times.push(performance.now() - start);
    assert.deepEqual(result.warnings, []);
    assert.equal(result.results.length, 5);
  }
  console.log(JSON.stringify(times));
} finally {
  await closeLocalInferencePool();
}
