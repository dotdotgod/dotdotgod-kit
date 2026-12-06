# Memory Area Config Architecture

## Purpose

Memory-area config turns the docs-first memory model into an explicit project policy. The CLI uses the policy to classify files, attach graph retrieval metadata, and decide which historical bodies are indexed or searched by default.

## Vocabulary

- **Shared memory:** committed durable project memory for all agents. Default examples are `docs/spec/`, `docs/arch/`, and `docs/test/`.
- **Local memory:** ignored project-local memory. Default examples are `docs/plan/` and `docs/archive/`.
- **Fresh memory:** current or active memory that should rank high in retrieval. Default examples are active plans and current docs indexes.
- **Stale memory:** historical or completed memory that should remain available, but should not be loaded indiscriminately.
- **Archive map:** the README directly under `docs/archive/`; a stale local index that stays visible by default.
- **Archive body:** files under `docs/archive/**` except the archive map; stale local history excluded by default.

## Config Discovery

The CLI checks the project root for `dotdotgod.config.json`.

If no config exists, or if runtime parsing finds invalid config, the CLI falls back to built-in defaults. Validation still reports config errors so agents can repair them.

`dotdotgod config <root>` exposes the same resolved policy without refreshing the graph cache. `dotdotgod config init <root>` and project initialization write `dotdotgod.config.json` through the same canonical default serializer. Generated adapter fallback templates come from that serializer as well. Runtime config remains root-scoped; there is no global or package-cascading runtime lookup. User-level settings and custom templates are consulted only when initially creating a project config, as described in [`CONFIG_TEMPLATE_ARCHITECTURE.md`](CONFIG_TEMPLATE_ARCHITECTURE.md).

## Default Compatibility

The default config is equivalent to the previous hard-coded behavior:

- shared fresh areas for agent rules, agent entrypoints, project overview, docs index, specs, architecture, and tests
- local fresh area for active plans
- local stale archive map included by default
- local stale archive bodies excluded by default
- a final shared fresh `docs/**` catch-all for concept, report, and project-defined documentation areas

Specific areas keep first-match precedence over the catch-all.

## Path Matching

Each area has ordered `paths` and optional `excludePaths`.

Supported patterns are intentionally small:

- exact repository-relative paths, such as `docs/spec/README.md`
- subtree patterns ending in `/**`, such as `docs/spec/**`
- suffix patterns starting with `**/`, such as `**/README.md`, for traceability exclusions

All configurable path fields are arrays. Scalar strings are validation errors.

The first matching area classifies a path after exclusions are applied. The default order places `archive-map` before `archive-body` so the archive README stays visible while the rest of the archive remains excluded.

## Indexing Policy

File discovery still respects gitignore and the supported text/source/config file filter.

After generic exclusions for secrets, generated files, dependencies, and build outputs, memory-area policy can exclude matched files when `includeBodiesByDefault` is `false`. This keeps archive bodies outside the default graph index. The separate vector corpus follows `load.documentationSummary.exclude` instead.

Ignored local-memory recovery is derived from configured local areas whose bodies are enabled. Exact paths and `/**` subtree roots are walked directly under a hard cap, then every candidate passes the normal index safety and area-inclusion checks. Broad `**/suffix` patterns do not trigger repository-wide local walks. The archive map remains discoverable while the archive-body area's disabled body policy prevents recursive archive indexing.

## Graph Metadata

Each file node receives retrieval metadata derived from the resolved memory area:

- `memoryArea`
- `memoryRole`
- `memoryScope`
- `memoryFreshness`
- `retrievalPriority`
- `retrieval.scope`
- `retrieval.freshness`
- retrieval signals such as `scope:shared`, `scope:local`, `freshness:fresh`, and `freshness:stale`

The graph also creates `memory_area:*` nodes with area label, role, scope, freshness, priority, and inclusion policy. `belongs_to_area` edges carry the same scope and freshness metadata. Optional document-clarity metadata is preserved in resolved config output rather than changing graph ranking semantics.

Impact ranking uses this metadata as the bounded memory-policy component capped at `20`. Structural, configured traceability, and request-local vector relations affect ranking only through weighted PPR; direct, curated, test, semantic, and node-type evidence receive no separate score or ordering bonus. Memory policy complements rather than replaces graph connectivity, while reasons preserve the strongest direct relation as explanation evidence.

## Documentation Corpus and Selection

`memory/paths.mjs` separates normalized roots, file IDs, patterns and real targets. It keeps raw spellings for component checks against the real workspace root, including existing ancestors of missing targets. Internal `..` cannot cancel an unsafe ancestor; outside, dangling and looping links fail. Safety checks apply to both logical and canonical paths. Reads verify regular-file identity; init, traceability and Pi write checks reject symlink traversal and multiply linked files and recheck preconditions. Those checks are not atomic with host mutations.

`memory/corpus.mjs` supplies common Markdown membership for map, query, validation and traceability. The primary root is `docs` by default, can be nested, or can be `.`. For a non-workspace root the corpus can include explicit external exact Markdown paths and `dir/**` roots, not baseline entrypoints. Eligible external areas still work if the primary is missing. Reserved and secret-like paths, dependencies and build/cache directories are pruned. Hidden paths such as `.github` require concrete opt-in; a catch-all does not opt them in. Directory symlinks are not walked. Internal file aliases must pass safety and selection at both ends and deduplicate by canonical ID.

- Ordinary CLI map and MCP `project_load` map honor `load.documentationSummary.exclude`. Omission defaults to the resolved plan/archive routes; explicit `[]` removes only that filter. Query additionally applies gitignore and the requested scope.
- The read-only decision map uses its bounded shared view. Pi `/dd:load` applies shared-only selection as well as the configured exclusions; Pi's focused results use prepared shared query. Plan/archive routes are local for shared-only corpus selection, independently of graph area labels or Git ignore policy.
- Validation adds local documents on request; it and traceability sync can reach eligible required targets independently of that flag. Traceability sync also excludes `traceability.exclude` and otherwise uses the shared corpus.
- The versioned documentation cache policy includes root, load exclusions and external area selections. Prepared reads recheck alias eligibility; policy or alias changes must not surface stale docs. The code corpus and command traceability fields are outside this change.

## Legacy Load Pinned Fields

`load.pinnedPaths` and `load.pinnedBodies` remain accepted as non-blocking compatibility input after removal of the snapshot command. Their values are ignored and normalize to empty arrays, so stale or malformed legacy values cannot affect Load or block unrelated validation. New projects should use the maintained documentation map, README routing, and focused query instead of pinned Load bodies.

## Validation Policy

Validation owns schema checks for the optional config. Projects may omit the config file. Memory scope and git tracking are related but separate: resolved plan and archive routes are ignored by default, with top-level routes anchored; `.dotdotgod` is always required. Explicit whole-tree sharing can remove the requirement for a route, but arbitrary local areas do not generate ignore entries.

Optional `description` and `clarify` fields are metadata for humans and agent skills. They must be valid strings/arrays when present, but they do not affect path matching, inclusion policy, traceability enforcement, impact ranking weights, or default config initialization. Load documentation-summary exclusions are validated independently and do not reclassify memory areas.

The same config file can define `traceability.required` and `traceability.exclude` arrays. When absent, the default traceability policy requires the documentation root’s `spec/**` and excludes `**/README.md`. Custom required arrays replace the default list, which lets projects move behavior-traceability enforcement to other shared documentation areas while keeping the traceability block schema unchanged.

## Related Behavior and Verification

- Behavior spec: [`docs/spec/MEMORY_AREA_CONFIG.md`](../spec/MEMORY_AREA_CONFIG.md).
- Verification doc: [`docs/test/MEMORY_AREA_CONFIG.md`](../test/MEMORY_AREA_CONFIG.md).
- Neighboring config specs: [`docs/spec/TRACEABILITY_CONFIG.md`](../spec/TRACEABILITY_CONFIG.md), [`docs/spec/VALIDATION_CONFIG.md`](../spec/VALIDATION_CONFIG.md), and [`docs/spec/CONFIG_COMMAND.md`](../spec/CONFIG_COMMAND.md).

## Root Resolution and Routing

The resolver derives defaults from the root once, then overlays explicit properties without rebasing them. At `.` the default `docs` area matches Markdown only (`**/*.md`) and there is no second area for the workspace README. `active-task-intent` resolves the active plan route; archive body takes precedence over archive map. Only absence of a corresponding role permits the root-relative default. Native grants separately verify concrete, contained routes and host representability; broader discovery never broadens writes.
