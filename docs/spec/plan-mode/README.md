# Plan Mode

## Purpose

`plan-mode` is a Pi extension that provides a safe planning workflow before source changes. It allows host-permitted reads without a Plan Mode prompt, writes only to active plan Markdown, and tracks plan steps after explicit execution approval.

## Commands and Shortcut Summary

This README is a navigation and authoring guide. Detailed behavior contracts live in the traced non-README files listed below.

- `pi --dd-plan`: start Pi with dotdotgod Plan Mode enabled. The extension does not register the generic `--plan` flag.
- `/dd:plan`: toggle plan mode when no request text is provided.
- `/dd:plan <request>`: enable Plan Mode if needed and send `<request>` as the first or next planning request without toggling Plan Mode off.
- `/dd:plan <saved-README-path>`: present the exact active README for review immediately when idle. If another attempt was approved, selecting a candidate does not replace the approved plan, progress, or debt until Execute commits.
- `/impact-check`: request shared MCP impact review of pending and git-changed source/config paths, in batches of at most twenty. Pending is advisory, not an execution gate.
- `mcp__dotdotgod_context__project_impact`: shared MCP tool for changed-file impact review; no native impact/status wrapper is registered.
- `Ctrl+Alt+P`: toggle plan mode.

Pi has no built-in plan mode; this package provides the workflow as an extension.

## Domain Map

- [`DECISION_WIZARD.md`](DECISION_WIZARD.md): sequential decision questions, draft answers, batch confirmation, compatibility, fallback, and stale-result safety.

- [`TOOL_POLICY.md`](TOOL_POLICY.md): allowed planning work and command boundaries.
- [`WORKFLOW.md`](WORKFLOW.md): advisory context shaping, plan review, todo extraction, execution, and pending impact checks.
- [`EXECUTION_VERIFICATION.md`](EXECUTION_VERIFICATION.md): plan checks, evidence, settlement, status, and branch recovery.
- [`DEBUG_AND_ARCHIVE.md`](DEBUG_AND_ARCHIVE.md): debug metrics, archive policy, and traceability.
- [`../PLAN_MODE_TOOL_SETTINGS.md`](../PLAN_MODE_TOOL_SETTINGS.md): optional extra tool settings for Plan Mode.

## Planning Context

The first planning turn uses full instructions and refreshes advisory impact and references without auto-validation; later turns use a compact reminder. Pi owns compaction. Independent scheduling keeps a pending `project_memory_load` tool available. A non-empty focus uses a query plus depth-three map; empty focus uses a depth-five map. Before presenting a saved plan, investigate verifiable facts in the code, docs, callers, and impact review. Reserve the Discussion Queue for product, UX, or policy decisions the user owns.

A finished plan or chat proposal can be [presented without a command](WORKFLOW.md#plan-review-choice). Ask in ordinary chat to revisit the last offer, even after an advisory reply. Recognized review intent can reopen it directly; otherwise the planning assistant can re-present it without the intent classifier. Read questions and advisory prose do not open review or create plans. A recognized review request without a clear target saves one new plan and binds follow-up edits to it. For a valid saved plan, unresolved or new questions reopen the wizard until resolved. Selecting another plan only makes it a candidate if a prior attempt is approved. Confirmed decision answers and Execute use explicit follow-up delivery. Keep chatting or dismissing final review does not send a turn. `dotdotgod validate` checks docs, not code or feature behavior.

## Plan File Shape

Active work should use this shape:

```text
docs/plan/<task-slug>/README.md
```

Supporting files may live in the same task directory as UPPER_SNAKE_CASE markdown files, for example `RESEARCH_NOTES.md`, `PROGRESS.md`, `DECISIONS.md`, or `VERIFY.md`.


Saved plans should include scope/status, target files and rationale, `Plan:` steps, `## Verification` with runnable required checks and expected outcomes, `## Re-plan If` with concrete invalidating conditions, and archive housekeeping. An explicitly offered chat proposal can still be reviewed; planning requests normally produce a plan document. Add [pre-approval evidence](WORKFLOW.md#pre-approval-evidence) only for material claims.

Long-running tasks may keep progress, decision, and verification details as concise sections in the task README or in optional indexed support files. Small tasks should stay in a single README unless separate files improve resume quality.

## Writing Pre-Approval Evidence

Use `## Evidence` only when a claim, if wrong, would change scope, safety, compatibility, or verification. File-free checklists and plans without material claims need no N/A stub.

- Use a unique case-insensitive ID and one line per claim: `- E1 [Confirmed] <claim> | source: <rev:repo-relative-path:symbol-or-lines> | affects: <step/check>`. `Ruled out` also needs a source. Rejecting one claim does not prove another.
- Use `Unverified` with `gap:` instead of requiring a source. Say what is missing or stale, what would change, and how to check it. Every row names affected steps or checks; `next:`, `note:`, and `recheck:` are optional.
- Keep rows outside code fences. The next heading ends the section. Pi reads the first Evidence section, skips malformed rows (including duplicate IDs and control characters), ignores fenced content, and keeps at most 50 valid rows. Legacy `Unverified blocking` rows are treated as `Unverified`.
- Do not invent citations or include raw logs, secrets, or machine-local paths. User decisions are not technical proof, and these rows are not post-edit verification or execution progress.
- If splitting helps, note writable ownership, shared API dependencies, and per-step checks. For a pivotal independent re-check, start from the original question, reopen original sources, and report conflicts or failed access. A solo reread is not independent; Pi does not launch another agent automatically.

The TUI preview and RPC/native selector show prioritized claims, sources or gaps, affected work, and overflow counts. The summary is advisory and never disables Execute. Pi checks syntax without opening citations or persisting the rows. See [review policy](WORKFLOW.md#pre-approval-evidence) for how Pi handles uncertainty before Execute.
