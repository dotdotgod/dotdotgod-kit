# Context Execution And Retrieval

## Purpose

Dotdotgod keeps large command, file, and fetched text outside model context until bounded retrieval selects output.

## Tool Contract

Pi, OpenCode, Claude Code, Codex, and Antigravity use nineteen shared MCP tools (stdio by default):

- `execute`, `execute_file`;
- `index`, `search`, `fetch_and_index`;
- `stats`, `doctor`, `purge`;
- `session_resume`, durable `ingestion_job_start`, `ingestion_job_status`, `ingestion_job_cancel`;
- confirmation-gated `context_heal`;
- `project_load`, `project_impact`, `impact_status`, `project_initialize`;
- `embedding_status`, confirmation-gated `embedding_install`.

Unprefixed names are host-qualified by server. Pi uses host-managed MCP without aliases (pending-only `project_memory_load` calls `project_load`). OpenCode integrates the shared MCP server with Code Mode ([OPENCODE_ADAPTER.md](OPENCODE_ADAPTER.md)); Antigravity launches `dotdotgod_context` from `mcp_config.json` ([ANTIGRAVITY_ADAPTER.md](ANTIGRAVITY_ADAPTER.md)); Hermes uses per-session native-to-MCP routing ([HERMES_ADAPTER.md](HERMES_ADAPTER.md)). When `DOTDOTGOD_PROJECT_ROOT` is unset and the client advertises `capabilities.roots`, the server resolves workspace root via MCP `roots/list` (and `notifications/roots/list_changed`), falling back to `process.cwd()`. Reload after upgrading; old names are unsupported.

## Output Handling

Child streams capture to private pipes/files, reserving MCP stdout for JSON-RPC. Combined capture caps at 10 MiB per command (exceeding terminates with `captureLimitExceeded`); direct excerpts cap at 1 MiB per stream.

Output modes: `auto` (bounded direct when small, indexed when larger), `direct` (bounded output + truncation flag), `indexed` (index + metadata only), `discard` (status/metrics only).

Complete large output MUST NOT enter a tool response before indexing or filtering. Batch results preserve order. Execution inherits a compatibility environment after removing runtime-injection variables; callers may override strings or delete inherited names, not restore reserved names. Results report policy and filtered names, never values (defense in depth, not credential isolation). See [TOOL_RESPONSES.md](TOOL_RESPONSES.md) and [PI_CONTEXT_TOOL_SELECTION.md](PI_CONTEXT_TOOL_SELECTION.md).


See [context storage](CONTEXT_STORAGE.md) for persistence, ingestion, and search.

## Execution Safety

- Command execution and shell mode are write-capable and subject to host approval; commands take either explicit executable/args or a shell command string.
- Concurrency caps at 8, batch size at 100, and bounded timeouts terminate process groups where supported.
- Indexing bounds resources, not filesystem access; filters do not imply `.gitignore`.
- URL fetching requires credential-free HTTP(S), denies private/reserved DNS answers, selected peers, and redirects, enforces redirect/timeout/wire/decoded byte limits, and fails closed on unsupported MIME/encodings (application validation, not network isolation).
- `doctor` runs local read-only runtime, SQLite/FTS5, schema, and fetch-policy checks without npm access, repair, migration, or execution.
- `project_initialize` defaults to dry-run; writes require `dryRun: false` and `confirmWrite: true`.


See [context adapter runtime](CONTEXT_ADAPTER_RUNTIME.md) for host routing, advisory hooks, and shared workflow tools.

## Phase 3 Runtime Operations

- Search adds a bounded trigram candidate lane; SQL predicates apply before fusion and Porter FTS remains primary.
- A complete v4 store accepts either the fresh `[4]` or historical `[1,2,3,4]` schema ledger. Older schemas must be backed up and migrated with a compatible older runtime before upgrading.
- `context_heal` requires explicit confirmation and backs up before rebuilding a complete v4 store. It cannot upgrade older schemas or reconstruct missing source bytes.
- `session_resume` adopts one opaque validated session ID without listing historical sessions.
- Durable background ingestion jobs (`queued`, `running`, `completed`, `failed`, `cancelled`) run on one process-local worker; interrupted `running` jobs requeue on restart, and owners must await runner shutdown before closing or healing.
- `allowlist-v1` is an opt-in empty-environment mode requiring explicit allowed names for inherited values and overrides, reporting names without values.
- Strict fetch is default; `browser: true` requires an explicitly injected renderer (no bundled browser), stays bounded/abortable/`external-untrusted`, and is not a sandbox.

## Local-Only Boundary

No remote dotdotgod service is required. Runtime state and caches are local; `fetch_and_index` accesses the requested URL.

### Pi shared MCP

On macOS, Linux and Windows, `pi` automatically shares a runtime per user and CLI version. Set `DOTDOTGOD_SHARED_MCP=0` only to force dedicated stdio. No management commands are required. Human `dotdotgod status .` reports user-wide connections, projects and RSS when running. JSON and index exit status are unchanged. The runtime exits after 60 seconds without clients or draining work.

Windows uses PowerShell to verify a private user directory and mutually authenticated loopback TLS for control requests. If the runtime cannot establish a secure control channel, use dedicated stdio.

Share only between trusted sessions of one user. Each attachment supplies its command environment and request-scoped embedding credentials. Incompatible background embedding credentials require dedicated stdio. Pi checks attachment health and replaces stale endpoints. A call interrupted after dispatch may already have taken effect. Check the result before retrying.

## Traceability



<!-- dotdotgod:traceability-links:start version=1 source=json-dotdotgod -->
<!-- generated: do not edit manually -->

### Traceability Links

- Implemented by:
  - [packages/cli/src/context/daemon.mjs](../../packages/cli/src/context/daemon.mjs)
  - [packages/cli/src/context/daemon-client.mjs](../../packages/cli/src/context/daemon-client.mjs)
  - [packages/cli/src/context/daemon-windows.mjs](../../packages/cli/src/context/daemon-windows.mjs)
  - [packages/pi/extensions/context-tools/index.ts](../../packages/pi/extensions/context-tools/index.ts)
  - [packages/cli/src/context/server.mjs](../../packages/cli/src/context/server.mjs)
  - [packages/cli/src/context/execute.mjs](../../packages/cli/src/context/execute.mjs)
  - [packages/cli/src/context/environment-policy.mjs](../../packages/cli/src/context/environment-policy.mjs)
  - [packages/cli/src/context/doctor.mjs](../../packages/cli/src/context/doctor.mjs)
  - [packages/cli/src/context/project.mjs](../../packages/cli/src/context/project.mjs)
  - [packages/cli/src/context/jobs.mjs](../../packages/cli/src/context/jobs.mjs)
- Verified by:
  - [packages/cli/test/context/daemon.test.mjs](../../packages/cli/test/context/daemon.test.mjs)
  - [packages/cli/test/context/daemon-windows.test.mjs](../../packages/cli/test/context/daemon-windows.test.mjs)
  - [packages/pi/test/context-codemode.test.ts](../../packages/pi/test/context-codemode.test.ts)
  - [packages/cli/test/context/context.test.mjs](../../packages/cli/test/context/context.test.mjs)
  - [packages/cli/test/context/environment-policy.test.mjs](../../packages/cli/test/context/environment-policy.test.mjs)
  - [packages/cli/test/context/mcp.test.mjs](../../packages/cli/test/context/mcp.test.mjs)
  - [docs/test/CONTEXT_EXECUTION.md](../test/CONTEXT_EXECUTION.md)
  - [docs/test/manual-smoke/CROSS_AGENT_ADAPTERS.md](../test/manual-smoke/CROSS_AGENT_ADAPTERS.md)
  - [packages/cli/test/context/phase3.test.mjs](../../packages/cli/test/context/phase3.test.mjs)
- Related docs:
  - [docs/spec/CONTEXT_ADAPTER_RUNTIME.md](CONTEXT_ADAPTER_RUNTIME.md)
  - [docs/spec/CONTEXT_RETENTION.md](CONTEXT_RETENTION.md)
  - [docs/spec/CONTEXT_STORAGE.md](CONTEXT_STORAGE.md)
- Design decisions:
  - [docs/arch/CONTEXT_EXECUTION_ARCHITECTURE.md](../arch/CONTEXT_EXECUTION_ARCHITECTURE.md)
- Contracts:
  - `CONTEXT-EXECUTION-TOOLS-001` — Local context tools keep large raw bytes outside model context (sections: 2, implementedBy: 3, verifiedBy: 2, relatedDocs: 1)

<!-- dotdotgod:traceability-links:end -->

```json dotdotgod
{"kind":"spec","implementedBy":["packages/cli/src/context/daemon.mjs","packages/cli/src/context/daemon-client.mjs","packages/cli/src/context/daemon-windows.mjs","packages/pi/extensions/context-tools/index.ts","packages/cli/src/context/server.mjs","packages/cli/src/context/execute.mjs","packages/cli/src/context/environment-policy.mjs","packages/cli/src/context/doctor.mjs","packages/cli/src/context/project.mjs","packages/cli/src/context/jobs.mjs"],"verifiedBy":["packages/cli/test/context/daemon.test.mjs","packages/cli/test/context/daemon-windows.test.mjs","packages/pi/test/context-codemode.test.ts","packages/cli/test/context/context.test.mjs","packages/cli/test/context/environment-policy.test.mjs","packages/cli/test/context/mcp.test.mjs","docs/test/CONTEXT_EXECUTION.md","docs/test/manual-smoke/CROSS_AGENT_ADAPTERS.md","packages/cli/test/context/phase3.test.mjs"],"relatedDocs":["docs/spec/CONTEXT_ADAPTER_RUNTIME.md","docs/spec/CONTEXT_RETENTION.md","docs/spec/CONTEXT_STORAGE.md"],"designDecisions":["docs/arch/CONTEXT_EXECUTION_ARCHITECTURE.md"],"contracts":[{"id":"CONTEXT-EXECUTION-TOOLS-001","title":"Local context tools keep large raw bytes outside model context","sections":["Tool Contract","Output Handling"],"implementedBy":["packages/cli/src/context/server.mjs","packages/cli/src/context/execute.mjs","packages/cli/src/context/store.mjs"],"verifiedBy":["packages/cli/test/context/context.test.mjs","packages/cli/test/context/mcp.test.mjs"],"relatedDocs":["docs/arch/CONTEXT_EXECUTION_ARCHITECTURE.md"]}]}
```
