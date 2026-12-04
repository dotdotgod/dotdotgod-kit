import { SEMANTIC_RELATIONS, resolveMemoryArea } from '../memory/config.mjs';
import { relationWeight } from '../graph/communities.mjs';

export function isTestPath(path = '') {
  return /(^|\/)(test|tests)\//.test(path) || /\.(test|spec)\.(mjs|cjs|js|jsx|ts|tsx)$/.test(path);
}

export function docsArea(path = '', config) {
  const area = resolveMemoryArea(path, config);
  const byRole = { 'behavior-truth': 'spec', 'architecture-rationale': 'arch', 'verification-knowledge': 'test-docs', 'active-task-intent': 'plan', 'historical-memory-map': 'archive-index', 'historical-memory-body': 'archive-index', 'project-documentation': 'docs', 'documentation-routing-map': 'docs' };
  return byRole[area?.role] ?? (area?.id === 'spec' ? 'spec' : area?.id === 'architecture' ? 'arch' : area?.id === 'test' ? 'test-docs' : undefined);
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function roundScore(value) {
  return Math.round(value * 10) / 10;
}

function roundProbability(value) {
  return Math.round(value * 1000000) / 1000000;
}

const edgeWeight = (edge, policy) => edge.weight ?? policy.relationWeights[edge.relation] ?? relationWeight(edge.relation);

export function preparePprGraph(graph, policy) {
  const nodeById = new Map(graph.nodes.map(({ references, ...node }) => [node.id, node]));
  const ids = [...nodeById.keys()];
  const indexById = new Map(ids.map((id, i) => [id, i]));
  const adjacency = ids.map(() => []);
  const incident = new Map();
  function index(id) {
    if (!indexById.has(id)) {
      indexById.set(id, ids.length);
      ids.push(id);
      adjacency.push([]);
    }
    return indexById.get(id);
  }
  function addIncident(id, edgeIndex) {
    if (!incident.has(id)) incident.set(id, []);
    incident.get(id).push(edgeIndex);
  }
  for (const [i, edge] of graph.edges.entries()) {
    addIncident(edge.source, i);
    if (edge.target !== edge.source) addIncident(edge.target, i);
    const weight = edgeWeight(edge, policy);
    if (weight <= 0) continue;
    const source = index(edge.source);
    const target = index(edge.target);
    adjacency[source].push([target, weight]);
    adjacency[target].push([source, weight]);
  }
  const baseOutWeight = Float64Array.from(adjacency, (edges) => edges.reduce((sum, [, weight]) => sum + weight, 0));
  return { policy, ids, indexById, adjacency, baseOutWeight, nodeById, incident, edges: graph.edges };
}

export function rankPreparedPpr(base, seeds, overlayEdges = []) {
  const { policy, ids, indexById, adjacency, baseOutWeight, nodeById } = base;
  const seedList = Array.isArray(seeds) ? [...new Set(seeds)] : [seeds];
  const restart = seedList.length > 0 ? 1 / seedList.length : 0;
  const damping = policy.ppr.damping ?? 0.85;
  const iterations = policy.ppr.iterations ?? 20;
  const tolerance = policy.ppr.tolerance ?? 0.000001;
  const extra = new Map();
  function index(id) {
    if (indexById.has(id)) return indexById.get(id);
    if (!extra.has(id)) extra.set(id, ids.length + extra.size);
    return extra.get(id);
  }
  const seedIndices = seedList.map(index);
  const overlay = new Map();
  for (const edge of overlayEdges) {
    const weight = edgeWeight(edge, policy);
    if (weight <= 0) continue;
    const source = index(edge.source);
    const target = index(edge.target);
    if (!overlay.has(source)) overlay.set(source, []);
    if (!overlay.has(target)) overlay.set(target, []);
    overlay.get(source).push([target, weight]);
    overlay.get(target).push([source, weight]);
  }
  const count = ids.length + extra.size;
  const outWeight = new Float64Array(count);
  outWeight.set(baseOutWeight);
  for (const [source, neighbors] of overlay) for (const [, weight] of neighbors) outWeight[source] += weight;

  // Legacy order is graph nodes, absent seeds, then edge-only endpoints. Keep
  // addition order even when a seed was already indexed as an edge endpoint.
  const early = new Set(seedIndices.filter((i) => i >= nodeById.size));
  let order;
  if (early.size) {
    order = Array.from({ length: nodeById.size }, (_, i) => i);
    for (const i of early) order.push(i);
    for (let i = nodeById.size; i < count; i += 1) if (!early.has(i)) order.push(i);
  }
  let ranks = new Float64Array(count);
  let next = new Float64Array(count);
  for (const i of seedIndices) ranks[i] = restart;
  for (let i = 0; i < iterations; i += 1) {
    next.fill(0);
    for (const seed of seedIndices) next[seed] = (1 - damping) * restart;
    for (let j = 0; j < count; j += 1) {
      const source = order ? order[j] : j;
      const rank = ranks[source];
      const total = outWeight[source];
      if (rank === 0 || total === 0) continue;
      for (const [target, weight] of adjacency[source] ?? []) next[target] += damping * rank * (weight / total);
      for (const [target, weight] of overlay.get(source) ?? []) next[target] += damping * rank * (weight / total);
    }
    let delta = 0;
    for (let j = 0; j < count; j += 1) {
      const i = order ? order[j] : j;
      delta += Math.abs(next[i] - ranks[i]);
    }
    [ranks, next] = [next, ranks];
    if (delta < tolerance) break;
  }
  const allIds = extra.size ? [...ids, ...extra.keys()] : ids;
  return new Map(allIds.map((id, j) => {
    const i = order ? order[j] : j;
    return [allIds[i], ranks[i]];
  }));
}

export function buildPersonalizedPageRank(graph, seeds, policy) {
  return rankPreparedPpr(preparePprGraph(graph, policy), seeds);
}

export function scoreImpactItem(item, seeds, changedPaths, policy, pprScores, config) {
  const seedSet = seeds instanceof Set ? seeds : new Set(Array.isArray(seeds) ? seeds : [seeds]);
  const paths = Array.isArray(changedPaths) ? changedPaths : [changedPaths];
  const archiveSeeded = paths.some((path) => resolveMemoryArea(path, config)?.role?.startsWith('historical-memory'));
  if (seedSet.has(item.id)) return { impactScore: 100, scoreBreakdown: { seed: 100, connection: { ppr: 80, reference: policy.ppr.reference }, memory: { priority: 20, policyAdjustments: 0 } } };
  const retrieval = item.retrieval ?? {};
  const probability = pprScores.get(item.id) ?? 0;
  const connection = clamp((probability / policy.ppr.reference) * policy.connectionCap, 0, policy.connectionCap);
  const priority = clamp(((retrieval.priority ?? 30) / 100) * 15, 0, 15);
  let policyAdjustments = retrieval.freshness === 'fresh' ? 5 : retrieval.freshness === 'stale' ? -5 : 0;
  if (retrieval.includeBodiesByDefault === false && !archiveSeeded) policyAdjustments -= 5;
  const memory = clamp(priority + policyAdjustments, 0, policy.memoryCap);
  const reasons = item.reasons ?? [];
  const strongestReason = (values) => [...values].sort((a, b) => {
    const weightDelta = (policy.relationWeights[baseImpactReason(b)] ?? relationWeight(baseImpactReason(b))) - (policy.relationWeights[baseImpactReason(a)] ?? relationWeight(baseImpactReason(a)));
    return weightDelta || a.localeCompare(b);
  })[0];
  const strongestDirectRelation = strongestReason(reasons.filter((reason) => reason !== 'changed-file'));
  const impactScore = clamp(connection + memory, 0, 100);
  return {
    impactScore: roundScore(impactScore),
    scoreBreakdown: {
      connection: { ppr: roundScore(connection), probability: roundProbability(probability), reference: policy.ppr.reference },
      memory: { priority: roundScore(priority), policyAdjustments: roundScore(policyAdjustments) },
      ...(strongestDirectRelation ? { strongestDirectRelation } : {}),
    },
  };
}

const CURATED_IMPACT_REASONS = new Set(['implemented_by', 'verified_by', 'related_doc', 'design_decision', 'verification_command', 'links_to', 'routes_to', 'belongs_to_area']);
const LOW_ACTIONABILITY_IMPACT_TYPES = new Set(['dependency', 'package', 'script', 'binary', 'heading', 'memory_area']);

function baseImpactReason(reason = '') {
  return reason.replace(/^incoming:/, '');
}

export function isSemanticImpactReason(reason = '') {
  return SEMANTIC_RELATIONS.has(baseImpactReason(reason));
}

function isCuratedImpactReason(reason = '') {
  return CURATED_IMPACT_REASONS.has(baseImpactReason(reason));
}

export function hasCuratedImpactReason(item) {
  return item.hasCuratedEvidence === true || (item.reasons ?? []).some((reason) => isCuratedImpactReason(reason));
}

export function isSemanticOnlyImpactItem(item) {
  const reasons = item.reasons ?? [];
  return reasons.length > 0 && reasons.every((reason) => isSemanticImpactReason(reason));
}

export function isLowActionabilityImpactItem(item) {
  return LOW_ACTIONABILITY_IMPACT_TYPES.has(item.type);
}

export function compareImpactItems(seeds) {
  const seedList = Array.isArray(seeds) ? seeds : [seeds];
  const seedOrder = new Map(seedList.map((seed, index) => [seed, index]));
  return (a, b) => {
    const aSeed = seedOrder.get(a.id);
    const bSeed = seedOrder.get(b.id);
    if (aSeed !== undefined || bSeed !== undefined) {
      if (aSeed === undefined) return 1;
      if (bSeed === undefined) return -1;
      return aSeed - bSeed;
    }
    return (b.impactScore ?? 0) - (a.impactScore ?? 0) || a.id.localeCompare(b.id);
  };
}
