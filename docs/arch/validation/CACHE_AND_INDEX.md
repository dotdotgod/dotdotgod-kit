# Cache And Index Architecture

The CLI uses `.dotdotgod/` at the project root as the default local cache directory.

- `.dotdotgod/` is ignored by git.
- The cache manifest is `.dotdotgod/manifest.json`.
- The manifest points to six JSON shards under `.dotdotgod/graph/generations/<generation>/{nodes,edges}/`. Legacy shard locations remain readable where compatible.
- Cache manifests include a schema version; incompatible schemas are reported as `schema-mismatch` and rebuilt by `index` or lazy-refreshing read commands.
- The index records whether archive bodies were included; default indexes exclude archive bodies.
- `dotdotgod index <root>` incrementally rebuilds changed file graph shards when a compatible manifest already exists.
- Graph-facing commands such as `resolve`, `expand`, and `graph ...` lazily refresh missing or stale graph caches before returning output; `query` uses the separate [SQLite retrieval index](../INCREMENTAL_INDEX_ENGINE.md).
- Lazy refresh output includes cache refresh metadata, changed-file counts, elapsed timing, rebuild mode, and cache size details.

## Verification Versus Fast Lookup

`status` and `validate --check-index` independently hash eligible source bytes, even when stat values match. They check the manifest and committed outline identity without rebuilding or writing caches, locks, or SQLite sidecars. Status reports `missing`, `fresh` or `stale`.

`readFreshIndex(root, { forceHashPaths, cachedIndex })` can reuse a hash only with sub-millisecond timestamps and matching size, nanosecond mtime/ctime and inode. Otherwise it hashes bytes with no-follow reads and checks for mid-read changes. Forced hashes apply only to discovered, eligible paths (e.g. indexed impact seeds). Eligible in-root symlink targets are always byte-hashed; escaping or excluded targets are not read. Permission uncertainty aborts publication; confirmed absence can remove a path.

A resolved memory policy hash change forces full extraction even when bytes match. Outline freshness uses committed outline policy and file identities (or compatible legacy outlines if SQLite is absent), not DB mtime. Lease renewals and queue changes alone do not invalidate the graph. Fresh lookup verifies once and parses six shards on a cold load, or none with a matching in-memory generation and policy.

## Publication And Ownership

Explicit indexing, lazy refresh and the [MCP worker](../INCREMENTAL_INDEX_ENGINE.md#continuous-mcp-indexing) use one writer lock (`.dotdotgod/graph.lock`, exclusive creation with stale-PID recovery). Foreground can wait up to five seconds; the worker defers without waiting. Under the lock a writer uses the authoritative manifest, stages all six shards in a new generation, rechecks inputs and any worker lease, then atomically renames the new manifest into place. An interrupted build before rename leaves the prior manifest active.

Only the lock holder prunes owned generations: keep the active one and recent generations younger than 60 seconds, up to four total. Readers do not take the lock; if a shard disappeared during pruning they can retry from the manifest twice. Malformed, incomplete, symlinked or unexpected shard paths are never accepted as an empty/partial graph; cache reads and pruning enforce containment. Lazy refresh can rebuild rejected caches. Edit hooks enqueue existing SQLite indexes without creating them.

## MCP Impact Reuse

Per-process state is isolated by canonical root and cleared on root switch and shutdown. Tier M1 (up to two roots) reuses the parsed index, up to 512 anchor entries per root, and a prepared docs slab only when the corpus is ready and cacheable. Corpus identity includes the SQLite instance, profile and committed live corpus. `prepareImpactReferences` receives the anchor cache and supplies external dependencies, availability and graph mutations. Reuse prepared base PPR across calls only for the same generation and memory policy with zero mutations. Otherwise prepare it once from the reference-filtered index and share it across aggregate and per-seed runs.

Tier M2 keeps up to 32 compact results per root (LRU), not the structural graph, profiles/vectors, rendered header, index metadata or advisory state. A hit requires all of:

- Same canonical root, output mode, verbose semantic setting and ordered canonical seeds, with current generation and memory policy.
- Current seed content hashes. An unindexed seed must be a safe in-root, non-secret regular file, with no symlink segments, at most 64 KiB; otherwise bypass.
- Current cacheable `vectorToken` from `prepareVectorImpactCorpus`, validated before inference. A replaced SQLite instance invalidates reuse; legacy snapshots and transient failures bypass report caching. On a miss, pass that request’s `preparedCorpus` to `buildVectorImpactOverlay` without reopening it. An uncacheable overlay cannot populate M2.
- Live matches on unindexed existence-target stats and readable high-resolution, non-symlink stats on unindexed anchor targets. Coarse stats, symlink or denied access on an anchor target bypass reuse. More than 512 external targets or any unavailable reference also bypasses M2. A TTL alone is never evidence of freshness.

Compact output is formatted with each request's current status and refresh metadata. A bound call still snapshots pending revisions and applies compare-and-swap clearance only for a successful review of unchanged revisions, even on a hit. Abort checks apply on hits and misses. Unbound calls never open the advisory store.

## Diagnostics And Consumers


`status --json` and MCP `doctor` expose an `incrementalIndex` snapshot: presence, schema version, queued paths, docs and code chunks, stored vectors, active and tombstoned HNSW nodes, and an optional worker lease (PID, expiry and liveness, never its token). Counts span all stored profiles. These diagnostics do not create index databases or sidecars or repair missing state.

Claude Code and Codex hook examples should prefer `dotdotgod status` for read-only stop-time cache reporting and `dotdotgod validate . --include-local-memory --check-index` for explicit docs validation plus markdown index-fingerprint checks. Hook examples that call `query`, `graph`, `index`, or `verify:cache` must describe the cache-refresh side effect or keep those commands opt-in.

`pnpm run verify:cache` validates docs, runs `dotdotgod index`, and checks `dotdotgod status`; the Husky pre-push hook validates docs through workspace verification, then runs index/status directly to avoid duplicate validation. Both workflows may update ignored cache files locally.

Discovery is gitignore-aware through `git ls-files --cached --others --exclude-standard`, with a conservative directory-walk fallback. Supported files include common docs, package metadata, config, web, and infrastructure formats.

Current extraction covers Markdown headings/links, `json dotdotgod` traceability blocks, README routing links, package metadata/resources, and memory-area membership. Reference expansion reuses indexed graph nodes and edges to resolve prompt-time refs without a new full-repository grep pass. Other supported text files become metadata-only file nodes until routing rules need them.

Graph storage uses compact shards. Community summaries use `leiden-ts` over a weighted durable-node projection, with deterministic domain grouping as fallback. Impact reports use configurable ranking with curated traceability, docs-area routing, package/resource hints, memory policy, score breakdowns, and changed-file PPR. Load builds its documentation map directly from the filesystem rather than exposing graph statistics.
