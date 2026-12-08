# Hermes Advisory Impact

## Impact And Delegation

Hermes uses Path 1 non-blocking advisory impact backed by shared
`.dotdotgod/context/impact.sqlite` v3 for Python `sqlite3` and Node `ImpactState`
interop. Writes add the same `load_state` DDL and purge expired rows from all
three tables under the fixed, non-sliding 24-hour TTL. Hermes does not use that
table as its load state source of truth. After first-access migration of known legacy layouts, `write=False` makes zero WAL/DDL writes
and does not create the database. The reserved `default` session ID is rejected
case-insensitively. See [schema](ADVISORY_IMPACT.md#schema-v3-and-delivery-cadence)
and [retention](CONTEXT_RETENTION.md).

- `post_tool_call` observes successful native `write_file`, `file_write`,
  `file_edit`, and `patch` (both `path` and V4A multi-file `patch` headers)
  edits inside the selected repository and marks them under a principal-derived
  `impact_key` (`sha256(principal + "\0" + session_id + "\0" + root)`).
- Excluded paths match the shared contract: paths outside canonical root,
  `node_modules`, `.git`, `.dotdotgod`, `dist`, `build`, `coverage`, and
  `<docRoot>/(plan|archive)` (resolved safely from `dotdotgod.config.json`
  `documentation.root`, default `docs`); `<docRoot>/post` remains tracked.
  Failed tool calls (`status != "ok"`, `error`, `is_error`, `isError`,
  `ok === false`) add nothing.
- `project_impact` passes the fixed `impact_key` as `contextSessionId` so the
  shared Node MCP `withImpactReview` clears only successfully reviewed, unchanged
  revisions. Failed reviews and re-edits remain pending.
- `impact_status` is read-only (bounded `limit` 1..50) and returns the aligned
  shared schema `{ ok, count, pending: [{ path }], truncated }`.
- `before_llm` emits an ephemeral per-turn `impactReminder` advisory while
  `count > 0` (degrading safely with masked stderr and no raw error message in
  prompt context if status fails).
- **Non-blocking policy**: all legacy blocking gates (`before_tool` deny,
  `before_tool` exception-to-block, and `execute`/`execute_file`
  `PermissionError`) are removed. `before_tool` only rewrites relative native
  file arguments to the selected root and fails open on error. Pending impact
  never blocks shell commands, `execute`, `execute_file`, interactive processes,
  or edits.

Hermes `delegate_task` remains host-owned. A subagent `before_llm` event may
inherit an available parent's root with a separate client; missing parents and
changed sender identities do not deny calls. Children may select their own
routing root. Ordinary host tools without known project state pass through
unchanged, including nested calls with `task_id` but no `session_id`; host
policy remains authoritative. Keep host approvals and OS isolation; no host
memory, compaction, planning UI, or `pi-subagents` implementation is replaced.

## Traceability



<!-- dotdotgod:traceability-links:start version=1 source=json-dotdotgod -->
<!-- generated: do not edit manually -->

### Traceability Links

- Implemented by:
  - [packages/cli/assets/adapters/hermes/runtime.py](../../packages/cli/assets/adapters/hermes/runtime.py)
  - [packages/cli/assets/adapters/hermes/impact.py](../../packages/cli/assets/adapters/hermes/impact.py)
  - [packages/cli/assets/adapters/hermes/policy.py](../../packages/cli/assets/adapters/hermes/policy.py)
- Verified by:
  - [packages/cli/test/adapters/hermes/test_runtime.py](../../packages/cli/test/adapters/hermes/test_runtime.py)
  - [packages/cli/test/adapters/hermes/pinned_host_smoke.py](../../packages/cli/test/adapters/hermes/pinned_host_smoke.py)
- Related docs:
  - [docs/spec/HERMES_ADAPTER.md](HERMES_ADAPTER.md)
  - [docs/spec/ADVISORY_IMPACT.md](ADVISORY_IMPACT.md)
  - [docs/spec/CONTEXT_RETENTION.md](CONTEXT_RETENTION.md)
- Design decisions:
  - [docs/arch/CROSS_AGENT_ARCHITECTURE.md](../arch/CROSS_AGENT_ARCHITECTURE.md)
- Contracts:
  - `HERMES-IMPACT-001` — Observed edits record non-blocking advisory pending impact in shared impact.sqlite with aligned status and MCP review clearance (sections: 1, implementedBy: 3, verifiedBy: 2)

<!-- dotdotgod:traceability-links:end -->

```json dotdotgod
{"kind":"spec","implementedBy":["packages/cli/assets/adapters/hermes/runtime.py","packages/cli/assets/adapters/hermes/impact.py","packages/cli/assets/adapters/hermes/policy.py"],"verifiedBy":["packages/cli/test/adapters/hermes/test_runtime.py","packages/cli/test/adapters/hermes/pinned_host_smoke.py"],"contracts":[{"id":"HERMES-IMPACT-001","title":"Observed edits record non-blocking advisory pending impact in shared impact.sqlite with aligned status and MCP review clearance","sections":["Impact And Delegation"],"implementedBy":["packages/cli/assets/adapters/hermes/runtime.py","packages/cli/assets/adapters/hermes/impact.py","packages/cli/assets/adapters/hermes/policy.py"],"verifiedBy":["packages/cli/test/adapters/hermes/test_runtime.py","packages/cli/test/adapters/hermes/pinned_host_smoke.py"]}],"relatedDocs":["docs/spec/HERMES_ADAPTER.md","docs/spec/ADVISORY_IMPACT.md","docs/spec/CONTEXT_RETENTION.md"],"designDecisions":["docs/arch/CROSS_AGENT_ARCHITECTURE.md"]}
```
