import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { buildImpactReport, prepareImpactRankingGraph } from '../src/impact/report.mjs';
import { prepareImpactReferences } from '../src/impact/references.mjs';
import { preparePprGraph, rankPreparedPpr } from '../src/impact/scoring.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'impact-ppr-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const seeds = Array.from({ length: 20 }, (_, i) => `seed-${i}.mjs`);
  const candidates = Array.from({ length: 13 }, (_, i) => `related-${i.toString().padStart(2, '0')}.mjs`);
  const nodes = [...seeds, ...candidates].map((path) => {
    writeFileSync(join(root, path), '');
    return { id: `file:${path}`, path, type: 'file', retrieval: { priority: 30 } };
  });
  nodes[0].references = [{ href: 'absent.md', targetPath: 'absent.md', relation: 'links_to', data: { line: 2 } }];
  const edges = seeds.flatMap((path, i) => candidates.slice(0, 10).map((candidate, j) => ({ source: `file:${path}`, target: `file:${candidate}`, relation: 'implemented_by', weight: (j < 2 ? 1 : (j - 1) / 10) + i / 20 })));
  edges.push({ source: nodes[20].id, target: nodes[32].id, relation: 'related_doc', weight: 0 });
  const overlay = { status: 'available', edges: seeds.flatMap((path, i) => [10, 11].map((j) => ({ source: `file:${path}`, target: `file:${candidates[j]}`, relation: 'vector_similarity', weight: (i + j) / 10, score: j / 12 }))) };
  overlay.edges.push({ source: nodes[0].id, target: 'file:absent.md', relation: 'vector_similarity', weight: 5 });
  return { root, graph: { nodes, edges }, seeds, overlay };
}

// Full serialized reports frozen from checkout 293153053a (before preprocessing).
for (const [name, count, reverse, related, hash] of [
  ['single asymmetric limit', 1, false, 0, '829546e5b15b2ac8718561a536a8350d6b568e2b4244b801f5c67ae51e1a7148'],
  ['two seeds with distinct overlays', 2, false, 10, 'f8ee7e3b7771d3384d7e1230b1ee070cc3e09fa3c46c8caa4b44112c799cadcf'],
  ['twenty reordered seeds', 20, true, 25, '81827295cafca720a51c5531be938d7bd295ca2a4d6863dbc6707a1aab6fca79'],
]) {
  test(`ordered report matches frozen baseline: ${name}`, (t) => {
    const { root, graph, seeds, overlay } = fixture(t);
    const paths = seeds.slice(0, count);
    if (reverse) paths.reverse();
    const allowedSources = new Set(paths.map((path) => `file:${path}`));
    const index = { graph };
    const options = { root, overlay: { ...overlay, edges: overlay.edges.filter((edge) => allowedSources.has(edge.source)) }, related, perSeed: 5 };
    const input = [`./${paths[0]}`, ...paths];
    const impact = buildImpactReport(index, input, options);
    assert.deepEqual(impact.changedFiles, paths);
    assert.deepEqual(impact.warnings, { items: [{ source: 'seed-0.mjs', target: 'absent.md', targetPath: 'absent.md', relation: 'links_to', reason: 'MISSING_FILE', line: 2 }], total: 1, omitted: 0 });
    if (count === 1) {
      assert.equal(impact.related.length, 0);
      assert.equal(impact.perSeed[0].related.length, 5);
      assert.equal(impact.perSeed[0].omittedRelated, impact.omittedRelated - 5);
    }
    assert.equal(createHash('sha256').update(JSON.stringify(impact)).digest('hex'), hash);
    const preparedReferences = prepareImpactReferences(index, root, paths);
    const preparedPprGraph = prepareImpactRankingGraph(preparedReferences.index);
    assert.deepEqual(buildImpactReport(index, input, { ...options, preparedReferences, preparedPprGraph }), impact);
  });
}

test('prepared iteration preserves legacy raw probabilities and edge-only seed order', () => {
  const graph = { nodes: [{ id: 'A' }], edges: [{ source: 'A', target: 'B', weight: 1 }, { source: 'B', target: 'B', weight: 2 }] };
  const overlay = [{ source: 'C', target: 'A', weight: 3 }];
  const policy = { ppr: { damping: 0.5, iterations: 1 }, relationWeights: {} };
  // Both seeds start at 0.5. B contributes 0.25 split 1:2:2, C sends 0.25 to A.
  const base = preparePprGraph(graph, policy);
  assert.deepEqual([...rankPreparedPpr(base, ['C', 'B'], overlay)], [['A', 0.3], ['C', 0.25], ['B', 0.44999999999999996]]);
  assert.deepEqual([...base.baseOutWeight], [1, 5]);
});
