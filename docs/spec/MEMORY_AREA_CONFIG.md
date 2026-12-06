# Memory Area Config

## Config and Documentation Root

Optional `dotdotgod.config.json` at the workspace root configures memory, traceability, validation, and retrieval. Inspect resolved policy with `dotdotgod config <root>` or materialize defaults with `dotdotgod config init <root>`. Invalid config produces repairable diagnostics (including `DOCUMENTATION_CONFIG_INVALID_ROOT`); consumers that use fallback get built-in defaults, not permission grants.

`documentation.root` defaults to `docs`. Use a nested path such as `docs/team` or `.` for the workspace itself. Portable relative paths normalize to forward slashes; `./` and `docs/..` can resolve to `.`, and `a/../docs` to `docs`. Blank, absolute/drive/UNC, escaping, control/bidi, glob, secret-like and reserved paths are invalid. Filesystem consumers check raw segments and real containment before relying on normalization; cancellation cannot hide an unsafe ancestor. A canonical file ID is concrete, repo-relative, and never starts with `./`.

## Areas and Defaults

`memory.areas` is ordered: the first match after per-area exclusions wins. Fields:

- `id` (unique kebab-case), `label` (display name), and `role` (retrieval metadata).
- `paths` (non-empty array) and optional `excludePaths`. Supported patterns are exact paths, `dir/**`, `**/suffix`, and the case-insensitive Markdown catch-all `**/*.md`. General globs and lexical escapes are invalid; scalar path values are invalid.
- `scope`: `shared` (durable project memory) or `local` (working memory); `freshness`: `fresh` (current) or `stale` (historical).
- `priority`: integer 0–100 for bounded retrieval ordering.
- `includeBodiesByDefault`: boolean for default graph indexing, independent of the documentation map and vector corpus.
- Optional non-empty `description` and `clarify` metadata for document-clarity skills. `clarify.audience` and `editRules` are arrays of non-empty strings; `documentType` and `clarityGoal` are non-empty strings. Neither field changes enforcement; without metadata, skills infer purpose from content, the nearest README, and links.

Defaults: root `AGENTS.md`, `CLAUDE.md`, `CODEX.md` and `README.md` are shared/fresh rules, entrypoints and overview. The documentation root contributes a shared/fresh index and `spec/**`, `arch/**`, `test/**` areas; `plan/**` is local/fresh. The archive README is a local/stale map with bodies enabled, ahead of local/stale archive bodies, which are disabled. Consult the map first and open history through targeted lookup. A final low-priority `docs` area catches remaining documentation. Defaults omit clarity metadata.

Root-derived paths are joined once (`docs/team/**`, not `docs/team/team/**`); IDs do not change. At `.` the root README is owned only by the overview default; the catch-all is `**/*.md`, not source files. Explicit policy arrays replace their defaults and are not rebased. Required traceability defaults to the root's `spec/**` with README exclusions, independently of area classification.

## Managed Markdown and Load

The primary root plus concrete external area selections (exact Markdown files or `dir/**`) form the managed corpus. Baseline rules, entrypoint and overview areas do not extend discovery outside a non-workspace root. Eligible external files remain available when the primary root is missing; an unsafe primary is not treated as an empty directory. Reserved, secret and build/cache paths are pruned; safe dot paths require concrete opt-in. Directory symlinks are not traversed, and eligible Markdown aliases deduplicate by canonical target. See the [architecture](../arch/MEMORY_AREA_CONFIG.md) for consumer differences.

`load.documentationSummary.exclude` filters the CLI map, ordinary MCP `project_load` map and documentation query corpus. Omission (including `load: {}`) defaults to the resolved plan and archive routes when available. Explicit `[]` removes that filter, not gitignore, scope or safety checks. Pi `/dd:load` applies exclusions **and** shared-only selection, so `[]` does not expose local documents in its map or focused query. Exclusions do not reclassify areas or change baseline entrypoints, graph body policy, or targeted reads. `config init` materializes the defaults. Legacy `load.pinnedPaths` and `load.pinnedBodies` are accepted, ignored, and resolve to empty arrays.

Graph discovery can recover ignored files through enabled local exact paths and `dir/**` roots under normal safety and traversal limits; broad suffix patterns do not start a walk.

## Plan and Archive Routes

`active-task-intent` selects the plan directory; `historical-memory-body` selects the archive, otherwise `historical-memory-map` can select it (an exact Markdown map uses its parent). Each selected role must identify one concrete non-root directory via an exact path or `dir/**`. Without a corresponding role, use `plan` or `archive` joined to the documentation root. Ambiguous or invalid routes are unavailable rather than falling back for native grants. Routing and area metadata alone confer no authority; see [Native Plan Storage](NATIVE_PLAN_STORAGE.md).

## Plan Mode Policy Data

```json
{"planMode":{"commands":[],"markdown":{"allow":[],"deny":[]}}}
```

Omitted arrays are empty. Command rules require `effect` (`allow` or `deny`), canonical absolute `executable` and `cwd` without globs, and exact string-array `args` (no trimming or expansion). Schema checks path spelling, not filesystem identity. Markdown lists accept exact canonical repo-relative paths or terminal `/**`, not traversal, suffix or general globs. The pure validator can allow absolute paths for user policy only. Legacy `planMode.writablePaths` is ignored. Normalized output copies rule objects and arrays.

Schema acceptance is not Pi approval. Pi owns provenance, activation, default roots, deny precedence, and runtime checks. Empty allow lists do not add paths or remove defaults; use deny for exclusions. Non-Markdown targets are not write candidates.

## Config Diagnostics

Validation reports invalid JSON or non-object config; invalid areas, path lists, duplicate patterns not excluded by the later area, and malformed area metadata; malformed fuzzy reference-expansion low-signal `add`/`remove` arrays; and invalid `load`, `load.documentationSummary`, or exclusion arrays. Unsupported `planMode` fields and malformed rules identify the precise field.

## Traceability



<!-- dotdotgod:traceability-links:start version=1 source=json-dotdotgod -->
<!-- generated: do not edit manually -->

### Traceability Links

- Implemented by:
  - [packages/cli/src/memory/config.mjs](../../packages/cli/src/memory/config.mjs)
  - [packages/cli/src/core.mjs](../../packages/cli/src/core.mjs)
  - [packages/cli/src/commands/query.mjs](../../packages/cli/src/commands/query.mjs)
  - [packages/cli/src/memory/paths.mjs](../../packages/cli/src/memory/paths.mjs)
  - [packages/cli/src/memory/corpus.mjs](../../packages/cli/src/memory/corpus.mjs)
- Verified by:
  - [packages/cli/test/core.test.mjs](../../packages/cli/test/core.test.mjs)
  - [packages/cli/test/e2e.test.mjs](../../packages/cli/test/e2e.test.mjs)
  - [docs/test/README.md](../test/README.md)
  - [docs/test/MEMORY_AREA_CONFIG.md](../test/MEMORY_AREA_CONFIG.md)
  - [packages/cli/test/flexible-paths.test.mjs](../../packages/cli/test/flexible-paths.test.mjs)
  - [packages/cli/test/flexible-corpus.test.mjs](../../packages/cli/test/flexible-corpus.test.mjs)
- Related docs:
  - [docs/spec/CONFIG_COMMAND.md](CONFIG_COMMAND.md)
- Design decisions:
  - [docs/arch/MEMORY_AREA_CONFIG.md](../arch/MEMORY_AREA_CONFIG.md)
  - [docs/arch/DOCS_STRUCTURE.md](../arch/DOCS_STRUCTURE.md)
  - [docs/arch/VALIDATION_ARCHITECTURE.md](../arch/VALIDATION_ARCHITECTURE.md)

<!-- dotdotgod:traceability-links:end -->

```json dotdotgod
{"kind":"spec","implementedBy":["packages/cli/src/memory/config.mjs","packages/cli/src/core.mjs","packages/cli/src/commands/query.mjs","packages/cli/src/memory/paths.mjs","packages/cli/src/memory/corpus.mjs"],"verifiedBy":["packages/cli/test/core.test.mjs","packages/cli/test/e2e.test.mjs","docs/test/README.md","docs/test/MEMORY_AREA_CONFIG.md","packages/cli/test/flexible-paths.test.mjs","packages/cli/test/flexible-corpus.test.mjs"],"relatedDocs":["docs/spec/CONFIG_COMMAND.md"],"designDecisions":["docs/arch/MEMORY_AREA_CONFIG.md","docs/arch/DOCS_STRUCTURE.md","docs/arch/VALIDATION_ARCHITECTURE.md"]}
```
