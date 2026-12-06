# Plan Mode Extension

A customized planning mode for Pi. Planning permits host-allowed reads without approval and writes only to active plan Markdown.

## Changes

- `pi --dd-plan` starts Pi with dotdotgod Plan Mode enabled without claiming the generic `--plan` flag.
- `/dd:plan <request>` enables Plan Mode if needed and queues the request as the first or next planning turn with explicit follow-up delivery; `/dd:plan <docs/plan/<task>/README.md>` immediately presents that exact active saved plan when idle without replacing prior approved progress or debt; `/dd:plan` without args still toggles.
- `execution-evidence.ts` parses contracts, normalizes receipts, and evaluates the gate. `controllers/execution-evidence.ts` owns the branch ledger and run state; `presentation.ts` formats status and notices. Shared MCP owns impact review, with records separate from plan snapshots.
- The planning-only `present_plan` tool presents a finished chat proposal (`chat`), an exact active README (`saved`), or the last actually offered plan or proposal (`previous`). A deliberately presented chat proposal can be plain prose; ordinary prose, investigations and draft/file edits alone do not open review.
- Plan mode can use `pi-web-access` tools when installed:
  - `web_search`
  - `code_search`
  - `fetch_content`
  - `get_search_content`
- The planning prompt stays generic across project types.
- Plan Mode answers read questions directly. For a recognized review request without a clear target, the planning assistant picks a descriptive kebab-case slug for a new README, using a new slug or a short suffix such as `-2` on collision. Pi never overwrites an existing destination, locks the chosen path for retries, and binds follow-up edits after reporting the saved path. No picker, presentation, or implementation occurs in that authoring turn.
- The mode-neutral project-memory extension keeps `project_memory_load` available in initialized, unloaded branches in ordinary or Plan Mode. Default `manual` gives no automatic guidance; opt-in `advisory` gives a hidden hint and `always` gives a one-time forced-load prompt. It calls MCP `project_load` with the configured documentation summary exclusions (an explicit `[]` clears them), while retaining compact UI and exactly-once completion. `/dd:load` uses a shared-only map and prepared-only query. Plan Mode itself owns only planning-specific context shaping. Its first planning request refreshes bounded advisory impact/reference context without automatic project-wide validation. Compaction remains owned by Pi and its settings.
- Active plan tasks are managed as kebab-case directories under `docs/plan/<task-slug>/` for projects initialized with `project-initializer`.
- Under `docs/`, all directories use kebab-case and all markdown file names use UPPER_SNAKE_CASE, including `README.md`.
- Interactive Plan Mode checks the active plan README for unresolved `Discussion Queue` items before execution review. If queued user-discussion items remain, Pi opens the Plan Decision Wizard first and suppresses final execution review until the queue is resolved or the user returns to planning.
- The Plan Decision Wizard shows one question at a time with options and Other / custom answer. Back/Next preserves local drafts; an editable summary confirms all answers in one batch, without agent turns between questions. Cancel discards drafts. Required deferred decisions still block review. The agent records confirmed answers and updates the plan before separate execution approval; new questions reopen the wizard. Custom-UI fallback follows the same sequential/batch flow.
- Final review of saved plans and chat proposals offers **Execute** and **Keep chatting** in TUI and RPC/native UI. Keep chatting or dismissing (Esc in TUI) returns to restricted planning without sending a message; request revisions in ordinary chat. The TUI has a scrollable preview and action bar; RPC/native fallback pages through the full chat proposal before offering the two choices. Chat with unresolved decisions needs a saved README for the wizard.
- Extension-generated planning, discussion-queue and execution-handoff user messages are sent with explicit `deliverAs: "followUp"` delivery so hook-time messages queue safely while the agent is active.
- Idle Plan Mode chat uses the configured `decision` model in `model` mode, or Pi’s active model in `advisory`/`always`, to recognize requests such as “run this plan,” “실행하자,” or a contextual “응.” Default `manual` disables automatic classification, not explicit plan presentation or review. A failed provider is not retried and does not itself open review. A recognized review request can reopen the last offer directly. With classification disabled, inconclusive, or unavailable, ask the planning assistant to re-present it in ordinary chat, even after an advisory reply. Both paths revalidate the retained source without substituting another target.
- When the latest planning request contains explicit `[[...]]` refs, Plan Mode adds bounded `dotdotgod expand` results to planning context before broad search.
- When the request contains high-signal natural refs such as `PLAN_MODE`, path-like mentions, or quoted doc names, Plan Mode may add bounded `dotdotgod expand --fuzzy` results before broad search; fuzzy low-signal suppression follows the resolved dotdotgod CLI config.
- Completed saved task directories should be moved to `docs/archive/plan/<task-slug>/` after execution and verification.
- Plans are encouraged to include target files, risks, verification steps, and an executable graph-impact refinement step before source changes.
- Successful observed edit/write results create session-local pending impact records. MCP success clears covered unchanged revisions; failure, cancellation and concurrent re-edits retain pending. Reminders never block tests, builds, commits or publishing. Shell/external changes need explicit review paths.

## Commands

- `pi --dd-plan` - Start Pi with dotdotgod Plan Mode enabled
- `/dd:plan` - Toggle plan mode
- `/dd:plan <request>` - Enable Plan Mode if needed and send `<request>` as a planning request without toggling off an active Plan Mode session
- `/dd:plan <saved-README-path>` - Immediately present that exact active plan when idle
- `/impact-check` - Request shared MCP impact review of pending and git-changed source/config paths in batches of twenty
- `Ctrl+Alt+P` - Toggle plan mode

## Usage

1. Enable plan mode with `/dd:plan`, run `/dd:plan <request>` to enable Plan Mode and send the first planning request in one command, or run `/dd:plan docs/plan/<task>/README.md` to load an existing plan.
2. Ask the agent to analyze the task and create a plan.
3. For planning work, save `<active-plan-directory>/<task-slug>/README.md` (default `docs/plan/<task-slug>/README.md`) with overview, scope, status and supporting file links. Report its path.
4. Use runnable checks in `## Verification` in either source. Plain prose has no tracked steps or explicit checks; source edits still require passing substantive verification.
5. Plan Mode refreshes focused advisory context; run explicit documentation validation when the work requires it.
6. If the plan contains unresolved `Discussion Queue` items, answer them in the decision wizard: `↑`/`↓` or Tab selects a control, Enter applies it, `←`/`→` goes Back/Next, and PgUp/PgDn scrolls long text. Other opens the native multiline editor. Review/edit all answers and choose Confirm answers, or Esc/Cancel to return to planning without submission.
7. When a target has no open decisions, review its preview and choose Execute once to start implementation or Keep chatting to continue planning.
8. Write concrete numbered steps in `Plan:`. Extraction preserves verbs and concise multilingual steps, including inline-code wording; it ignores fenced examples and structural placeholders.
9. A recognized proceed request may open review for a clear target or start a fresh plan if no target is clear. To revisit a dismissed offer, ask to see the choice again in ordinary chat. Only Execute in a fresh interactive review grants execution authority.
10. During execution, the agent must mark every completed step in the same response with `[DONE:n]` tags.
11. Before source changes for implementation tasks, run the plan's `dotdotgod graph impact` refinement step and update target files, risks, or verification if needed.
12. After source/config edits, run `/impact-check` or MCP `project_impact` and review related docs/tests/files before broad verification or commit. Pending reminders are advisory, not command gates.
13. Run the approved `## Verification` checks after edits. `dotdotgod validate` checks docs/project memory, not code or feature behavior. Use `## Re-plan If` for invalidating conditions.
14. Archive the completed task directory only for a saved plan, not for a chat proposal.

## Verified Settlement

Execute rechecks saved paths and bytes or the chat entry and digest. Missing or changed chat sources, compaction, and headless startup or branch restore recover to restricted planning. A validated headless chat identity retains debt only. `[DONE:n]` is progress, not proof. After an execution turn, `agent_before_settle` can continue at most 10 times per run. `[BLOCKED]` pauses; `[REPLAN]` or four consecutive failures of the same confirmed check return to planning. Non-aborted `agent_settled` persists completion before clearing state. See the [execution contract](../../../../docs/spec/plan-mode/EXECUTION_VERIFICATION.md).

## Plan Mode Restrictions

Allowed:

- File/code reading: `read`, `grep`, `find`, `ls`
- Active plan Markdown under `<documentation.root>/plan/<task-slug>/`: `edit`, `write`
- Directory names under `docs/` must be kebab-case; markdown file names must be UPPER_SNAKE_CASE.md
- Read-only bash commands: `rg`, `git status`, `git diff`, `yarn info`, `npm view`, etc.
- Persistent impact widgets are disabled. Read-only MCP `impact_status` exposes bounded session records without reviewing or clearing them. Reminders remain advisory; planning/user permission checks remain independent.
- MCP `project_impact` reviews up to twenty paths per call. Successful reviews clear only covered unchanged revisions. No native impact/status wrapper or custom ten-line impact renderer remains; inspect the MCP envelope and host-rendered output.
- Web/document research: `web_search`, `code_search`, `fetch_content`, `get_search_content`

Blocked:

- Source/config or non-plan writes; no path exceptions or grant prompts
- Shell rm, mv, cp, mkdir and touch at any location, including plan/archive housekeeping
- `git add`, `git commit`, `git push`, `git reset`, etc.
- `npm install`, `yarn add`, `pnpm add`, etc.
- `sudo`, `kill`, editor launches, etc.
