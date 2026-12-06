# Hermes Adapter

## Scope

The Hermes adapter supports CLI and messaging-gateway project memory without
Plan Mode. Native plugin tools and hooks route context operations through an
adapter-owned stdio MCP client per selected project/host session.

Historical host pin: `19b57f11d6eefb17e3e8a58e40b0b16aeb8b83b9` (verified to support
`post_tool_call` in `VALID_HOOKS`). Compatibility evidence covers the real
loader/registry/hooks and generated runtime; external messaging/model API calls
and complete model-driven delegation are separate live checks.

## Installation And Routing

`dotdotgod adapter install hermes` places `plugin.yaml`, `__init__.py`, and the
Python runtime under `~/.hermes/plugins/dotdotgod/` without editing `config.yaml`.
Run the reported host enable command and restart. Three canonical generated skills
are registered: `project-initializer`, `project-load`, and `impact-review`.
The [optional skills](cli/ADAPTER.md#optional-skills) install separately from the
plugin files. The Python client launches the shared CLI via `mcp-bridge` and
needs no Python MCP package. There is no profile-wide `mcp.json` server declaration.

Configured roots map convenient labels to absolute local directories. Every
platform may select a configured label or any existing absolute directory through
`select_root`. Legacy `gateway_access` is ignored: dotdotgod does not provide
repository or filesystem-area authorization. Host permissions and OS isolation
are responsible for access, including gateway deployments. Before selection,
dotdotgod is inactive and ordinary host tools remain available under host
permissions without dotdotgod path rewriting or advisory impact tracking. There
is no mandatory selection/load instruction. Selection and initialization are
available without a selected project, even without configured labels; other
project/context tools need a routing root. Initialization requires an explicit
absolute path to an existing directory, defaults to dry-run, and requires
`confirmWrite` for writes using a disposable client without persisting selection.
Host session IDs are optional bookkeeping, not admission credentials. Unknown
IDs create routing state on demand; missing IDs use disposable clients and never
inherit another conversation's selection. Tools may run before a pre-LLM event.
Explicit load roots take precedence; otherwise `cli_root` or the launch
directory supplies the default for unbound dotdotgod calls. Anonymous selections
are not persisted. The selected label or absolute path persists for identified
conversations and is resolved on restore without a sender/principal authorization
check. Relative native file paths and terminal workdir default to the selected
root; explicit external paths are allowed. Host shell policy remains separate.

Each host session gets a lazily opened client/server pair. Same-repository SQLite
storage is shared, but mutable connection session IDs are not. Explicit context
`session_resume` affects only that connection, including its reconnect identity.
Explicit `project_load` root changes replace that session's routing connection
and reset load assessment. These IDs and scope filters are not authentication or
project-data ACLs.

## Load And References

In initialized selected repositories, `before_llm` gives no automatic load
guidance in default `manual` mode. Opt-in `advisory` gives a non-forcing hint without rewriting user text/images. Request-local `/dd:no-load` suppresses guidance. With `mode: "model"`, the shared CLI's
`hook hermes decision` command runs triage outside the Python runtime lock with a 25-second
subprocess timeout. See [Decision Config](DECISION_CONFIG.md).

The in-memory `Session` owns load state (including completion, skip count, and
last prompt hash), not SQLite. `select_root` or an explicit load that changes
the root resets it. Restored routing does not restore completion after a process
restart. An explicit load or reselection supersedes any in-flight decision.

Full load uses canonical map depth 5. Focused load uses map depth 3 and up to 30
query hits. CLI/query failure falls back to baseline README routing without
automatic installation. Reference expansion supplies bounded explicit/fuzzy
evidence and can use allowlisted decision refs as additional non-authoritative
seeds. Prefetch already expands its refs read-only, so the hook skips its normal
expansion for that turn. Hermes uses native ephemeral context, not Pi's TUI.

## Context Results And Lifecycle

The adapter exposes the shared 19-tool context/project catalog names in the
dotdotgod toolset, plus `select_root`: twenty unique native registrations. Hermes
provides its selected-repository `impact_status` instead of registering the
shared catalog entry twice. Names have no `dotdotgod_` prefix or compatibility
aliases.

Native handlers return a JSON envelope with `content` and `structuredContent`.
Shared MCP responses remain unchanged; native `project_load` uses the canonical
map/query contract. Markdown is not parsed as JSON. Existing execution flags,
errors, source IDs, limits, ordering, confirmations, and graph-impact
presentation remain.

Each bridge serializes its own calls. Normal turn completion retains the
connection/jobs. Interrupt closes it; finalize/reset releases it. Transport
failures are not replayed automatically. A later call may reconnect. In-flight
limits are 660 seconds at MCP and 690 seconds at the bridge; cancellation kills
the local process group after sending SDK cancellation for detached commands.
Forced transport loss cannot guarantee termination of detached commands, so never
replay uncertain calls. Cleanup is POSIX-tested; Windows is unverified. Python
bridge diagnostics retain an 8,000-character stderr tail; this does not change
shared command-capture limits or result data.


See [Hermes advisory impact](HERMES_ADVISORY_IMPACT.md) for storage, clearance, and delegation behavior.

## Verification

See [Hermes verification](../test/HERMES_ADAPTER.md) for Python regressions,
packaged resources, and isolated pinned-host smoke coverage.

## Traceability



<!-- dotdotgod:traceability-links:start version=1 source=json-dotdotgod -->
<!-- generated: do not edit manually -->

### Traceability Links

- Implemented by:
  - [packages/cli/assets/adapters/hermes/__init__.py](../../packages/cli/assets/adapters/hermes/__init__.py)
  - [packages/cli/assets/adapters/hermes/plugin.yaml](../../packages/cli/assets/adapters/hermes/plugin.yaml)
  - [packages/cli/assets/adapters/hermes/runtime.py](../../packages/cli/assets/adapters/hermes/runtime.py)
  - [packages/cli/assets/adapters/hermes/proxy.py](../../packages/cli/assets/adapters/hermes/proxy.py)
  - [packages/cli/src/context/mcp-bridge.mjs](../../packages/cli/src/context/mcp-bridge.mjs)
  - [scripts/generate-adapters.mjs](../../scripts/generate-adapters.mjs)
  - [packages/cli/src/adapters/hosts/hermes.mjs](../../packages/cli/src/adapters/hosts/hermes.mjs)
  - [packages/cli/src/context/hermes-decision.mjs](../../packages/cli/src/context/hermes-decision.mjs)
- Verified by:
  - [packages/cli/test/adapters/hermes/test_runtime.py](../../packages/cli/test/adapters/hermes/test_runtime.py)
  - [packages/cli/test/adapters/hermes-resources.test.mjs](../../packages/cli/test/adapters/hermes-resources.test.mjs)
  - [packages/cli/test/adapters/hermes/pinned_host_smoke.py](../../packages/cli/test/adapters/hermes/pinned_host_smoke.py)
  - [docs/test/HERMES_ADAPTER.md](../test/HERMES_ADAPTER.md)
- Related docs:
  - [docs/spec/CROSS_AGENT_SUPPORT.md](CROSS_AGENT_SUPPORT.md)
  - [docs/spec/ADVISORY_IMPACT.md](ADVISORY_IMPACT.md)
  - [docs/spec/LOAD_PROJECT.md](LOAD_PROJECT.md)
  - [docs/spec/CONTEXT_EXECUTION.md](CONTEXT_EXECUTION.md)
  - [docs/spec/TOOL_RESPONSES.md](TOOL_RESPONSES.md)
  - [docs/spec/DECISION_CONFIG.md](DECISION_CONFIG.md)
  - [docs/spec/CONTEXT_RETENTION.md](CONTEXT_RETENTION.md)
  - [docs/spec/HERMES_ADVISORY_IMPACT.md](HERMES_ADVISORY_IMPACT.md)
- Design decisions:
  - [docs/arch/CROSS_AGENT_ARCHITECTURE.md](../arch/CROSS_AGENT_ARCHITECTURE.md)
- Contracts:
  - `HERMES-ROUTING-001` — CLI and gateway sessions use project-routed MCP connections without filesystem-area authorization or Plan Mode (sections: 2, implementedBy: 3, verifiedBy: 2)

<!-- dotdotgod:traceability-links:end -->

```json dotdotgod
{"kind":"spec","implementedBy":["packages/cli/assets/adapters/hermes/__init__.py","packages/cli/assets/adapters/hermes/plugin.yaml","packages/cli/assets/adapters/hermes/runtime.py","packages/cli/assets/adapters/hermes/proxy.py","packages/cli/src/context/mcp-bridge.mjs","scripts/generate-adapters.mjs","packages/cli/src/adapters/hosts/hermes.mjs","packages/cli/src/context/hermes-decision.mjs"],"verifiedBy":["packages/cli/test/adapters/hermes/test_runtime.py","packages/cli/test/adapters/hermes-resources.test.mjs","packages/cli/test/adapters/hermes/pinned_host_smoke.py","docs/test/HERMES_ADAPTER.md"],"relatedDocs":["docs/spec/CROSS_AGENT_SUPPORT.md","docs/spec/ADVISORY_IMPACT.md","docs/spec/LOAD_PROJECT.md","docs/spec/CONTEXT_EXECUTION.md","docs/spec/TOOL_RESPONSES.md","docs/spec/DECISION_CONFIG.md","docs/spec/CONTEXT_RETENTION.md","docs/spec/HERMES_ADVISORY_IMPACT.md"],"designDecisions":["docs/arch/CROSS_AGENT_ARCHITECTURE.md"],"contracts":[{"id":"HERMES-ROUTING-001","title":"CLI and gateway sessions use project-routed MCP connections without filesystem-area authorization or Plan Mode","sections":["Installation And Routing","Context Results And Lifecycle"],"implementedBy":["packages/cli/assets/adapters/hermes/__init__.py","packages/cli/assets/adapters/hermes/runtime.py","packages/cli/assets/adapters/hermes/proxy.py"],"verifiedBy":["packages/cli/test/adapters/hermes/test_runtime.py","packages/cli/test/adapters/hermes/pinned_host_smoke.py"]}]}
```
