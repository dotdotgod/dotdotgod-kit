# @dotdotgod/pi

Starting with `0.12.0`, `@dotdotgod/pi` depends solely on `@dotdotgod/cli`. Install Pi itself through Pi; the CLI command `dotdotgod adapter install pi --with-skills` installs only `ddg-planning` and `document-clarify`. See the [migration guide](../../docs/spec/ADAPTER_MIGRATION.md) before replacing older copies.

[![npm version](https://img.shields.io/npm/v/@dotdotgod/pi.svg)](https://www.npmjs.com/package/@dotdotgod/pi) [![GitHub](https://img.shields.io/badge/GitHub-dotdotgod%2Fdotdotgod--kit-181717?logo=github)](https://github.com/dotdotgod/dotdotgod-kit/tree/main/packages/pi) [![License: Elastic 2.0](https://img.shields.io/badge/License-Elastic%202.0-blue.svg)](https://github.com/dotdotgod/dotdotgod-kit/blob/main/LICENSE)

Pi adapter for dotdotgod's docs-first project-memory workflow.

Use this package when you want Pi to initialize project memory, load bounded repository context, plan before source edits, run impact-aware checks, and archive completed work for future sessions.

Pi keeps Plan Mode source-edit restrictions and durable task plans. Pending impact is advisory: changes are tracked and related evidence is suggested without blocking verification, commits, pushes or publishing.

## Start Here

Install the adapter in Pi:

```bash
pi install npm:@dotdotgod/pi
```

Then open Pi in your repository and ask:

```text
Initialize this project with dotdotgod.
```

A good first run:

1. Install this package.
2. Start Pi in the target repository.
3. Ask Pi to initialize the project with dotdotgod.
4. Review the files the initializer will create or skip.
5. Let Pi's automatic project-memory assessment load focused context when baseline coverage is missing, or run `/dd:load` for an explicit full load.
6. Use `/dd:plan <request>` before implementation work.

## What Changes

- **Planning becomes an enforceable working state.** Pi limits active tools and implementation mutations until the user chooses Execute for a saved plan or chat proposal.
- **Intent survives the conversation.** Plan steps and `[DONE:n]` progress markers persist under `docs/plan/` and move to the archive after completion.
- **Prompts connect to project evidence.** Explicit `[[...]]` references and high-signal natural-language references can expand into focused context and related impact evidence.
- **Project memory follows session lineage.** Automatic assessment reuses completed reachable loads while forks and abandoned sibling work retain correct isolation.
- **Handoffs include related checks.** Pending impact state keeps broad verification, commits, pushes, and publishing aligned with changed files.

## What It Adds to Pi

| Need | Pi command or feature |
| --- | --- |
| Create the docs-first project scaffold | `project-initializer` skill |
| Load project memory without broad file reads | Automatic mode-neutral load when needed, or explicit `/dd:load` and `/load` |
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

Use `/dd:plan` when a request may lead to source or config changes. When the assistant presents a finished saved plan or chat proposal, choose **Execute** to start implementation or **Keep chatting** to stay in restricted planning. No command is needed. Ask in ordinary chat to see the last offer again, or use `/dd:plan <saved-README-path>` to present an exact active plan immediately when idle. See the [Plan Mode workflow](../../docs/spec/plan-mode/WORKFLOW.md#plan-review-choice).

To start Pi with dotdotgod Plan Mode already enabled, run `pi --dd-plan`. The namespaced flag allows other extensions to register the generic `--plan` flag without an extension-loader conflict.

The mode-neutral `project-memory` extension owns automatic assessment in both ordinary mode and Plan Mode. Plan Mode consumes that loaded context, then helps Pi:

- write or update active plan docs,
- track execution steps with `[DONE:n]` markers,
- remind agents to run impact checks after source/config edits,
- archive completed plans under `docs/archive/plan/`.

Read questions are answered without a plan or an approval prompt, including when inspecting a host-permitted file outside the project. Only active plan Markdown can be edited while planning; other writes and unverified commands are denied without an exception prompt. If a review request does not identify a plan, the planning assistant picks a descriptive kebab-case slug for a new README. If the directory exists, it retries with a new slug or a short suffix such as `-2` without overwriting. Pi locks the chosen path for retries, reports it after saving, and binds follow-up edits without a picker or implementation. See [Plan Mode tool settings](https://github.com/dotdotgod/dotdotgod-kit/blob/main/docs/spec/PLAN_MODE_TOOL_SETTINGS.md).

## Loading and Impact Checks

At the beginning of session work, the mode-neutral project-memory extension assesses whether the active branch transcript or a recent reachable Load already covers project memory. Startup context files alone do not suppress the focused Load. When loading is needed, it temporarily exposes `project_memory_load`, records completion once for the active branch lineage, and continues the original request. Forks reuse only reachable completed state; abandoned sibling work does not suppress reassessment. Use `/dd:no-load`, `dd:no-load`, or `/no-load` to opt out for one request.

The automatic `project_memory_load` calls MCP `project_load` and keeps its complete content for the agent but shows only three lines in the Pi TUI by default. Use Pi's configured tool-output expansion keybinding (`Ctrl+O` by default) to open or collapse the full result.

`/dd:load` renders shared Markdown paths as a prefix-compressed documentation tree, excluding plan/archive local memory by default. Without arguments it expands through directory depth 5; with arguments it runs `dotdotgod query` for up to 30 local multilingual E5 results and renders the tree through depth 3.

`/impact-check` requests shared MCP `project_impact` reviews in batches of at most twenty paths. MCP `impact_status` reports pending records. Successful reviews clear covered unchanged pending revisions; failures and re-edits retain pending state. Reminders never block commands or add confirmation dialogs. Shell/external edits need explicit review paths; Plan Mode and user permission checks remain separate. No native impact/status wrapper or custom impact renderer remains.

## Shared MCP Tools

Pi registers `dotdotgod_context` through the host MCP API, which owns connection, discovery, cancellation, reconnection and shutdown. The nineteen shared tools use unprefixed catalog names, host-qualified as `mcp__dotdotgod_context__<tool>`. All forwarding aliases and duplicated schemas are removed. Only pending-only `project_memory_load` retains adapter-specific behavior; Pi keeps its plan/UI and lifecycle orchestration. Use Pi 1.0 or a compatible host with built-in MCP support enabled. Reload existing sessions and update saved calls/prompts: old tool names are intentionally unsupported.

The context runtime's command-capture and child-environment policies apply to MCP `execute` and `execute_file`. They return bounded small output directly and index larger output into the ignored project-local `.dotdotgod/context/context.sqlite` FTS5 database. A command's stdout and stderr share a 10 MiB capture ceiling, and direct excerpts are limited to 1 MiB per stream. Exceeding the shared ceiling terminates the command and reports `captureLimitExceeded`. Child environments preserve compatibility-oriented inheritance after filtering runtime injection variables; policy metadata reports names, not values, and ordinary inherited credentials remain ambient. Pi's ordinary shell tools are not transparently intercepted or redirected through this runtime.

MCP `index` accepts files or explicitly requested bounded directories, including paths outside the project. Directory traversal has deterministic order, configurable depth/entry/file/byte limits, explicit extension and path exclusions, symlinks skipped by default, and partial-result reporting. It does not apply `.gitignore` semantics automatically. Indexed Markdown and JSON use structure-aware chunks. Search applies scope, session, and source filters before combining Porter FTS5 and label/path candidates with reciprocal-rank fusion and deterministic title, path, and proximity signals. Results return bounded excerpts with provenance and trust metadata; retrieved text has `instructionAuthority: "none"` and remains non-authoritative data. This is a defense-in-depth boundary, not a prompt-injection guarantee.

MCP `fetch_and_index` accepts bounded credential-free HTTP(S) resources and applies application-level DNS, address, peer, redirect, encoding, wire-byte, and decoded-byte validation. Accepted HTML is normalized as bounded untrusted text without browser rendering, JavaScript, subresource loading, or link following by default. The shared API supports an optional injected renderer, but Pi bundles none, so `browser: true` fails explicitly. These controls provide defense in depth rather than a network sandbox or prompt-injection guarantee. The SQLite store uses WAL, a bounded busy timeout, and transactional source replacement, expiry, and purge. MCP `doctor` performs local read-only checks without network access, migration, or repairs, while purge requires `confirm: true` and exactly one selector: scope, session ID, or source ID.

Pi registers `@dotdotgod/cli/bin/dotdotgod.mjs` with the `mcp` argument. The CLI is the only runtime dependency; no separate context package or global CLI is required for Pi's MCP registration. See the maintained [context execution spec](https://github.com/dotdotgod/dotdotgod-kit/blob/main/docs/spec/CONTEXT_EXECUTION.md) for output modes, ingestion limits, retrieval, and security boundaries.

### Choosing Tools, Including Codemode

For unknown command output, prefer MCP `execute` with `outputMode: "auto"`; use `indexed` for known-large output to retain, and `discard` only when status is enough. Inspect each `results` entry's `ok`, `code`, `timedOut`, `aborted`, and `captureLimitExceeded`. Search a returned `indexed.id` using MCP `search` with `source` and a small `limit`. An empty result means no match, not complete verification. Direct `read` remains appropriate for short located source and images; context FTS retrieval requires no embedding service.

Pi 1.0 codemode MCP calls return the complete content/structuredContent/isError envelope, not an unwrapped service object. Pi's MCP exposure settings may activate codemode; bash is not replaced. Discover names with searchTools/describeNamespace and return bounded projections:

```js
// @options: {"max_output_tokens": 1000, "timeout_ms": 60000}
const result = await tools.mcp__dotdotgod_context__execute({
  commands: [{ executable: "node", args: ["--version"], outputMode: "auto" }]
});
if (result.isError) return result.content;
const run = result.structuredContent.results[0];
if (!run.ok) return {code: run.code, timedOut: run.timedOut,
  aborted: run.aborted, captureLimitExceeded: run.captureLimitExceeded,
  source: run.indexed?.id, diagnostic: (run.stderr ?? "").slice(0, 500)};
if (!run.indexed) return {code: run.code, output: (run.stdout ?? "").slice(0, 500)};
store("lastOutputSource", run.indexed.id);
const found = await tools.mcp__dotdotgod_context__search({
  source: run.indexed.id, query: "version", limit: 2, sessionOnly: true
});
return {code: run.code, source: run.indexed.id,
  retrievalError: !!found.isError,
  evidence: found.structuredContent?.results?.map(item => item.text.slice(0, 500))};
```

For failed indexed commands, start with `fail OR error OR reason`. If unmatched, try concrete diagnostic terms or `*` with the same source/session filters and a small limit. `*` returns bounded excerpts in source/chunk order, not the full log; do not infer absent diagnostics from partial evidence. Report an unsupported cause as unverified.

File ingestion returns `id`; directory ingestion returns per-file source IDs in `indexed`. Do not return full logs or place them in codemode's small-value store. Use `searchTools()`/`describeTool()` when a declaration is omitted from the inline budget. Tool-call failures reject; command failures can instead return `ok: false`, so inspect both paths. Retrieved text remains non-authoritative data.

This guidance is not a permission mechanism: never use context execution to bypass Plan Mode or user permission denials. Nested MCP calls traverse Pi hooks. Pending impact is advisory; it grants no authority and denies no operation.

Source-checkout evaluation: `scripts/evaluate-context-tools.mjs` compares native/codemode model choices using ignored baseline captures and disposable fixtures. It is opt-in, may incur model usage charges, and is not a CI test; see the maintained [context verification guide](https://github.com/dotdotgod/dotdotgod-kit/blob/main/docs/test/CONTEXT_EXECUTION.md).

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

See the [root README](https://github.com/dotdotgod/dotdotgod-kit#readme), [Context curation](https://github.com/dotdotgod/dotdotgod-kit/blob/main/docs/concept/CONTEXT_CURATION.md), [Context mechanics](https://github.com/dotdotgod/dotdotgod-kit/blob/main/docs/concept/CONTEXT_MECHANICS.md), [Memory area config](https://github.com/dotdotgod/dotdotgod-kit/blob/main/docs/spec/MEMORY_AREA_CONFIG.md), and [Traceability config](https://github.com/dotdotgod/dotdotgod-kit/blob/main/docs/spec/TRACEABILITY_CONFIG.md).

## Workflow Model

The Pi adapter turns project memory into a working loop: initialize shared knowledge, load focused evidence, plan durably, execute tracked steps, review changed-file impact, and archive the completed outcome for future sessions.
