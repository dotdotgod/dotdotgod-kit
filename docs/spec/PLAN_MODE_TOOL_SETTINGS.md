# Plan Mode Tool Settings

## Purpose

Plan Mode keeps a conservative default tool surface, but users can opt into additional installed tools when a project or local workflow needs them.

## Setting

`--plan-extra-tools` accepts a comma-separated list of extra tool names:

```bash
pi --dd-plan --plan-extra-tools mcp__dotdotgod_context__search,mcp__dotdotgod_context__stats
```

Behavior:

- The default Plan Mode tool list applies when the setting is absent.
- Extra tool names are appended after the default Plan Mode tools.
- Duplicate names are deduplicated while preserving order.
- Invalid tool-name tokens are ignored.
- Tool names that are not installed in the current Pi session are ignored.
- The resolved active tool list is used both for `pi.setActiveTools()` and for the hidden full Plan Mode prompt.

This lets users opt into installed read-oriented tools without expanding the default surface. Discover exact host-qualified MCP names; forwarding aliases are not registered. Extra tools remain subject to Plan Mode command and mutation guards; adding execute_file does not authorize it while planning.

## Read-Only Access

Host-permitted reads, including external files and screenshots, need no Plan Mode approval. Pi and other host tool restrictions still apply. Native file tools handle normal reads and report their own errors. Shell and MCP execution admit verified read-only commands, not arbitrary programs, shell syntax or command environment overrides. Use installed context tools for dotdotgod inspection rather than executing project CLI code. Some context operations maintain derived local cache data; these are not authored project files.

## Planning Document Writes

`write` and `edit` may change plan Markdown under `<documentation.root>/plan/<task-slug>/` (default `docs/plan/<task-slug>/`). Archive reports, routing indexes, source/config, host instruction files, symlinked destinations, and Markdown outside the active plan tree are not write targets. Denials and genuine I/O failures are reported without offering a path exception. Shell moves, deletes, and arbitrary directory creation remain outside planning.

Pi no longer activates project `planMode` policies or reads remembered command grants. Legacy settings and grant files are left in place but do not change these planning permissions. This is a workflow guard, not OS isolation.

## Prompt Requirements

The full Plan Mode prompt renders the resolved active tool list; prompts distinguish read questions, plan authorship and implementation authority, and use the configured documentation root for routing. `--dd-plan` startup restriction wins over restored off/executing state. Managed child startup additionally requires verified plugin readiness before parent task delivery; see [tool policy](plan-mode/TOOL_POLICY.md).

The managed loadout does not discover custom-provider extensions. A selected model requiring one may fail startup/readiness: deliver no task, report failure and clean up the run. Never silently substitute another model or unrestricted launch.

The prompt must not contradict Plan Mode permissions. It should clearly distinguish forbidden source/code/config mutation from active plan document writes. The planning-only `present_plan` tool signals a finished chat proposal, an exact active README, or reopening the last offer; it does not grant mutation or execution authority. Draft writes and advisory replies are not presentation signals. See [Plan Review Choice](plan-mode/WORKFLOW.md#plan-review-choice).

The prompt should prefer already-loaded project memory and documentation maps before asking the agent to re-read baseline docs.

## Traceability



<!-- dotdotgod:traceability-links:start version=1 source=json-dotdotgod -->
<!-- generated: do not edit manually -->

### Traceability Links

- Implemented by:
  - [packages/pi/extensions/plan-mode/index.ts](../../packages/pi/extensions/plan-mode/index.ts)
  - [packages/pi/extensions/plan-mode/utils.ts](../../packages/pi/extensions/plan-mode/utils.ts)
  - [packages/pi/extensions/plan-mode/runtime/paths.ts](../../packages/pi/extensions/plan-mode/runtime/paths.ts)
  - [packages/pi/extensions/plan-mode/tools.ts](../../packages/pi/extensions/plan-mode/tools.ts)
  - [packages/pi/extensions/plan-mode/prompts.ts](../../packages/pi/extensions/plan-mode/prompts.ts)
  - [packages/pi/extensions/plan-mode/policy/runtime.ts](../../packages/pi/extensions/plan-mode/policy/runtime.ts)
  - [packages/pi/extensions/plan-mode/policy/markdown.ts](../../packages/pi/extensions/plan-mode/policy/markdown.ts)
  - [packages/pi/extensions/plan-mode/policy/admission.ts](../../packages/pi/extensions/plan-mode/policy/admission.ts)
- Verified by:
  - [packages/pi/test/plan-mode-extension.test.ts](../../packages/pi/test/plan-mode-extension.test.ts)
  - [packages/pi/test/plan-mode-utils.test.ts](../../packages/pi/test/plan-mode-utils.test.ts)
  - [packages/pi/test/context-execution-gates.test.ts](../../packages/pi/test/context-execution-gates.test.ts)
  - [packages/pi/test/plan-mode-policy-review.test.ts](../../packages/pi/test/plan-mode-policy-review.test.ts)
  - [packages/pi/test/plan-mode-policy-storage.test.ts](../../packages/pi/test/plan-mode-policy-storage.test.ts)
  - [packages/pi/test/plan-mode-policy-runtime.test.ts](../../packages/pi/test/plan-mode-policy-runtime.test.ts)
  - [docs/test/README.md](../test/README.md)
  - [packages/pi/test/plan-mode-admission-handlers.test.ts](../../packages/pi/test/plan-mode-admission-handlers.test.ts)
- Related docs:
  - [docs/spec/PLAN_MODE.md](PLAN_MODE.md)
- Design decisions:
  - [docs/arch/EXTENSION_ARCHITECTURE.md](../arch/EXTENSION_ARCHITECTURE.md)

<!-- dotdotgod:traceability-links:end -->

```json dotdotgod
{"kind":"spec","implementedBy":["packages/pi/extensions/plan-mode/index.ts","packages/pi/extensions/plan-mode/utils.ts","packages/pi/extensions/plan-mode/runtime/paths.ts","packages/pi/extensions/plan-mode/tools.ts","packages/pi/extensions/plan-mode/prompts.ts","packages/pi/extensions/plan-mode/policy/runtime.ts","packages/pi/extensions/plan-mode/policy/markdown.ts","packages/pi/extensions/plan-mode/policy/admission.ts"],"verifiedBy":["packages/pi/test/plan-mode-extension.test.ts","packages/pi/test/plan-mode-utils.test.ts","packages/pi/test/context-execution-gates.test.ts","packages/pi/test/plan-mode-policy-review.test.ts","packages/pi/test/plan-mode-policy-storage.test.ts","packages/pi/test/plan-mode-policy-runtime.test.ts","docs/test/README.md","packages/pi/test/plan-mode-admission-handlers.test.ts"],"relatedDocs":["docs/spec/PLAN_MODE.md"],"designDecisions":["docs/arch/EXTENSION_ARCHITECTURE.md"]}
```
