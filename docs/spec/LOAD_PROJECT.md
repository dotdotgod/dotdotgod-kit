# Load Project Memory

## Purpose

The Load workflow gives an agent narrative project context from maintained repository files without modifying source, documentation, or project config.

## Commands

Pi provides `/dd:load [focus]` for explicit full Load. It does not register `/load` or `/dd:load:compact`.

Explicit command delivery uses an internal structural marker that the global input handler strips before model processing. It marks the active branch loaded, preventing a second compact load for the same request.

The built-in `manual` mode skips automatic load guidance, not explicit Load. Pi keeps `project_memory_load` active in initialized repositories while the branch is unloaded, in ordinary and Plan Mode. Opt-in `advisory` gives a hidden, non-forcing hint (`display: false`). Request-local `/dd:no-load`, `dd:no-load`, or `/no-load` suppresses guidance, not the tool. User text and images are unchanged. For opt-in model triage and invalid-config behavior, see [Decision Config](DECISION_CONFIG.md).

The compact tool calls shared MCP `project_load`; concurrent loads are guarded. Tool or map failure leaves it active. A successful compact load, successful prefetch, or explicit full Load disables the tool for that branch. The `project-memory-auto-state` v3 entry is branch-local: restore and compaction keep reachable completion, not an abandoned sibling's. Older entries do not restore completion; load again if needed. Plan Mode does not own load triage.

Claude Code and Codex provide generated Load commands or skills from `packages/cli/assets/workflows/load.md`. The workflow prefers the shared MCP `project_load` tool so a successful load can be tracked. It falls back to `dotdotgod map`, `dotdotgod query`, and README/local tree routing when the tool or CLI is unavailable.

Hermes uses native lifecycle hooks and the registered project-load skill/tool,
with canonical map/query routing, request-local dd:no-load and conservative
restore assessment. Its delivery and gateway root-selection contract is defined
in [HERMES_ADAPTER.md](HERMES_ADAPTER.md), not Pi TUI/branch API parity.

## CLI Discovery

Explicit full Load and internal automatic compact Load expose exactly this optional discovery hint:

```text
Help: dotdotgod --help
```

Load does not report CLI installation status, probe installation solely for this hint, or require Help execution. If the CLI or shell execution is unavailable, documentation-map and README routing continue normally.

## Baseline Memory

Load detects the repository root, dirty worktree state, and baseline memory files:

- `AGENTS.md`
- the current agent entrypoint
- `README.md`
- `docs/README.md`

Agents preserve existing user changes and avoid rereading baseline content already clear in the active branch. Pi uses reachable branch state to track completed loads; startup `contextFiles` are not load completion.


See [Load routing](LOAD_PROJECT_ROUTING.md) for map selection and focused query.

## Local Memory

Local memory is not part of the shared documentation map:

- list and read `docs/plan` only when current work makes an active plan relevant
- use the README directly under `docs/archive/` as the history map
- read an archive body only when necessary historical context is directly relevant

## Output

Explicit full Load reports:

- project narrative and purpose
- key working rules
- relevant documentation and verification routes
- relevant active plans or archive history when needed
- questions surfaced by loaded material

Pi's compact Load tool reports:

- compact project-memory status
- relevant documentation routes
- relevant active plan hints when needed
- bounded next reads

The compact tool result retains the complete Load content for model consumption. In the interactive Pi TUI, the collapsed result MUST occupy at most three lines including its remaining-line count and configured `app.tools.expand` hint. The same keybinding (`Ctrl+O` by default) MUST reveal or collapse the complete output.

Neither output form reports graph size, cache metrics, communities, or index statistics as project narrative. Compact rendering belongs to the tool and has no public slash command.

## Automatic Triage

Opt-in [decision classifiers](DECISION_CLASSIFIERS.md#typed-classifiers) receive a redacted prompt excerpt and up to 16 shared map paths, never file bodies. Paths rank by normalized lexical token overlap with the excerpt, breaking ties in map order. One call asks for `skip`, `focused`, or `full` and, when paths exist, an exact candidate key or `none`.

An action probability below 0.50 or lead below 0.10 over the runner-up claims the configured fallback once, with no provider error, recorded skip, or forced prefetch. If the primary ref isn't `none`, keep up to three offered paths with probability at least 0.20, ordered by descending probability then candidate order. Focused triage derives focus only from those paths: deduplicate lowercase path tokens, drop `docs`, `readme`, `md`, and `index`, and cap at 12 tokens and 120 characters. Empty focus becomes `full`. Explicit load and reference gates, the skip limit, and read-only prefetch behavior are unchanged.

## Safety

Load and `map` do not modify source, docs, project config, or derived indexes. An explicit query without `--prepared-only` or `--no-write` can refresh derived indexes. Querying a ready snapshot with a configured local provider may download the model into the user model cache on first use. Secret-like paths and excluded local-memory bodies must not be embedded. The Help hint is guidance only, so unavailable CLI or shell execution does not block Load.

## Traceability



<!-- dotdotgod:traceability-links:start version=1 source=json-dotdotgod -->
<!-- generated: do not edit manually -->

### Traceability Links

- Implemented by:
  - [packages/pi/extensions/project-memory/index.ts](../../packages/pi/extensions/project-memory/index.ts)
  - [packages/pi/extensions/project-memory/context.ts](../../packages/pi/extensions/project-memory/context.ts)
  - [packages/pi/extensions/project-memory/lifecycle.ts](../../packages/pi/extensions/project-memory/lifecycle.ts)
  - [packages/pi/extensions/load-project/index.ts](../../packages/pi/extensions/load-project/index.ts)
  - [packages/pi/extensions/load-project/prompt.ts](../../packages/pi/extensions/load-project/prompt.ts)
  - [packages/cli/assets/workflows/load.md](../../packages/cli/assets/workflows/load.md)
  - [packages/cli/src/context/decision.mjs](../../packages/cli/src/context/decision.mjs)
  - [packages/cli/src/context/project.mjs](../../packages/cli/src/context/project.mjs)
- Verified by:
  - [packages/pi/test/project-memory-extension.test.ts](../../packages/pi/test/project-memory-extension.test.ts)
  - [packages/pi/test/load-project-utils.test.ts](../../packages/pi/test/load-project-utils.test.ts)
  - [packages/cli/test/core.test.mjs](../../packages/cli/test/core.test.mjs)
  - [packages/cli/test/e2e.test.mjs](../../packages/cli/test/e2e.test.mjs)
  - [packages/cli/test/context/decision.test.mjs](../../packages/cli/test/context/decision.test.mjs)
  - [packages/cli/test/decision-readonly.test.mjs](../../packages/cli/test/decision-readonly.test.mjs)
- Related docs:
  - [docs/spec/CROSS_AGENT_SUPPORT.md](CROSS_AGENT_SUPPORT.md)
  - [docs/spec/cli/MAP.md](cli/MAP.md)
  - [docs/spec/cli/QUERY.md](cli/QUERY.md)
  - [docs/spec/DECISION_CONFIG.md](DECISION_CONFIG.md)
  - [docs/spec/LOAD_PROJECT_ROUTING.md](LOAD_PROJECT_ROUTING.md)
- Design decisions:
  - [docs/arch/EXTENSION_ARCHITECTURE.md](../arch/EXTENSION_ARCHITECTURE.md)

<!-- dotdotgod:traceability-links:end -->

```json dotdotgod
{"kind":"spec","implementedBy":["packages/pi/extensions/project-memory/index.ts","packages/pi/extensions/project-memory/context.ts","packages/pi/extensions/project-memory/lifecycle.ts","packages/pi/extensions/load-project/index.ts","packages/pi/extensions/load-project/prompt.ts","packages/cli/assets/workflows/load.md","packages/cli/src/context/decision.mjs","packages/cli/src/context/project.mjs"],"verifiedBy":["packages/pi/test/project-memory-extension.test.ts","packages/pi/test/load-project-utils.test.ts","packages/cli/test/core.test.mjs","packages/cli/test/e2e.test.mjs","packages/cli/test/context/decision.test.mjs","packages/cli/test/decision-readonly.test.mjs"],"relatedDocs":["docs/spec/CROSS_AGENT_SUPPORT.md","docs/spec/cli/MAP.md","docs/spec/cli/QUERY.md","docs/spec/DECISION_CONFIG.md","docs/spec/LOAD_PROJECT_ROUTING.md"],"designDecisions":["docs/arch/EXTENSION_ARCHITECTURE.md"]}
```
