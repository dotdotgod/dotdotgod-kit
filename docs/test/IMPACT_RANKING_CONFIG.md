# Impact Ranking Verification

## Scope

Verify fixed PPR-only connection scoring, memory policy, dynamic traceability relation weights, migration of retired ranking config, explainable output, and calibration invariants.

## Automated Coverage

| Area | Expected coverage |
| --- | --- |
| Fixed policy | Connection cap `80`, memory cap `20`, damping/iterations/tolerance, and internal reference `0.4` are deterministic and read-only. |
| Compatibility config | Any `impactRanking` value, shape, retired field, or unknown nested field is non-blocking; retired fields behave like absence and remain omitted from resolved/init output. |
| Vector semantic boundary | Valid enabled/threshold/top-K values apply; malformed values fall back to defaults, lexical-only fields are ignored, request-local edges add no semantic score bucket, and failures retain structural results. |
| Dynamic weights | Configured traceability relations exclusively supply their PPR weights; zero weight disables traversal. |
| Score breakdown | Seeds score `100`; non-seeds expose connection probability/reference/PPR, memory priority/adjustment, and optional direct evidence. |
| Removed bonuses | Curated, test, verification, proximity, semantic-only, and node-type evidence receive no separate score or comparator bonus. |
| Memory | Priority, fresh/stale, body exclusion, archive-seed exception, and `0..20` cap are asserted. |
| Fixed normalization | Strong/weak weighted paths separate without runtime candidate-maximum normalization. |
| Multi-seed | Inputs are ordered/deduplicated, restart is equal, seeds lead, per-seed results are bounded, and seed order does not alter probabilities. |
| Candidate stability | Adding disconnected nodes leaves existing probabilities/scores unchanged. |
| Output compatibility | JSON/YML/compact keep changed files, groups, reasons, omitted counts, ranking method, and reference diagnostics. |
| Quality evidence | Evaluator reports legacy deltas, saturation, raw calibration fixture values, candidate independence, seed-order invariance, and a deterministic vector-overlay fixture. |
| Vector safety | Profiles are byte/character/metadata bounded; secret-like, binary, generated, unsupported, symlink, and root-escaping sources contribute no body text; changed text/vectors are not persisted. |

## Broken Reference Coverage

`packages/cli/test/impact-references.test.mjs` covers missing Markdown/traceability files, same/cross-document broken anchors, encoded and duplicate-heading anchors, mixed valid/broken links, target deletion/restoration across compact cache shards, heading rename/restoration, and old-cache rebuilds.

It also verifies request-local PPR exclusion without changing weights, consistent combined/per-seed/groups/compact filtering, slot refill, separate bounded warning counts, deleted-seed context, existing unindexed/directory targets, remote URLs, logical package resources, and uncertain filesystem access. CLI subprocess checks exercise default/compact/JSON/YAML warnings with warning-only success and no source repair; explorer HTTP checks enforce graph/list membership, no dangling edges, and accessible text-only warning rendering.

Run the focused suite from any repository working directory:

```bash
node --test packages/cli/test/impact-references.test.mjs
```

## Prepared Ranking And Cache Fixtures

Run from the repository root on private temporary roots, with a fake embedder:

```bash
node --test packages/cli/test/{impact-references,impact-ppr-prepared,impact-vector-overlay}.test.mjs
```

- Compare prepared PPR against the uncached ranking oracle for one, two and twenty seeds. Check raw scores and ordering, aggregate vs seed-local overlay weights, and the single-seed case with zero combined slots but five per-seed slots and correct omissions.
- The D1 cold fixture must return structural results with semantic status `unavailable`, zero inference and no SQLite/lock creation. With a prepared corpus, assert one batched **query** embed and zero document embeds, exact per-file cosine maxima and deterministic ties. Assert that the reader closes before inference and changed-profile canaries never reach disk or diagnostics.
- `impact-query-vector-cache.test.mjs`: overlapping, reordered and edited seeds must embed 5, 1, 0, 0 and 1 query inputs, no documents. Compare per-seed scores, order and warnings with bypass. Check privacy canaries, byte limits, active expiry, abort, eviction and unsafe aliases. Use an existing offline model for ONNX parity.
- Backdated same-size doc edits must exclude stale vectors immediately. Replace SQLite at the same path with the same profile, source hashes and row IDs but different vectors: the new instance must invalidate reuse and change the expected winner. Test legacy replacement bypass, malformed batch recovery and abort. Compare scores to independent dot products.
- For warm compact reports, compare to an uncached result and record hits, misses, bypasses and eviction. Include reordered seeds, same-path and unindexed seed edits, heading-only edits, denied and restored unindexed targets, coarse stats, target removal/restoration, policy/profile changes, more than 512 external targets, transient inference failure and more than 32 distinct entries. A bypass is not a hit. Same-seed eligible hits skip ranking and inference; different seeds can reuse M1 without reusing the report.

See [CLI interface fixtures](CLI_INTERFACE.md#impact-and-index-fixtures) for output parity and advisory clearance.

## Traceability-Key Cases

- Default relations `implemented_by`, `verified_by`, `related_doc`, and `design_decision` retain weights `4`, `4`, `3`, and `3`.
- Custom path and command relations create weighted graph edges with traceability-key metadata.
- Complete-list removal means omitted fields are invalid in top-level and contract blocks.
- Stable command IDs do not change when sibling commands are reordered.
- Reserved relation collisions and duplicate key/relation definitions fail validation.

## Migration Assertions

Legacy Precision@5/10, Recall@10, MRR, and nDCG@10 regression is accepted because specialized direct/type bonuses were explicitly removed. Tests must not recover those metrics with hidden selection tiers. Blocking calibration assertions are score separation, no unnecessary fixture saturation, disconnected-candidate stability, and multi-seed order invariance.

## Commands

```bash
pnpm --filter @dotdotgod/cli test
node packages/cli/bin/dotdotgod.mjs graph impact . --changed packages/cli/src/core.mjs --json
node packages/cli/bin/dotdotgod.mjs graph impact . --changed packages/cli/src/core.mjs --yml
node scripts/evaluate-graph-impact.mjs . --json
node packages/cli/bin/dotdotgod.mjs validate . --include-local-memory --check-index
```

## Expected JSON

- `impact.ranking.method` is `weighted-personalized-pagerank+memory`.
- `connectionCap`, `memoryCap`, and `pprReference` are `80`, `20`, and `0.4`.
- Top-level `related` mirrors `impact.related`.
- Changed seeds lead with `impactScore: 100` and `scoreBreakdown.seed: 100`.
- Non-seed breakdown has `connection` and `memory`, not legacy buckets.
- Compact JSON retains the method/reference but omits verbose diagnostics.
