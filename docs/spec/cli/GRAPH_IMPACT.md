# CLI Graph Impact

## Purpose

`dotdotgod graph impact` gives agents a bounded, structured review list for changed files before broad verification, commits, pushes, publishing, or final handoff.

## Requirements

- `dotdotgod graph impact <root>` MUST require at least one `--changed <path>` and MUST accept repeated `--changed` options.
- Repeated changed paths MUST be deduplicated by first occurrence while preserving input order, and more than 20 unique changed paths MUST fail with `TOO_MANY_CHANGED` before index refresh.
- Multi-file impact MUST use an equal-weight multi-seed Personalized PageRank. Changed files remain explicit seed context in `changed` and `changedFiles`, but MUST NOT appear in `related`, per-seed related lists, or grouped related results.
- Non-seed scores MUST use fixed weighted PPR connection `80` plus memory policy `20`, with candidate-independent internal PPR reference `0.4` exposed in ranking diagnostics.
- Direct, curated, verification/test, semantic-only, and node-type evidence MUST NOT receive separate score or ordering bonuses; relation weights influence rank only through PPR and direct reasons remain explanation-only.
- Impact MUST use only usable prepared documentation vectors of the resolved profile. A cold or unusable corpus MUST yield current structural results with semantic status `unavailable`, without document embedding or vector-store writes. Disabled semantics MUST remain disabled.
- With a usable corpus, MCP MAY reuse per-seed query vectors in process RAM. Batch only misses; recompute exact cosine against the current corpus. CLI one-shot requests bypass reuse. Edges use relation weight times cosine and affect discovery and PPR without modifying the index. Profiles, input text and query vectors MUST NOT be persisted. Vector failures degrade to structural-only `unavailable`, never lexical semantic edges; cancellation is not a successful review.
- The score breakdown MUST expose `connection.ppr`, raw probability/reference, `memory.priority`, memory policy adjustments, and optional strongest direct relation evidence.
- Structured results MUST preserve legacy `changed` as the first changed path, expose all normalized paths as `changedFiles`, keep `related` as the bounded combined non-seed ranking, and include at most five non-seed related nodes per changed file in `perSeed`.
- Shared related nodes MAY repeat across `perSeed` lists, while the combined `related` ranking MUST deduplicate nodes.
- The command MAY include one output mode: `--compact`, `--json`, or `--yml`/`--yaml`.
- `--yml`/`--yaml` MUST return compact structured agent-facing output with changed files, per-seed top-five results, grouped docs, tests, files, scores, reasons, omitted counts, status metadata, and recommended actions. Compact and YML list unseen top IDs (`additional_ranked_ids` in YML) and suggest `--json` for more detail when results are abbreviated.
- `graph serve <root>` MUST accept loopback `--host` and optional `--port`, reject legacy `--changed` with guidance to use `graph impact`, and serve standalone traceability without Obsidian. `GET /api/graph` MUST resolve config, refresh the index, and return only configured relations without local-memory or missing endpoints.
- The D3/Canvas UI MUST show relation colors, arrows, optional weighted widths, document-group colors, compact hover labels, a searchable file list, and path copying. The legend hides disabled relations and orphan endpoints, not shared endpoints. Markdown-only mode keeps only `.md` endpoints. Node and browser MUST pick the highest-weight relation per directed pair, breaking ties by relation ID.
- The right rail MUST provide document-only, legend visibility, weighted width, and reload controls. No legacy impact/reroot API, structural explorer payload, or reveal modes; standalone impact ranking and output are unchanged.
- `graph export <root> [--json]` MUST atomically write the same resolved relations to `.dotdotgod/traceability.json` without an absolute root for the [desktop plugin](../OBSIDIAN_PLUGIN.md).
- Unknown graph subcommands (e.g. `graph query`) and missing `--changed` MUST exit `2` without refreshing or creating `.dotdotgod/`. Human diagnostics go to stderr.
- Missing `--changed` with `--json` MUST return `ok: false`, `command: "graph impact"`, `error.code: "MISSING_CHANGED"`, and usage. With `--yml`, return structured `ok: false` YAML.
- Conflicting output modes MUST exit `2` with `OUTPUT_MODE_CONFLICT`.

## Broken Reference Warnings

- Impact MUST classify confirmed missing local files and broken same/cross-document Markdown heading anchors before PPR and result limits. Anchor decoding and duplicate-heading rules MUST match the existing Markdown validator.
- Missing non-seed files and their incident edges MUST be excluded from the request-local graph. Incoming references to explicit deleted seeds MUST remain so referring documents stay reviewable in combined/per-seed results and explorer membership; missing-file warnings MUST still explain those references. Broken anchors MUST exclude only invalid reference evidence; independently valid links or other structural evidence to an existing file MUST remain.
- Combined, per-seed, grouped, and compact lists MUST share validity decisions and refill available slots with valid candidates. Explicit changed-file seeds MUST remain context, including deleted files, and MUST NOT count as ordinary omitted related results.
- Diagnostics MUST preserve source, target, target path, relation, reason (`MISSING_FILE`, `BROKEN_ANCHOR`, or `REFERENCE_UNAVAILABLE`), and source line when available. README route duplicates MUST not duplicate ordinary-link warnings.
- `impact.warnings` MUST expose deterministically ordered `items` (at most 20), `total`, and `omitted`, separately from ranking truncation counts. Warnings MUST cover sources structurally connected to changed roots in the pre-filter graph, including broken-reference evidence.
- Default/compact output MUST explain exclusions; JSON and YAML MUST expose structured warnings. Broken references alone MUST NOT fail the command or rewrite source documents. Uncertain filesystem access MUST warn without claiming a confirmed broken reference or excluding its evidence.
- Existing unindexed targets and directories MUST remain valid. Remote URLs MUST NOT be checked; logical commands, dependencies, and package glob declarations MUST NOT be interpreted as missing files.
- Original references MUST remain source-owned index evidence so target deletion/restoration or heading changes can be reclassified without editing an unchanged referring document. Old caches without this evidence MUST rebuild.

## CLI And MCP Equivalence

For equivalent inputs and live state, MCP `project_impact` MUST match CLI compact candidates, order, explanations, semantic status and warnings. A cache hit MUST use current index status and metadata and follow normal [session clearance](../ADVISORY_IMPACT.md#review-clearance-and-unbound-mcp), not replay it.

## Traceability



<!-- dotdotgod:traceability-links:start version=1 source=json-dotdotgod -->
<!-- generated: do not edit manually -->

### Traceability Links

- Implemented by:
  - [packages/cli/src/core.mjs](../../../packages/cli/src/core.mjs)
  - [packages/cli/src/commands/graph.mjs](../../../packages/cli/src/commands/graph.mjs)
  - [packages/cli/src/impact/report.mjs](../../../packages/cli/src/impact/report.mjs)
  - [packages/cli/src/impact/references.mjs](../../../packages/cli/src/impact/references.mjs)
  - [packages/cli/src/graph/extract.mjs](../../../packages/cli/src/graph/extract.mjs)
  - [packages/cli/src/graph/metadata.mjs](../../../packages/cli/src/graph/metadata.mjs)
  - [packages/cli/src/impact/scoring.mjs](../../../packages/cli/src/impact/scoring.mjs)
  - [packages/cli/src/impact/format.mjs](../../../packages/cli/src/impact/format.mjs)
  - [packages/cli/src/impact/vector-overlay.mjs](../../../packages/cli/src/impact/vector-overlay.mjs)
  - [packages/cli/src/impact/vector-profile.mjs](../../../packages/cli/src/impact/vector-profile.mjs)
  - [packages/cli/src/graph-view/traceability.mjs](../../../packages/cli/src/graph-view/traceability.mjs)
  - [packages/cli/src/graph-view/server.mjs](../../../packages/cli/src/graph-view/server.mjs)
- Verified by:
  - [packages/cli/test/core.test.mjs](../../../packages/cli/test/core.test.mjs)
  - [packages/cli/test/e2e.test.mjs](../../../packages/cli/test/e2e.test.mjs)
  - [packages/cli/test/impact-references.test.mjs](../../../packages/cli/test/impact-references.test.mjs)
  - [packages/cli/test/traceability-web.test.mjs](../../../packages/cli/test/traceability-web.test.mjs)
  - [docs/test/CLI_INTERFACE.md](../../test/CLI_INTERFACE.md)
  - [docs/test/IMPACT_RANKING_CONFIG.md](../../test/IMPACT_RANKING_CONFIG.md)
- Related docs:
  - [docs/spec/IMPACT_RANKING_CONFIG.md](../IMPACT_RANKING_CONFIG.md)
  - [docs/test/README.md](../../test/README.md)
  - [packages/cli/README.md](../../../packages/cli/README.md)

<!-- dotdotgod:traceability-links:end -->

```json dotdotgod
{"kind":"spec","implementedBy":["packages/cli/src/core.mjs","packages/cli/src/commands/graph.mjs","packages/cli/src/impact/report.mjs","packages/cli/src/impact/references.mjs","packages/cli/src/graph/extract.mjs","packages/cli/src/graph/metadata.mjs","packages/cli/src/impact/scoring.mjs","packages/cli/src/impact/format.mjs","packages/cli/src/impact/vector-overlay.mjs","packages/cli/src/impact/vector-profile.mjs","packages/cli/src/graph-view/traceability.mjs","packages/cli/src/graph-view/server.mjs"],"verifiedBy":["packages/cli/test/core.test.mjs","packages/cli/test/e2e.test.mjs","packages/cli/test/impact-references.test.mjs","packages/cli/test/traceability-web.test.mjs","docs/test/CLI_INTERFACE.md","docs/test/IMPACT_RANKING_CONFIG.md"],"relatedDocs":["docs/spec/IMPACT_RANKING_CONFIG.md","docs/test/README.md","packages/cli/README.md"],"designDecisions":[]}
```
