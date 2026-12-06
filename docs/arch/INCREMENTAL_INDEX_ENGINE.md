# Incremental Index Engine

## SQLite Is Authoritative

The derived project-local `.dotdotgod/index.sqlite` uses Node's `DatabaseSync`,
WAL journal mode and schema version 1. No new runtime dependency is required.
The [structural graph](validation/CACHE_AND_INDEX.md) uses a separate WAL database, `.dotdotgod/graph.sqlite`. Structural-only publication updates changed owners there, not the retrieval queue or advisory impact store.

- `files` records path, source hash, stat tuple, extraction status, and imports.
  `symbols`, `chunks` and `chunks_fts` are replaced with their file in one
  transaction. `dir_hashes` contains directory Merkle digests.
- `vectors` stores the secret-free profile fingerprint, passage fingerprint,
  dimensions and packed Float32 BLOB. Pending and published corpus membership
  are separate. Each successful remote batch is one SQLite commit; a completed
  refresh publishes only its selected corpus membership. Isolated local aborts
  discard staged vectors. Neither path rewrites a monolithic vector snapshot.
- `hnsw_nodes` maps stable vector IDs to graph nodes and tombstones. `meta`
  records corpus counts, extraction policy and graph generations.
  `dirty_queue` holds unique paths pending background reconciliation.

SQLite alone is authoritative. Readers and writers ignore legacy JSON outlines,
v1 vector snapshots and the v2 manifest/chunks/BLOB trio without changing them.
Version 1 alone does not identify a compatible index: the pre-flex `files` layout
lacks `doc_*` columns and is rejected before journal or schema changes. See the
[upgrade checklist](../spec/BREAKING_UPGRADE.md#recover-an-incompatible-store).

Foreground writers set a 5-second SQLite busy timeout; background and hook
writers try without waiting. Readers use an existing
WAL snapshot with zero busy timeout, or immutable mode for a checkpointed DB.
An incomplete set of WAL sidecars is unavailable to read-only callers. Readers
neither take the vector build lock nor create or repair graph artifacts.
Symlinked database/cache paths are refused.

## Change Detection And Lexical Retrieval

With a usable Git baseline, changed working-tree paths come from NUL-delimited
`git diff --name-status` and `git status` (including untracked paths). Previous
working-tree changes are revisited to detect reverts. Missing baselines, parser
or ignore-policy changes, and non-Git projects use eligible-file discovery.
The size/mtime/inode tuple avoids reopening unchanged files; explicit validation
independently hashes source bytes. File edits rehash only ancestor directories;
each such hash reads that directory's sorted immediate children, so the cost
also depends on their fan-out. File discovery, Gitignore and configured scope
rules stay separate from vector membership.

FTS5 uses `unicode61 remove_diacritics 2`, split identifiers and CJK/Hangul
bigrams. BM25 ranks lexical candidates; name and qualified-name B-tree lookups
supply exact-name priority. Scope and current-path checks apply before candidates
are returned. Relationship evidence loads symbol/import data for at most 30
result files; relative import targets use point lookups in indexed file paths.

## Adaptive Vector Retrieval

Below 2,000 committed vectors the reader uses exact cosine search. At larger
sizes it can use the profile's pure-JS HNSW graph (`M=16`, `M0=32`,
`efConstruction=100`). Base search uses `efSearch=max(64, 4*k)`; integrated
retrieval widens the beam to allow scope and tombstone filtering. Tombstoned
nodes can still connect the search, but are not returned. A missing graph,
generation mismatch or unusually selective scope can require an exact scan.

A 64-byte `DDGHNSW1` header precedes binary Float32 and integer slabs containing
vectors, node IDs, layer adjacency and tombstones. A framed `.wal` records
incremental inserts/deletes beyond the `.bin` checkpoint. SQLite publishes the
committed graph generation; readers use only that prefix, ignoring appended
uncommitted frames. If compaction replaced the checkpoint during an older read,
that reader falls back to its SQLite snapshot. On a writable refresh, derived
files can be rebuilt from SQLite. Compaction triggers above 20% tombstones with
at least 500 deletions. Writers also checkpoint without compaction at 32 generations,
64 accumulated inserts or a WAL already at 512 KiB. This replaces the base and
removes the WAL, but retains tombstones in both the graph and SQLite.

A warm reader verifies the base generation and validates the committed WAL tail
before applying it in place. If the base changed or the tail is invalid, it
reopens the checkpoint. When a full replay would read a WAL over 512 KiB and
the corpus has fewer than 10,000 vectors, the reader uses exact SQLite search
instead. The idle worker checkpoints a stale WAL off the request loop after
rechecking its lease and the committed generation under the SQLite write lock.

Focused MCP loads check index readiness before requesting a query embedding.
Embedding overlaps the documentation walk, graph preparation and lexical search.
The server caches up to 64 query vectors by profile and query for five minutes;
root changes and shutdown clear the cache. Local inference leases one helper per
runtime and model exclusively. Helpers expire after three idle minutes; aborting
an active lease kills that helper, and shutdown closes the pool.

## Continuous MCP Indexing

The stdio MCP server starts background maintenance after client-root negotiation
succeeds (or immediately after initialization with an explicit root or a client
without roots support). Failed negotiation leaves foreground tools available
without starting maintenance. The root must be initialized, have valid config
and a real documentation directory, and allow `indexing.watch`. Discovery,
SQLite writer opens and HNSW writes run in a Node worker thread, not on the
MCP request loop. Root switches and shutdown revoke outstanding work before
draining it.

One session per root claims `meta.worker_lease` in a SQLite write transaction.
It renews every 4 seconds with a 10-second expiry; a dead PID can be replaced
before expiry. Standbys poll read-only and never watch or index while another
leader is active. The leader releases the lease on orderly close and checks its
token before publishing work that crossed an asynchronous boundary.

Startup catch-up uses Git or a stat-cache walk. Recursive OS watches on
macOS/Windows and capped directory watches on Linux add eligible changes.
Watch exhaustion falls back to edit-hook notifications in `dirty_queue`.
Tier 1 debounces for 200 ms, drains up to 20 files per tick and yields between
files. Changed files update outlines, FTS, directory digests and obsolete vector
membership. Prepared queries can read committed work without the build lock.

Tier 1 also owns background structural refresh. Startup catch-up and watch
observations mark structural work independently of the SQLite queue on
structural-path, policy, or directory changes. A structural-only edit (for
example, an eligible local plan doc) schedules refresh at quiescence even with
an empty queue and adds no SQLite files or vectors. Publication runs outside
SQLite write transactions under the common graph lock. Lock contention defers
rather than drops structural work; lease loss, root switch and shutdown revoke
publication. Foreground lookup still verifies freshness when the worker is off,
behind or misses an event.

Tier 2 debounces for 1,500 ms and only runs with a configured embedding profile
and `indexing.backgroundEmbeddings` enabled. It publishes up to 16 vectors per
batch, docs before code, with cooperative yields and the same SQLite/HNSW
writer as foreground queries. Paths, file stats, profile and policy are
rechecked before sending content and before committing a response; local memory,
hidden or secret-like paths, and current exclusions are not sent. Transient
rate-limit, network and timeout failures back off; fatal authentication or
runtime errors stop background embeddings without installing dependencies.
Tier 1 continues when Tier 2 is disabled or stops.

## Impact Reads Prepared Vectors

Impact uses committed docs vectors for the resolved embedding profile, not code
vectors or pending membership. It checks current eligibility and source SHA-256
against the verified structural file set, or safely hashes eligible unindexed
docs. Stale docs do not enter the overlay while the worker catches up. Corpus
metadata and vectors come from the same read-only snapshot, closed before any
query inference. Impact never builds or repairs the retrieval store and does not
broaden Tier 2. Without a usable committed SQLite corpus, impact remains structural.
