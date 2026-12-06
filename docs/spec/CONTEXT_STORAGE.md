# Context Storage And Recovery

## Storage And Search

The store is `.dotdotgod/context/context.sqlite`. Content, jobs, and impact use fixed [24-hour retention](CONTEXT_RETENTION.md); custom `ttlMs` is unsupported.

Scopes are `transient`, `session`, and `project`; large automatic output defaults to `session`. Search returns bounded excerpts with source/scope/session/limit filters; see [CONTEXT_SEARCH_RECOVERY.md](CONTEXT_SEARCH_RECOVERY.md).

New sources get operation-owned type, trust, origin, SHA-256 hash, indexed time, extractor, and chunker version (non-overridable); legacy records read as `unknown`. Markdown chunks preserve heading/fence metadata; JSON emits deterministic key-path chunks with hard UTF-8 byte bounds; generic text uses overlapping chunks.

Search applies SQL scope/session/source predicates before bounded Porter and label/path lists, then reciprocal-rank fusion plus deterministic title/path/proximity signals. Provenance, `instructionAuthority: "none"`, and bounded ranking evidence are additive; retrieved text is untrusted data (defense in depth, not a prompt-injection guarantee).

`index` accepts one file or explicit directory (including external paths; root sets defaults/storage, not access rights) with bounded depth, entries, files, and bytes. Symlinks skip by default; enabled file symlinks may be external; directory aliases resolve only when explicitly requested. Responses report paths, skips, failures, truncation, and cancellation, never file content.

Fetched HTML normalizes without browser/JS/subresources/link-following, stripping active/hidden content and staying `external-untrusted` (not a full renderer or injection defense).

Writable connections use WAL and bounded `busy_timeout`. Replacement, expiry, and purge update source and FTS rows transactionally; existing stores must have a complete v4 schema; older, incomplete, or unsupported stores are rejected before journal or schema writes, and `doctor` stays read-only. `purge` requires explicit confirmation and exactly one selector (`scope`, `session`, or `source`).

## Traceability



<!-- dotdotgod:traceability-links:start version=1 source=json-dotdotgod -->
<!-- generated: do not edit manually -->

### Traceability Links

- Implemented by:
  - [packages/cli/src/context/store.mjs](../../packages/cli/src/context/store.mjs)
  - [packages/cli/src/context/chunks.mjs](../../packages/cli/src/context/chunks.mjs)
  - [packages/cli/src/context/content.mjs](../../packages/cli/src/context/content.mjs)
  - [packages/cli/src/context/provenance.mjs](../../packages/cli/src/context/provenance.mjs)
  - [packages/cli/src/context/rank.mjs](../../packages/cli/src/context/rank.mjs)
  - [packages/cli/src/context/safe-fetch.mjs](../../packages/cli/src/context/safe-fetch.mjs)
  - [packages/cli/src/context/directory-ingestion.mjs](../../packages/cli/src/context/directory-ingestion.mjs)
  - [packages/cli/src/context/html-normalize.mjs](../../packages/cli/src/context/html-normalize.mjs)
- Verified by:
  - [packages/cli/test/context/store-operations.test.mjs](../../packages/cli/test/context/store-operations.test.mjs)
  - [packages/cli/test/context/directory-ingestion.test.mjs](../../packages/cli/test/context/directory-ingestion.test.mjs)
  - [packages/cli/test/context/html-normalize.test.mjs](../../packages/cli/test/context/html-normalize.test.mjs)
  - [packages/cli/test/context/phase3.test.mjs](../../packages/cli/test/context/phase3.test.mjs)
  - [packages/cli/test/context/context.test.mjs](../../packages/cli/test/context/context.test.mjs)
- Related docs:
  - [docs/spec/CONTEXT_EXECUTION.md](CONTEXT_EXECUTION.md)
  - [docs/spec/CONTEXT_RETENTION.md](CONTEXT_RETENTION.md)
- Design decisions:
  - [docs/arch/CONTEXT_EXECUTION_ARCHITECTURE.md](../arch/CONTEXT_EXECUTION_ARCHITECTURE.md)

<!-- dotdotgod:traceability-links:end -->

```json dotdotgod
{"kind":"spec","implementedBy":["packages/cli/src/context/store.mjs","packages/cli/src/context/chunks.mjs","packages/cli/src/context/content.mjs","packages/cli/src/context/provenance.mjs","packages/cli/src/context/rank.mjs","packages/cli/src/context/safe-fetch.mjs","packages/cli/src/context/directory-ingestion.mjs","packages/cli/src/context/html-normalize.mjs"],"verifiedBy":["packages/cli/test/context/store-operations.test.mjs","packages/cli/test/context/directory-ingestion.test.mjs","packages/cli/test/context/html-normalize.test.mjs","packages/cli/test/context/phase3.test.mjs","packages/cli/test/context/context.test.mjs"],"relatedDocs":["docs/spec/CONTEXT_EXECUTION.md","docs/spec/CONTEXT_RETENTION.md"],"designDecisions":["docs/arch/CONTEXT_EXECUTION_ARCHITECTURE.md"]}
```
