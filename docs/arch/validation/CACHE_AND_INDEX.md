# Cache And Index Architecture

The CLI uses `.dotdotgod/` at the project root as the default local cache directory.

- `.dotdotgod/` is ignored by git.
- In v16, structural data lives in a dedicated WAL database at `.dotdotgod/graph.sqlite` (schema 1). It is independent of retrieval and advisory state. JSON output reports `storageEngine: "sqlite-wal"`, `cachePath: ".dotdotgod/graph.sqlite"`, `shards: null`, `indexSizeBytes` (main + WAL) and `walBytes` separately. There is no live JSON mirror.
- If the database is absent, compatible v15 manifests/shards remain available to read-only expansion. Diagnostics report `schema-mismatch`; the next writable refresh builds v16 without deleting the legacy files.
- Graph-facing commands such as `resolve`, `expand`, and `graph ...` lazily refresh missing or stale graph caches before returning output; `query` uses the separate [SQLite retrieval index](../INCREMENTAL_INDEX_ENGINE.md).
- Lazy refresh output includes cache refresh metadata, changed-file counts, elapsed timing, rebuild mode, and cache size details.

## Verification Versus Fast Lookup

`status` and `validate --check-index` independently hash eligible source bytes, even when stat values match. They check structural file records and committed outline identity without rebuilding or writing caches, locks, or SQLite sidecars. Status reports `missing`, `fresh` or `stale`.

On a supported Git worktree, `readFreshIndex` uses a checkpoint from a committed structural generation. HEAD, Git index identity and effective policy must still match. It checks current and previously dirty paths (including reverts), configured local areas, eligible forced seeds and symlink candidates, including formerly dangling aliases. An ignored seed does not become an index member merely by being requested. Ordinary unchanged files are not individually probed: an unrelated permission-only change may first surface during explicit verification.

If proof is unavailable (for example, unborn HEAD, sparse entries or content transforms), lazy lookup discovers the full eligible set. It can reuse an ordinary readable file’s hash only with matching size, high-resolution mtime/ctime and inode. Forced eligible seeds, symlinks and uncertain tuples still require byte reads. Publication rechecks inputs; a known access error is not evidence of deletion.

A resolved memory policy hash change forces full extraction even when bytes match. Outline freshness uses committed outline policy and file identities (or compatible legacy outlines if SQLite is absent), not DB mtime. Lease renewals and queue changes alone do not invalidate the graph. Fresh lookup verifies once and materializes graph rows on a cold load; the same database instance and generation can reuse its in-memory graph.

## Publication And Ownership

Explicit indexing, lazy refresh and the [MCP worker](../INCREMENTAL_INDEX_ENGINE.md#continuous-mcp-indexing) share one publisher. Initial publication uses `graph.init.lock` and an atomic rename. Later updates use `BEGIN IMMEDIATE` on the existing database. The worker defers on contention; writers recheck inputs and lease before commit. Readers see one committed snapshot.

A file edit replaces only changed owner contributions. An outline must match source bytes and policy; losing or regaining a parsed target also updates affected importers. A corrupt, unrecognized, or unsafe database is not repaired or masked by old JSON. Stop all readers and writers, inspect and preserve the exact `graph.sqlite`, `graph.sqlite-wal` and `graph.sqlite-shm` files if present before quarantining them and rebuilding. Leave sibling backups, retrieval and advisory stores alone; do not use wildcard cleanup.

## MCP Impact Reuse

A separate per-root RAM cache reuses changed-file query vectors, not document matches. Its opaque key binds the canonical root, provider identity, dimensions and exact composed input; no raw profile is retained. Up to 128 entries or 2 MiB per root are retained. Vectors over 64 KiB still score but are not admitted. An unreferenced timer expires entries after 15 idle minutes. Root eviction, shutdown and clear revoke pending insertions. One-shot CLI, custom embedders/builders and unsafe path spellings bypass reuse. No disk persistence, extra provider access or public setting.

Per-process state is isolated by canonical root and cleared on root switch and shutdown. Tier M1 (up to two roots) reuses the parsed index, up to 512 anchor entries per root, and a prepared docs slab only when the corpus is ready and cacheable. Corpus identity includes the SQLite instance, profile and committed live corpus. `prepareImpactReferences` receives the anchor cache and supplies external dependencies, availability and graph mutations. Reuse prepared base PPR across calls only for the same generation and memory policy with zero mutations. Otherwise prepare it once from the reference-filtered index and share it across aggregate and per-seed runs.

Tier M2 keeps up to 32 compact results per root (LRU), not the structural graph, profiles/vectors, rendered header, index metadata or advisory state. A hit requires all of:

- Same canonical root, output mode, verbose semantic setting and ordered canonical seeds, with current generation and memory policy.
- Current seed content hashes. An unindexed seed must be a safe in-root, non-secret regular file, with no symlink segments, at most 64 KiB; otherwise bypass.
- Current cacheable `vectorToken` from `prepareVectorImpactCorpus`, validated before inference. A replaced SQLite instance invalidates reuse; legacy snapshots and transient failures bypass report caching. On a miss, pass that request’s `preparedCorpus` to `buildVectorImpactOverlay` without reopening it. An uncacheable overlay cannot populate M2.
- Live matches on unindexed existence-target stats and live readability plus high-resolution, non-symlink stats on inspected Markdown anchor targets, including indexed targets. Coarse stats, symlink or denied access on an anchor target bypass reuse. More than 512 combined existence/anchor dependencies or any unavailable reference also bypasses M2. A TTL alone is never evidence of freshness.

Compact output is formatted with each request's current status and refresh metadata. A bound call still snapshots pending revisions and applies compare-and-swap clearance only for a successful review of unchanged revisions, even on a hit. Abort checks apply on hits and misses. Unbound calls never open the advisory store.

## Diagnostics And Consumers


`status --json` and MCP `doctor` expose an `incrementalIndex` snapshot: presence, schema version, queued paths, docs and code chunks, stored vectors, active and tombstoned HNSW nodes, and an optional worker lease (PID, expiry and liveness, never its token). Counts span all stored profiles. These diagnostics do not create index databases or sidecars or repair missing state.

Claude Code and Codex hook examples should prefer `dotdotgod status` for read-only stop-time cache reporting and `dotdotgod validate . --include-local-memory --check-index` for explicit docs validation plus markdown index-fingerprint checks. Hook examples that call `query`, `graph`, `index`, or `verify:cache` must describe the cache-refresh side effect or keep those commands opt-in.

`pnpm run verify:cache` validates docs, runs `dotdotgod index`, and checks `dotdotgod status`; the Husky pre-push hook validates docs through workspace verification, then runs index/status directly to avoid duplicate validation. Both workflows may update ignored cache files locally.

Discovery is gitignore-aware through `git ls-files --cached --others --exclude-standard`, with a conservative directory-walk fallback. Supported files include common docs, package metadata, config, web, and infrastructure formats.

Current extraction covers Markdown headings/links, `json dotdotgod` traceability blocks, README routing links, package metadata/resources, and memory-area membership. Reference expansion reuses indexed graph nodes and edges to resolve prompt-time refs without a new full-repository grep pass. Other supported text files become metadata-only file nodes until routing rules need them.

Community summaries use `leiden-ts` over a weighted durable-node projection, with deterministic domain grouping as fallback. Impact reports use configurable ranking with curated traceability, docs-area routing, package/resource hints, memory policy, score breakdowns, and changed-file PPR. Load builds its documentation map directly from the filesystem rather than exposing graph statistics.
