# Extension Architecture

## Package Shape

`@dotdotgod/pi` is a Pi package that exposes resources through the `pi` manifest in `package.json`.

```json
{
  "pi": {
    "skills": ["./skills"],
    "extensions": ["./extensions"],
    "prompts": []
  }
}
```

Pi core packages are peer dependencies and are not bundled into the tarball. `@dotdotgod/cli` is the sole runtime dependency; npm/Pi installs resolve it from the declared version rather than embedding another runtime.

## Package Distribution Metadata

The npm package is published as `@dotdotgod/pi`.

Distribution metadata:

- `publishConfig.access` is `public`.
- `pack:dry-run` runs `pnpm pack --dry-run --json`.
- Keywords cover Pi packages, agent memory, documentation, skills, extensions, Plan Mode, and project/context loading.
- Tarballs contain dotdotgod-owned `skills/`, `extensions/`, package metadata, and license files; runtime dependency bodies are installed by the package manager from declared dependencies.
- Pi peer dependencies remain unbundled and are resolved by the host Pi installation.
- `@dotdotgod/cli` is a package dependency used by Pi extensions as a source-checkout, package-local, then global CLI fallback chain.
- Pi resolves `@dotdotgod/cli/bin/dotdotgod.mjs` with the `mcp` argument through the host MCP API, without forwarding aliases or duplicate schemas. Extensions import `@dotdotgod/cli/decision`, `/impact`, and `/memory/config` for in-process policy/state. See [CLI exports](../../packages/cli/README.md#package-exports).
- Subagent tools, skills, prompts, and agent definitions are not supplied by this adapter.


## Resource Responsibilities

### Generated vs Hand-Authored Resources

Common workflow text lives in `packages/cli/assets/workflows/`. Host installers render their workflow resources from the CLI assets. `scripts/generate-adapters.mjs` synchronizes initializer resources into Pi and generates the optional `document-clarify` skill; run `pnpm run generate` and `pnpm run verify:generated` after edits.

Pi runtime code under `packages/pi/extensions/**` is hand-authored and owns command registration, state, tool policy, and TUI/runtime behavior. Checked-in generated resources are package artifacts for local installs and npm tarballs; do not edit them directly except when intentionally repairing generator output. See [`CROSS_AGENT_ARCHITECTURE.md`](CROSS_AGENT_ARCHITECTURE.md) for cross-adapter ownership.

### `project-initializer` Skill

The initializer skill describes a safe setup workflow and delegates deterministic file creation to a bundled POSIX shell script.

The script owns template-specific scaffold generation, overwrite policy, and dry-run reporting.

### Standalone `document-clarify` Skill

The CLI distributes `document-clarify` and `ddg-planning` as opt-in skills; the Pi package does not bundle them. `dotdotgod adapter install pi --with-skills` manages only those skills, not the Pi extensions. No Plan Clarifier subagent is supplied. See [migration](../spec/ADAPTER_MIGRATION.md).


### `plan-mode` Extension

`plan-mode` owns runtime planning behavior:

- Entry points: `pi --dd-plan` at startup, `/dd:plan`, `/dd:plan <request>`, and `Ctrl+Alt+P`; the namespaced startup flag avoids collisions with extensions that own `--plan`.
- Runtime state: one authoritative `off`/`planning`/`reviewing`/`executing` lifecycle plus subordinate internal todos, active plan README, touched plan/archive paths, latest planning request including pending inline `/dd:plan <request>` delivery, advisory/execution request framing, and pending source/config impact-check records. Lifecycle-derived capabilities alone select mutation restrictions, Plan Mode-owned tools, hidden prompts, and status; todo and UI state do not independently select permissions. It contains no automatic project-memory load state or load-prompt classification.
- Context shaping: first-request bounded advisory graph impact and reference expansion when the CLI is available, without automatic project-wide validation. Compaction remains owned by Pi and its settings. Mode-neutral automatic project-memory prompt scheduling and loading are owned separately and apply equally to Plan Mode and ordinary mode.
- Impact-check integration: shared MCP compact graph reviews, durable advisory pending revisions after observed edits, bounded status/reminders, and failure/re-edit retention. Impact pending does not block commands; Plan Mode safety remains independent.
- UX: queue-first Plan Decision Wizard with sequential questions, local Back/Next drafts, native custom text entry, and editable batch confirmation; then separate saved-plan Execute / Keep chatting review only after the agent records answers and the durable queue clears. Finished presentations, exact-path requests, and optional input intent routing share the same review gates. The planning-only `present_plan` signal distinguishes a new chat proposal, an exact saved README, and reopening the last actual offer. The offered identity is separate from pending presentation and execution authority: ordinary advisory turns do not replace it, and reopening validates it afresh. Plan Mode suppresses review for generator-authored or actively generating plans, but it does not run generator stage validation. Generator status overlays restore the underlying Plan Mode status when cleared.
- Verified execution: `execution-evidence.ts` parses contracts, normalizes receipts, and evaluates the settle gate; `controllers/execution-evidence.ts` owns the branch ledger and run state; `presentation.ts` formats one safe summary for the UI. `ExecutionFlowController` stages continuation or completion in `agent_before_settle` and commits completion persist-first in non-aborted `agent_settled`. Re-planning restricts tools before awaiting child revocation. See [execution verification](../spec/plan-mode/EXECUTION_VERIFICATION.md).
- Prompt ownership: first-turn safety/workflow prompt, compact reminder, per-request framing, active tool list, impact-plan refinement and project validation guidance, discussion-queue follow-ups that update durable plan markdown.

Plan mode injects runtime instructions because project docs can be edited by users. The prompt should stay generic and must not contain app-specific stack assumptions.

### Context Metrics Debug Utilities

The Pi adapter includes opt-in context metrics debug helpers used by `load-project` and `plan-mode`.

- `--dd-context-debug` enables local JSONL event recording.
- `--dd-context-debug-output <path>` sets the output file path.
- Default output is under `docs/archive/report/context-metrics/`, which is ignored by git.
- Events record timestamps, git state, `ctx.getContextUsage()` when available, `/dd:load` prompt metrics, Plan Mode state changes.

The debug path is for measurement and investigation only; normal package behavior remains unchanged unless the flag is enabled.

### Global Project-Memory Extension

The mode-neutral `project-memory` extension owns automatic project-memory assessment and focused loading:

- one assessment per reachable active-branch state in ordinary mode or Plan Mode
- active-branch restoration, recent-load lookup, and bounded transcript traversal so abandoned siblings cannot affect the current branch
- baseline-marker detection from bounded active-branch transcript evidence, so startup `contextFiles` alone do not suppress the focused Load that earlier Plan Mode sessions requested
- active-branch persistence of automatic assessment, pending-load, and hidden-instruction delivery state without copying the original request into extension state
- pass-through `input` handling that leaves the user's text and images unchanged, followed by a persistent `before_agent_start` custom instruction with `display: false` for model-only guidance
- pending-only availability of `project_memory_load` in the current agent loop, with hidden-instruction delivery recorded when `before_agent_start` schedules the message so the model's immediate tool call is accepted without a session-branch visibility race
- compact focused Load/query output, completion recording, retryable delivery failure, and duplicate prevention

A small pure active-tool composition helper is the boundary between project-memory ownership and Plan Mode transitions. Each owner replaces only its own tools, preserving the pending load tool and third-party active tools without a shared mutable registry or callback-order dependency.

### `load-project` Extension

`load-project` owns explicit runtime project-memory loading:

- `/load` compatibility full-load command
- `/dd:load` namespaced full-load command
- structural explicit-load input marking, stripped by the global project-memory handler to bypass automatic transformation
- shared `dotdotgod map --json` invocation through the source/package/global CLI resolver for configured Markdown discovery and prefix-compressed tree rendering
- depth 5 maps without focus and depth 3 maps with focus, preserving all direct boundary files and named per-child summaries below the boundary
- bounded local discovery/rendering fallback only when CLI execution is unavailable
- local `dotdotgod query --prepared-only` invocation for up to 30 focused results; `--` preserves flag-like focus text
- lightweight detection of baseline memory files and narrative loader prompt generation
- command-conflict guidance for `/load`

The CLI owns map/query/graph behavior. Explicit full-load commands retain CLI helpers; automatic load forwards service calls to MCP and retains its pending-only lifecycle and compact narrative. The shared service consumes the configured map and optional query, falling back to a filesystem map when unavailable. Neither Load path includes graph statistics.

## Prompt Layer

Extension prompts act as runtime safety and workflow layers.

They may repeat a small amount of `AGENTS.md` workflow guidance because project docs are user-editable and may be missing or customized.

Plan Mode prompts must match runtime permissions: source/code/config mutation is forbidden, plan/archive markdown updates are allowed, and optional external tools appear only when active.

Prompt content should:

- enforce runtime restrictions where needed
- point the agent to `AGENTS.md`, `docs/README.md`, and relevant docs indexes
- stay generic across project types
- avoid project-specific stack or folder assumptions

## State and Persistence

`plan-mode` persists custom session entries for its authoritative lifecycle state, todos, review-prompt eligibility, prompt tier, active plan path, touched plan/archive paths, latest planning request, pending inline planning request delivery, one-time advisory-context state, pending impact-check files, and recent completed impact-check records. Restored lifecycle snapshots are normalized before Plan Mode-owned tools and status are synchronized; `off` and `executing` never restore planning-only active tools. The global project-memory extension separately persists automatic assessment, hidden-instruction delivery, and pending-load state and restores only the latest state reachable from `ctx.sessionManager.getBranch()`. Discussion-queue state is read from the active plan artifact instead of a sidecar or opaque session object. `decision-wizard.ts` owns ephemeral draft state and batch answer data; `components/decision-wizard.ts` owns keyboard navigation and wrapping/scrolling; `controllers/decision-wizard.ts` owns native editor dialogs, equivalent sequential fallback, and saved-plan snapshot checks. Only final confirmation returns a batch to the agent follow-up, which updates durable markdown. Cancel discards drafts; lifecycle generations, shutdown/branch invalidation, active-plan checks, and exact markdown snapshots reject stale results. The independent execution review also rejects changed plan snapshots.


## Related Behavior and Verification

- Behavior specs: [`docs/spec/PLAN_MODE.md`](../spec/PLAN_MODE.md), [`docs/spec/plan-mode/README.md`](../spec/plan-mode/README.md), [`docs/spec/LOAD_PROJECT.md`](../spec/LOAD_PROJECT.md), and [`docs/spec/CROSS_AGENT_SUPPORT.md`](../spec/CROSS_AGENT_SUPPORT.md).
- Verification docs: [`docs/test/README.md`](../test/README.md), [`docs/test/manual-smoke/PI_ADAPTER.md`](../test/manual-smoke/PI_ADAPTER.md), and [`docs/test/manual-smoke/CROSS_AGENT_ADAPTERS.md`](../test/manual-smoke/CROSS_AGENT_ADAPTERS.md).

## Search Architecture

Load navigation uses the configured documentation map. The shared Load service validates the docs root before map discovery. Focused Load uses the CLI's prepared-only policy: it reads existing outlines, matches committed `.dotdotgod/vectors/snapshots.json` rows to current chunks, and embeds only the focus when that snapshot is ready. It neither refreshes indexes nor waits for writers. The flat exact-scan index is derived routing data, not project truth or part of the deterministic relationship graph.

Potential future additions include explicit search/status commands, graph-entity search, or an LLM-callable search tool. They should reuse the current query contract only when the behavior is stable rather than adding speculative provider or index abstractions.

The initializer should remain a conservative scaffold generator.
