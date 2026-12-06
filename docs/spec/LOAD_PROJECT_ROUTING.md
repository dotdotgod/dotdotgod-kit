# Load Project Routing

## Documentation Map

The shared CLI `map` command discovers Markdown below the configured documentation root and renders repository-relative paths as a prefix-compressed tree for every adapter. Pi invokes `map --json` through its source/package/global CLI resolver and retains a bounded local fallback for CLI-unavailable operation. Directory depth counts `docs/` as depth 1, `docs/spec/` as depth 2, and `docs/spec/plan-mode/` as depth 3 under the default root.

Shared MCP `project_load` returns `ok: false`, `mapUnavailable.code: "MAP_UNAVAILABLE"`, an empty `documentationTree`, and `query: null` when map execution fails. It does not substitute an unconfigured `docs` tree or claim a successful empty map. Agents continue with settings-aware host file inspection and README routing. The service rejects invalid configuration and symlinked documentation roots before map discovery. If the configured root is absent, ordinary Load returns an empty map; focused Load also returns an empty query with a repository-selection hint, without traversing descendants or reading caches.

`load.documentationSummary.exclude` filters complete subtrees from this shared map. Its default values are:

- `docs/plan`
- `docs/archive`

Without arguments, Load requests `dotdotgod map <root> --depth 5 --json` and expands the tree through directory depth 5. At that boundary it lists every directly contained Markdown file and every immediate child directory, regardless of item count. Each child directory gets its own exact recursive directory and Markdown-file count for content hidden below the boundary; Load does not combine multiple children into one anonymous summary or recursively print their contents. It does not silently truncate by directory or item count.

Load lists paths but reads bodies selectively through maintained README indexes and current-task evidence.

## Focused Query

Free-form Load arguments are query text, not mode switches. When arguments are present, Load:

1. runs `dotdotgod query <root> --limit 30 --prepared-only --json -- "<arguments>"` when available
2. presents up to 30 typed documentation-file or code-symbol results, preserving symbol ranges and retrieval warnings
3. runs `dotdotgod map <root> --depth 3 --json` and renders its documentation tree with the same named boundary-child summaries
4. falls back to README routing and targeted reads when query is unavailable

Query searches full shared documentation and code outlines/comments, excluding plan/archive bodies and code implementation passages. Results include path, heading, score and text; symbols add source hash and declaration/body ranges. Verify freshness before targeted implementation reads. See [cli/QUERY.md](cli/QUERY.md).

Focused Load reads existing outlines and compatible committed vector snapshots without building or waiting for writers. A configured but unready snapshot yields keyword results and a warning; it does not start an embedder. With a ready snapshot, only the focus text is embedded. If an optional local runtime is missing at that point, shared `project_load` preserves keyword results and returns a confirmation-gated `vectorUnavailable` recovery offer. `queryUnavailable` remains for a failed query as a whole. Decision prefetch stays offline and keyword-only.

On a failed Pi query, Load surfaces the CLI's `ok: false` string `error` from stdout JSON instead of hiding it behind an exit status. Process errors take precedence; malformed, oversized (over 64 KiB), or unsupported stdout falls back to stderr, then exit status. Each candidate diagnostic is capped at 1,000 characters plus a truncation marker; arbitrary stdout and structured error objects are not dumped. Failed query does not prevent map-only routing.

## Traceability



<!-- dotdotgod:traceability-links:start version=1 source=json-dotdotgod -->
<!-- generated: do not edit manually -->

### Traceability Links

- Implemented by:
  - [packages/pi/extensions/load-project/index.ts](../../packages/pi/extensions/load-project/index.ts)
  - [packages/pi/extensions/load-project/snapshot.ts](../../packages/pi/extensions/load-project/snapshot.ts)
  - [packages/cli/src/commands/map.mjs](../../packages/cli/src/commands/map.mjs)
  - [packages/cli/src/memory/documentation-map.mjs](../../packages/cli/src/memory/documentation-map.mjs)
  - [packages/cli/src/commands/query.mjs](../../packages/cli/src/commands/query.mjs)
  - [packages/cli/src/context/project.mjs](../../packages/cli/src/context/project.mjs)
  - [packages/pi/extensions/load-project/query.ts](../../packages/pi/extensions/load-project/query.ts)
  - [packages/pi/extensions/load-project/map.ts](../../packages/pi/extensions/load-project/map.ts)
- Verified by:
  - [packages/pi/test/project-memory-extension.test.ts](../../packages/pi/test/project-memory-extension.test.ts)
  - [packages/pi/test/load-project-utils.test.ts](../../packages/pi/test/load-project-utils.test.ts)
  - [packages/cli/test/core.test.mjs](../../packages/cli/test/core.test.mjs)
  - [packages/cli/test/e2e.test.mjs](../../packages/cli/test/e2e.test.mjs)
- Related docs:
  - [docs/spec/LOAD_PROJECT.md](LOAD_PROJECT.md)
  - [docs/spec/cli/MAP.md](cli/MAP.md)
  - [docs/spec/cli/QUERY.md](cli/QUERY.md)
- Design decisions:
  - [docs/arch/EXTENSION_ARCHITECTURE.md](../arch/EXTENSION_ARCHITECTURE.md)

<!-- dotdotgod:traceability-links:end -->

```json dotdotgod
{"kind":"spec","implementedBy":["packages/pi/extensions/load-project/index.ts","packages/pi/extensions/load-project/snapshot.ts","packages/cli/src/commands/map.mjs","packages/cli/src/memory/documentation-map.mjs","packages/cli/src/commands/query.mjs","packages/cli/src/context/project.mjs","packages/pi/extensions/load-project/query.ts","packages/pi/extensions/load-project/map.ts"],"verifiedBy":["packages/pi/test/project-memory-extension.test.ts","packages/pi/test/load-project-utils.test.ts","packages/cli/test/core.test.mjs","packages/cli/test/e2e.test.mjs"],"relatedDocs":["docs/spec/LOAD_PROJECT.md","docs/spec/cli/MAP.md","docs/spec/cli/QUERY.md"],"designDecisions":["docs/arch/EXTENSION_ARCHITECTURE.md"]}
```
