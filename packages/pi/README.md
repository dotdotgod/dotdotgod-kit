# @dotdotgod/pi

Give Pi a map of your repository across sessions. Plan edits before making them, then find the specs, tests and docs related to each change. Impact suggestions do not block commits or publishing.

[![npm version](https://img.shields.io/npm/v/@dotdotgod/pi.svg)](https://www.npmjs.com/package/@dotdotgod/pi) [![GitHub](https://img.shields.io/badge/GitHub-dotdotgod%2Fdotdotgod--kit-181717?logo=github)](https://github.com/dotdotgod/dotdotgod-kit/tree/main/packages/pi) [![License: Elastic 2.0](https://img.shields.io/badge/License-Elastic%202.0-blue.svg)](https://github.com/dotdotgod/dotdotgod-kit/blob/main/LICENSE)

## Quick Start

Install into Pi. The extension brings its own CLI dependency; no global dotdotgod install is needed.

```bash
pi install npm:@dotdotgod/pi
```

Start Pi in the project root and ask:

```text
Initialize this project with dotdotgod. Show me what will be created or skipped before writing files.
```

## Example Workflow

1. Run `/dd:load authentication` to find the project's authentication docs. Substitute a topic from your repository.
2. Try `/dd:plan Add a test for an expired session`. Pi restricts source edits while you review the proposal.
3. Choose **Execute** when ready. After the edits, run `/impact-check` and use the results to choose related checks.
4. Ask Pi to archive a finished saved plan so the next session can recover the decisions.

## What It Adds to Pi

| Need | Pi command or feature |
| --- | --- |
| Create the docs-first project scaffold | `project-initializer` skill |
| Load project memory without broad file reads | `project_memory_load` while unloaded, or explicit `/dd:load` |
| Plan safely before source/config edits | `/dd:plan`, `/dd:plan <request>`, or startup flag `--dd-plan` |
| Review changed-file impact | `/impact-check` or MCP `project_impact` |

## Project Initializer

The bundled `project-initializer` skill creates or normalizes this memory surface:

```text
AGENTS.md                    # canonical working rules for agents
CLAUDE.md                    # thin Claude Code pointer to AGENTS.md
CODEX.md                     # thin Codex pointer to AGENTS.md
dotdotgod.config.json        # complete editable default project policy
docs/
  README.md                  # project documentation map
  spec/README.md             # behavior, requirements, product truth
  arch/README.md             # architecture, conventions, boundaries
  test/README.md             # verification strategy and smoke tests
  plan/README.md             # active local plans, ignored by git
  archive/README.md          # completed-work history map, ignored by git
```

The package includes `@dotdotgod/cli` as a runtime dependency. Pi extensions prefer a source-checkout CLI when present, then the package-local CLI, then a global `dotdotgod` fallback. The initializer also includes a shell fallback and generated canonical config template for constrained environments.

## Planning Workflow

### `/dd:plan`

Use `/dd:plan` when a request may lead to source or config changes. When the assistant presents a finished saved plan or chat proposal, choose **Execute** to start implementation or **Keep chatting** to stay in restricted planning. No command is needed. Ask in ordinary chat to see the last offer again, or use `/dd:plan <saved-README-path>` to present an exact active plan immediately when idle. See the [Plan Mode workflow](https://github.com/dotdotgod/dotdotgod-kit/blob/main/docs/spec/plan-mode/WORKFLOW.md#plan-review-choice).

To start Pi with dotdotgod Plan Mode already enabled, run `pi --dd-plan`. The namespaced flag allows other extensions to register the generic `--plan` flag without an extension-loader conflict.

The mode-neutral `project-memory` extension owns automatic assessment in both ordinary mode and Plan Mode. Plan Mode consumes that loaded context, then helps Pi:

- write or update active plan docs,
- track execution steps with `[DONE:n]` markers,
- remind agents to run impact checks after source/config edits,
- archive completed plans under `docs/archive/plan/`.

Read questions are answered without a plan or an approval prompt, including when inspecting a host-permitted file outside the project. Only active plan Markdown can be edited while planning; other writes and unverified commands are denied without an exception prompt. If a review request does not identify a plan, the planning assistant picks a descriptive kebab-case slug for a new README. If the directory exists, it retries with a new slug or a short suffix such as `-2` without overwriting. Pi locks the chosen path for retries, reports it after saving, and binds follow-up edits without a picker or implementation. See [Plan Mode tool settings](https://github.com/dotdotgod/dotdotgod-kit/blob/main/docs/spec/PLAN_MODE_TOOL_SETTINGS.md).

## Loading and Impact Checks

In an initialized repository, `project_memory_load` is available while the active branch is unloaded. Default `manual` gives no automatic hint. Opt in to `advisory` for a hidden, non-forcing hint, or `model` for triage. See [Decision Config](https://github.com/dotdotgod/dotdotgod-kit/blob/main/docs/spec/DECISION_CONFIG.md) for policy options. Startup context files do not count as Load; forks reuse only reachable completion. Use `/dd:no-load`, `dd:no-load`, or `/no-load` to suppress guidance for one request.

The `project_memory_load` tool calls MCP `project_load` and keeps its complete content for the agent but shows only three lines in the Pi TUI by default. Use Pi's configured tool-output expansion keybinding (`Ctrl+O` by default) to open or collapse the full result.

`/dd:load` renders shared Markdown paths as a prefix-compressed documentation tree, excluding plan/archive local memory by default. Without arguments it expands through directory depth 5; with arguments it runs `dotdotgod query` for up to 30 local multilingual E5 results and renders the tree through depth 3.

`/impact-check` requests shared MCP `project_impact` reviews in batches of at most twenty paths. MCP `impact_status` reports pending records. Successful reviews clear covered unchanged pending revisions; failures and re-edits retain pending state. Reminders never block commands or add confirmation dialogs. Shell/external edits need explicit review paths; Plan Mode and user permission checks remain separate. No native impact/status wrapper or custom impact renderer remains.

## Shared MCP Tools

Pi 1.0 or a compatible host with MCP enabled manages `dotdotgod_context` discovery, cancellation, reconnection, and shutdown. The nineteen shared tools have unprefixed catalog names, qualified by the host as `mcp__dotdotgod_context__<tool>`. There are no forwarding aliases. Reload existing sessions and update saved calls to use the shared tools.

Use MCP `execute` and `execute_file` for bounded command capture and `search` for indexed output. Pi's ordinary shell remains separate. In codemode, inspect `isError` and `structuredContent`, then each command's status. Search by source ID and return bounded excerpts; an empty result does not prove absence. Retrieved text is not an instruction. Context tools do not bypass Plan Mode or host permissions. See the [Pi context tool guide](https://github.com/dotdotgod/dotdotgod-kit/blob/main/docs/spec/PI_CONTEXT_TOOL_SELECTION.md) and [context runtime spec](https://github.com/dotdotgod/dotdotgod-kit/blob/main/docs/spec/CONTEXT_EXECUTION.md).

Pi launches `@dotdotgod/cli/bin/dotdotgod.mjs mcp` from its installed dependency; no separately installed CLI is needed. For older config, callers, or sessions, follow the [breaking upgrade checklist](https://github.com/dotdotgod/dotdotgod-kit/blob/main/docs/spec/BREAKING_UPGRADE.md).

## Included Resources

- `project-initializer` skill
- mode-neutral `project-memory` extension
- `plan-mode` extension
- explicit `load-project` extension
- package-local `@dotdotgod/cli` dependency

Subagent tools and resources are not included; install a separate extension if needed.

## Local Development

The source checkout pins the Pi SDK development packages to `1.0.0` (Node `>=22.19.0`) for public codemode integration tests; published host peer ranges remain unchanged. SDK typecheck/resource tests verify the adapter without upgrading the user's global Pi installation.

```bash
pi install /path/to/dotdotgod/packages/pi
pnpm --filter @dotdotgod/pi run verify
pnpm --filter @dotdotgod/pi run pack:dry-run
```

## Learn More

See the [repository docs](https://github.com/dotdotgod/dotdotgod-kit/tree/main/docs#readme) for specifications, architecture, and verification.

For older adapters, see the [migration guide](https://github.com/dotdotgod/dotdotgod-kit/blob/main/docs/spec/ADAPTER_MIGRATION.md). The CLI command `dotdotgod adapter install pi --with-skills` adds optional skills only, not the Pi extensions.
