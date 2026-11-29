# Plan Mode Tool Policy

## Allowed Planning Work

While the authoritative lifecycle is `planning` or `reviewing`:

- Host-permitted read-only operations are available without Plan Mode approval, including outside the project. See [tool settings](../PLAN_MODE_TOOL_SETTINGS.md) for the default surface and optional tool exposure.
- Shell and MCP execution admit verified reads only. Unknown commands and write/execute options are rejected without prompting. MCP batches check every entry before dispatch, including nested calls. Git disables external diff/text-conversion commands, fsmonitor, pagers and optional writes; ripgrep ignores inherited configuration.
- Only `edit` and `write` of active plan Markdown under `<documentation.root>/plan/<task-slug>/` may author files. There are no project activation or command/file grant workflows. Reads and writes remain subject to independent host and filesystem controls. These guards are not a filesystem sandbox.
- Use installed dotdotgod context tools for inspection. They may maintain derived cache metadata and do not authorize source, docs, or config mutation.

The `executing` and `off` states do not apply these planning-only mutation restrictions. Todo presence or count never grants or revokes mutation permission; only the lifecycle state does.

## Managed Children

The existing native `hc run --bg pi --dd-plan [task]` route still requires explicit launch approval and an audited Pi bootstrap. The child starts without the task; authenticated loaded-plugin readiness must precede delivery. Missing or failed bootstrap means no task and scoped cleanup, never unrestricted retry. There is no `/dd:plan-child` command or host patch.

Existing `hc send/wait/get/read/interrupt/kill/rm` lifecycle operations require owned child IDs. Read-only `hc ls` inspection needs no command approval and grants no terminal ownership. Stateful hc calls through MCP execution remain denied. Remote launches, templates and custom launch flags are outside the managed route.

Children inherit the active plan directory and verified-read restrictions, not additional grants. Reload, parent narrowing, disconnect, or session change ends authority. Cleanup and in-flight cancellation are best effort. Live-host acceptance must be checked separately.

## Pending Impact Checks

Successful observed source/config edit and write results create durable session-local pending records. Pi injects a bounded hidden reminder without a persistent widget. The read-only status tool exposes pending paths. Pending impact never blocks edits, verification, commits, pushes or publishing and adds no approval dialog. Plan Mode and user permission restrictions remain separate.

`/impact-check` requests MCP project_impact review of pending and explicitly selected git-changed paths in batches of at most twenty. No native graph-impact/status forwarding tool is registered. Successful shared reviews clear only covered unchanged revisions; failures, cancellation and edits during review retain pending state. Manual shell command text alone does not clear records. Plan/archive, cache, dependency and build paths are excluded. Shell/external/unrecognized changes need explicit paths; all pre-existing git changes are not attributed to the session automatically.

## Verification by Change Type

Use impact checks for source/config changes and for broad tests, commits, pushes, or publishing that follow source/config edits. The check should guide related docs, tests, commands, package resources, and follow-up reads before final verification.

For docs-only changes, prefer documentation verification first: update the nearest README index when files are added, moved, split, or archived, then run `dotdotgod validate` when the CLI is available. Run targeted tests only when the docs define behavior that code must satisfy or when traceability points to a regression check.

For `docs/plan/` and `docs/archive/` housekeeping, impact checks are not required. Keep these changes bounded to plan/archive paths and preserve the archive routing map.

## Traceability



<!-- dotdotgod:traceability-links:start version=1 source=json-dotdotgod -->
<!-- generated: do not edit manually -->

### Traceability Links

- Implemented by:
  - [packages/pi/extensions/plan-mode/index.ts](../../../packages/pi/extensions/plan-mode/index.ts)
  - [packages/pi/extensions/plan-mode/utils.ts](../../../packages/pi/extensions/plan-mode/utils.ts)
  - [packages/pi/extensions/plan-mode/policy/runtime.ts](../../../packages/pi/extensions/plan-mode/policy/runtime.ts)
  - [packages/pi/extensions/plan-mode/policy/invocation.ts](../../../packages/pi/extensions/plan-mode/policy/invocation.ts)
  - [packages/pi/extensions/plan-mode/policy/execution.ts](../../../packages/pi/extensions/plan-mode/policy/execution.ts)
  - [packages/pi/extensions/plan-mode/children/hc-command.ts](../../../packages/pi/extensions/plan-mode/children/hc-command.ts)
  - [packages/pi/extensions/plan-mode/children/manager.ts](../../../packages/pi/extensions/plan-mode/children/manager.ts)
  - [packages/pi/extensions/plan-mode/children/bootstrap.ts](../../../packages/pi/extensions/plan-mode/children/bootstrap.ts)
  - [packages/pi/extensions/plan-mode/policy/admission.ts](../../../packages/pi/extensions/plan-mode/policy/admission.ts)
- Verified by:
  - [packages/pi/test/plan-mode-utils.test.ts](../../../packages/pi/test/plan-mode-utils.test.ts)
  - [packages/pi/test/context-execution-gates.test.ts](../../../packages/pi/test/context-execution-gates.test.ts)
  - [packages/pi/test/plan-mode-policy-review.test.ts](../../../packages/pi/test/plan-mode-policy-review.test.ts)
  - [packages/pi/test/plan-mode-policy-runtime.test.ts](../../../packages/pi/test/plan-mode-policy-runtime.test.ts)
  - [packages/pi/test/plan-mode-commands.test.ts](../../../packages/pi/test/plan-mode-commands.test.ts)
  - [packages/pi/test/plan-mode-children.test.ts](../../../packages/pi/test/plan-mode-children.test.ts)
  - [docs/test/README.md](../../test/README.md)
  - [packages/pi/test/plan-mode-admission-handlers.test.ts](../../../packages/pi/test/plan-mode-admission-handlers.test.ts)
- Related docs:
  - [docs/spec/plan-mode/README.md](README.md)
  - [docs/spec/PLAN_MODE_TOOL_SETTINGS.md](../PLAN_MODE_TOOL_SETTINGS.md)
  - [docs/spec/IMPACT_RANKING_CONFIG.md](../IMPACT_RANKING_CONFIG.md)
- Design decisions:
  - [docs/arch/EXTENSION_ARCHITECTURE.md](../../arch/EXTENSION_ARCHITECTURE.md)
  - [docs/arch/CODE_CONVENTIONS.md](../../arch/CODE_CONVENTIONS.md)

<!-- dotdotgod:traceability-links:end -->

```json dotdotgod
{"kind":"spec","implementedBy":["packages/pi/extensions/plan-mode/index.ts","packages/pi/extensions/plan-mode/utils.ts","packages/pi/extensions/plan-mode/policy/runtime.ts","packages/pi/extensions/plan-mode/policy/invocation.ts","packages/pi/extensions/plan-mode/policy/execution.ts","packages/pi/extensions/plan-mode/children/hc-command.ts","packages/pi/extensions/plan-mode/children/manager.ts","packages/pi/extensions/plan-mode/children/bootstrap.ts","packages/pi/extensions/plan-mode/policy/admission.ts"],"verifiedBy":["packages/pi/test/plan-mode-utils.test.ts","packages/pi/test/context-execution-gates.test.ts","packages/pi/test/plan-mode-policy-review.test.ts","packages/pi/test/plan-mode-policy-runtime.test.ts","packages/pi/test/plan-mode-commands.test.ts","packages/pi/test/plan-mode-children.test.ts","docs/test/README.md","packages/pi/test/plan-mode-admission-handlers.test.ts"],"relatedDocs":["docs/spec/plan-mode/README.md","docs/spec/PLAN_MODE_TOOL_SETTINGS.md","docs/spec/IMPACT_RANKING_CONFIG.md"],"designDecisions":["docs/arch/EXTENSION_ARCHITECTURE.md","docs/arch/CODE_CONVENTIONS.md"]}
```
