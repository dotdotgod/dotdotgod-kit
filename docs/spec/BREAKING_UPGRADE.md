# Breaking Runtime Upgrade

## Before Upgrading

1. Finish active Pi execution or record remaining work in the saved plan. Stop
   affected hosts, MCP servers, workers, and CLI processes. Back up project
   config, host settings, Pi sessions, and any databases you need to retain.
2. If `context.sqlite` predates v4, **back it up and migrate it with a compatible
   older runtime before upgrading**. Verify the result is complete v4 on a copy.
   If that is not possible, keep the backup and decide whether to stay on the old
   runtime or start with an empty context store. The new runtime and `context_heal`
   cannot upgrade it. Context and advisory stores are not rebuildable indexes.
3. Update config and callers as below. If coming from standalone adapters,
   unregister each old integration through its host's native flow before
   installing the unified replacement. See [adapter migration](ADAPTER_MIGRATION.md).
   Do not rely on a `legacy-coexist` status or `LEGACY_COEXIST_CONFLICT`. The
   installer still rejects unmanaged current targets (`UNMANAGED_CONFLICT`) and
   prunes obsolete files only when marker ownership is verified.

## Update Config And Callers

- Delete `load.pinnedPaths`, `load.pinnedBodies`, and `planMode.writablePaths`.
  Use README routing and focused Load for context; do not replace the latter
  field with a grant that Pi Plan Mode does not read.
- Remove all `impactRanking` keys except `semantic`, which accepts only
  `enabled`, `threshold`, and `topKPerFile`. Retired scoring knobs and lexical
  options (including `signals` and `includeArchiveBodies`) are rejected.
- Replace `decision.mode: "always"` with `manual` for explicit Load, `advisory`
  for a non-forcing hint, or `model` for configured triage. Replace
  `decision.fallback: "always"` with `manual` or `advisory`. Validate the config
  before starting a host; neither field accepts `always`.
- Replace CLI package calls to `queryDocumentation` with `queryProject` (use
  `scope: "docs"` when appropriate). Remove calls to `exportLegacy`; let the
  supported runtime manage SQLite vectors rather than publishing v2 exports.
- In Pi, replace `/load` with `/dd:load [focus]` for a full report. For compact
  context, call `project_memory_load` in an initialized unloaded branch; there
  is no `/dd:load:compact`. Stop importing the deleted `load-project/utils.ts`
  barrel; internal extension files are not a stable package API.
- Do not edit old Pi session logs to simulate a migration. Legacy load state
  does not mark a branch loaded. Plan Mode does not infer state from
  `executing`/`planningEnabled` or use `cliContextStatus`/`cliSummary` aliases.
  `gates.pendingImpactItems` is not imported, no `impact-mcp-migrated` entry is
  written, and `legacy_executing_recovery` no longer replays old progress. Load
  again as needed, recheck affected paths, and review a saved plan before resuming.
- In Obsidian, turn on **Documents only** explicitly if you relied on
  `showFiles: false`. The old field is ignored, not inverted.

## Recover An Incompatible Store

| Path under `.dotdotgod/` | Accepted store and recovery |
| --- | --- |
| `index.sqlite` | Current v1 layout with `doc_*` file columns, not the pre-flex v1 layout. Back up and quarantine an incompatible derived index, then rebuild. |
| `graph.sqlite` | Current v16 structural cache, schema 1 in WAL mode. Back up and quarantine an incompatible graph, then rebuild. |
| `context/context.sqlite` | Complete v4, including the fresh `[4]` or historical `[1,2,3,4]` ledger. Preserve captured data and jobs; migrate pre-v4 before the upgrade as above. Healing is explicit, backup-first, and only for complete v4. |
| `context/impact.sqlite` | Complete v3 (`pending`, `plan_notices`, `load_state`) for both JavaScript and Hermes. Known legacy layouts upgrade on first access (see below). Quarantining it resets advisory and load state for new sessions; review affected paths again. |

On the first access to a project's advisory store, Node and Hermes recognize
the shipped pending-only layouts (with or without TTL) and the two-table layout
with plan notices. Under a SQLite writer lock, the first opener saves a standalone
backup including committed WAL data at
`.dotdotgod/context/.impact-before-v3-*/impact.sqlite`, then upgrades in one
transaction. Existing revisions, notice flags, and deadlines are retained; only
rows from the layout without timestamps get a new 24-hour lifetime. A backup or
schema conversion failure leaves the old schema in place. Keep the backup until
you verify the upgrade, then remove it if no longer needed. Current v3 stores
need no migration, including those without a version stamp.

Other incompatible stores are rejected without replacing or deleting them. Legacy `outlines.json`, v15 graph JSON manifests/shards, and
v1 vector snapshots/v2 vector exports are ignored and left untouched. They do
not need to be removed to build the current caches.

For manual recovery, stop all processes that can access the affected store.
Identify the exact database and any `-wal`, `-shm`, or `-journal` sidecars.
Back up the set together to a private location outside the active cache path;
verify the backup before moving the same set into quarantine. Do not remove
only the main database, use wildcard cleanup, or move unrelated stores or
backups. Keep the backup until the upgrade and any needed data recovery are
verified. Do not mix old sidecars with a new database.

After quarantining an incompatible **derived** store, run `dotdotgod index .`
from the project root to rebuild outlines and the structural graph. Then run
`dotdotgod validate . --include-local-memory --check-index`. If you use vector
search, run a normal configured `dotdotgod query` to populate the current vector
corpus; prepared-only Load will not build it. This may re-embed passages using
your configured provider. `dotdotgod index` does not recover context or advisory
data. If you explicitly chose to start those stores empty, the runtime creates
fresh stores on use. Restart hosts only after confirming the intended adapter
registration and project root.

## Traceability



<!-- dotdotgod:traceability-links:start version=1 source=json-dotdotgod -->
<!-- generated: do not edit manually -->

### Traceability Links

- Implemented by:
  - [packages/cli/src/memory/config.mjs](../../packages/cli/src/memory/config.mjs)
  - [packages/cli/src/decision/config.mjs](../../packages/cli/src/decision/config.mjs)
  - [packages/cli/src/core.mjs](../../packages/cli/src/core.mjs)
  - [packages/cli/src/adapters/index.mjs](../../packages/cli/src/adapters/index.mjs)
  - [packages/cli/src/storage/index-store.mjs](../../packages/cli/src/storage/index-store.mjs)
  - [packages/cli/src/graph/sqlite-store.mjs](../../packages/cli/src/graph/sqlite-store.mjs)
  - [packages/cli/src/context/store.mjs](../../packages/cli/src/context/store.mjs)
  - [packages/cli/src/context/impact-state.mjs](../../packages/cli/src/context/impact-state.mjs)
  - [packages/cli/assets/adapters/hermes/impact.py](../../packages/cli/assets/adapters/hermes/impact.py)
  - [packages/pi/extensions/load-project/index.ts](../../packages/pi/extensions/load-project/index.ts)
  - [packages/pi/extensions/project-memory/lifecycle.ts](../../packages/pi/extensions/project-memory/lifecycle.ts)
  - [packages/pi/extensions/plan-mode/index.ts](../../packages/pi/extensions/plan-mode/index.ts)
  - [packages/obsidian/src/validation.cjs](../../packages/obsidian/src/validation.cjs)
- Verified by:
  - [packages/cli/test/e2e.test.mjs](../../packages/cli/test/e2e.test.mjs)
  - [packages/cli/test/decision-config.test.mjs](../../packages/cli/test/decision-config.test.mjs)
  - [packages/cli/test/core.test.mjs](../../packages/cli/test/core.test.mjs)
  - [packages/cli/test/adapters/installer-lifecycle.test.mjs](../../packages/cli/test/adapters/installer-lifecycle.test.mjs)
  - [packages/cli/test/storage/index-store.test.mjs](../../packages/cli/test/storage/index-store.test.mjs)
  - [packages/cli/test/graph-sqlite-compat-concurrency.test.mjs](../../packages/cli/test/graph-sqlite-compat-concurrency.test.mjs)
  - [packages/cli/test/context/phase3.test.mjs](../../packages/cli/test/context/phase3.test.mjs)
  - [packages/cli/test/context/impact-state.test.mjs](../../packages/cli/test/context/impact-state.test.mjs)
  - [packages/cli/test/adapters/hermes/test_runtime.py](../../packages/cli/test/adapters/hermes/test_runtime.py)
  - [packages/pi/test/project-memory-extension.test.ts](../../packages/pi/test/project-memory-extension.test.ts)
  - [packages/pi/test/plan-mode-execution-verification.test.ts](../../packages/pi/test/plan-mode-execution-verification.test.ts)
  - [packages/obsidian/test/plugin.test.mjs](../../packages/obsidian/test/plugin.test.mjs)
- Related docs:
  - [docs/spec/ADAPTER_MIGRATION.md](ADAPTER_MIGRATION.md)
  - [docs/spec/CONTEXT_RETENTION.md](CONTEXT_RETENTION.md)
  - [docs/spec/DECISION_CONFIG.md](DECISION_CONFIG.md)
- Design decisions:
  - [docs/arch/INCREMENTAL_INDEX_ENGINE.md](../arch/INCREMENTAL_INDEX_ENGINE.md)
  - [docs/arch/validation/CACHE_AND_INDEX.md](../arch/validation/CACHE_AND_INDEX.md)

<!-- dotdotgod:traceability-links:end -->

```json dotdotgod
{"kind":"spec","implementedBy":["packages/cli/src/memory/config.mjs","packages/cli/src/decision/config.mjs","packages/cli/src/core.mjs","packages/cli/src/adapters/index.mjs","packages/cli/src/storage/index-store.mjs","packages/cli/src/graph/sqlite-store.mjs","packages/cli/src/context/store.mjs","packages/cli/src/context/impact-state.mjs","packages/cli/assets/adapters/hermes/impact.py","packages/pi/extensions/load-project/index.ts","packages/pi/extensions/project-memory/lifecycle.ts","packages/pi/extensions/plan-mode/index.ts","packages/obsidian/src/validation.cjs"],"verifiedBy":["packages/cli/test/e2e.test.mjs","packages/cli/test/decision-config.test.mjs","packages/cli/test/core.test.mjs","packages/cli/test/adapters/installer-lifecycle.test.mjs","packages/cli/test/storage/index-store.test.mjs","packages/cli/test/graph-sqlite-compat-concurrency.test.mjs","packages/cli/test/context/phase3.test.mjs","packages/cli/test/context/impact-state.test.mjs","packages/cli/test/adapters/hermes/test_runtime.py","packages/pi/test/project-memory-extension.test.ts","packages/pi/test/plan-mode-execution-verification.test.ts","packages/obsidian/test/plugin.test.mjs"],"relatedDocs":["docs/spec/ADAPTER_MIGRATION.md","docs/spec/CONTEXT_RETENTION.md","docs/spec/DECISION_CONFIG.md"],"designDecisions":["docs/arch/INCREMENTAL_INDEX_ENGINE.md","docs/arch/validation/CACHE_AND_INDEX.md"]}
```
