# Pi Adapter Smoke Tests

## Install And Load

Install locally:

```bash
pi install /path/to/dotdotgod/packages/pi
```

Load aliases:

```text
/load
/dd:load
```

`/dd:load` without args must produce a compressed depth-5 map without query results or automatic compact wrapping. `/dd:load project memory` uses depth 3 plus at most 30 Markdown results. Plan/archive bodies stay excluded; README maps remain routing entrypoints. Remove global CLI from `PATH`: package-local CLI must precede README-only fallback.

## Packaged CLI

1. Install `@dotdotgod/pi` into a clean Pi package environment without separately installing `@dotdotgod/cli`.
2. Confirm `/dd:load` can run `dotdotgod query` for focused loads and Plan Mode context shaping can run validation and graph-impact commands through the package-local CLI dependency when no global CLI is on `PATH`.
3. Confirm no custom manager tool or `/dd:plan-child` command is registered; managed children use existing native `bash` hc commands.

## Plan Mode

Check `pi --help`: dotdotgod adds `--dd-plan`, not `--plan`. `pi --dd-plan` starts planning. With plannotator installed, its `--plan` coexists without conflicts; preserve both extensions' startup behavior.

1. Run `/dd:plan`.
2. Ask the agent to write or update `docs/plan/<task-slug>/README.md`.
3. From normal mode, run `/dd:plan add inline request support` and confirm Plan Mode is enabled before the request is handled.
4. While still in Plan Mode, run `/dd:plan refine this plan`. Confirm draft writes do not open a chooser or review, even with existing active plans. Ask for a finished presentation from an inline request as well as from ordinary chat; both can offer the choice.
5. Confirm `/dd:plan` without args and `Ctrl+Alt+P` still toggle. Confirm `/plan`, `/todos`, and any dedicated execution-review command are absent from discovery and are not compatibility aliases. Classifier failure and execution recovery must not suggest a removed command.
6. With no unresolved `Discussion Queue`, confirm full-page saved-plan review precedes execution. Test scrolling, action navigation (`←`/`→`, `Tab`, `Enter`), `e` (Execute), `k` (Keep chatting), `Esc` (dismiss), and iTerm2 wheel behavior.
7. Run the [Plan Decision Wizard smoke tests](PLAN_DECISION_WIZARD.md): sequential choices/custom answers, Back/Next drafts, editable batch summary, native editor IME/paste, and cancellation.
8. Confirm exactly one batch follow-up updates the plan before separate execution approval. New unresolved questions reopen the wizard; required deferred items remain blocking.
9. Verify equivalent fallback, noninteractive safety, duplicate IDs, and stale-result rejection using the focused wizard smoke tests.
12. While active plans exist, ask to start designing (`설계부터 진행하자`). Expect no review chooser. Interrupt a staged presentation before its final reply; expect no offer.
15. For saved and chat targets, confirm TUI and RPC/native final review offers only Execute and Keep chatting (chat paging still has navigation). Choose Keep chatting or dismiss; confirm tools stay restricted, no follow-up is sent, and review does not reappear on its own. Reopen the review and select Execute once; expect exactly one execution handoff without another confirmation.
16. Resize narrow/short terminals with long Korean content. Wizard wrapping, PgUp/PgDn and all keyboard actions must work; saved-plan review still scrolls and supports both final choices.
17. Explain an investigation, ask a clarifying question, write a draft README or edit a support file without presenting it. Expect zero execution offers or handoffs, even with active plans on disk.
18. Confirm no persistent `[plan-todo-list]` widget or dedicated todo command appears; extracted todo state remains available to review and execution flows.
19. Verify external cwd reads; default-root Markdown writes succeed, while extra eligible targets require exact once/session approval. Check deny precedence and symlink escape rejection. Shell moves/deletions require execution mode everywhere.
20. Block source/config, host instruction Markdown and implementation writes; these are trusted workflow guards, not an OS sandbox.
21. Confirm high context usage does not cause Plan Mode to request compaction; Pi's own compaction settings remain unchanged.
22. Submit request B immediately after request A; confirm advisory context uses B without a synthetic compaction-resume message or replay of A. Restore an old compaction snapshot and confirm planning is not blocked.
23. With the CLI available, confirm first-turn context shaping adds bounded graph impact and reference expansion without running validate; without the CLI, Plan Mode continues.
24. Confirm bounded dotdotgod context/status commands are allowed. Unknown simple inspection commands offer deny/once/session; cancellation/headless denies. `init`, `config init`, chaining, redirects, pipes, substitutions and package-runner wrappers remain blocked.
25. Automatic load preserves initial text/images and injects only hidden `project-memory-context` (`display: false`), not user markers. After scheduling, `project_memory_load` succeeds with focused context; planning resumes once. Empty focus uses depth five. Plan Mode owns no load framing/classification.
26. Confirm later planning turns do not automatically repeat the one-shot planning advisory context refresh; global project-memory assessment remains independently owned.
27. Confirm first-turn and later-turn hidden prompts use full and compact forms respectively while source/config mutation stays blocked.
28. Confirm `pi --dd-plan --plan-extra-tools ctx_search,ctx_execute_file` adds only installed tools and renders the resolved tool list.
29. Choose Execute with and without extracted todos; confirm normal tools, execution guidance, and one handoff. Force a checkpoint write failure; expect restricted tools and no handoff.
30. With extracted todos, confirm execution context includes the active plan path.
31. With classification enabled, reopen a dismissed offer via recognized review intent; expect the same target without a planning turn. Verify named targets are exact and ambiguity opens a picker. Picker cancellation, missing names, and unrelated chat open no final offer.
32. In TUI and interactive RPC, test with `decision.mode: "manual"` and with a failing classifier. Present an active README and a plain-prose chat proposal without a command. Dismiss each, get an advisory reply, then ask in chat to see the choice again. Expect the same offer, not the later reply. Delete/change the README, drop the chat entry, or change branch/mode before reopening: expect no stale offer, substitute, or execution. Idle `/dd:plan <saved-README-path>` presents the exact active README without a model turn; missing or escaping paths do not substitute.
33. Confirm advisory questions remain lightweight and implementation-looking requests become durable plans first.
34. Start without baseline docs in ordinary mode and `pi --dd-plan`. Confirm global state persists, the initial input remains unchanged, the read-only load tool is lifecycle-gated to the hidden instruction, and the original task resumes once.
35. Plans require `dotdotgod graph impact` for intended files before source edits.

## Policy and Child Acceptance

Not live-run evidence; record hc/Pi results. Follow [policy settings](../../spec/PLAN_MODE_TOOL_SETTINGS.md) and [tool policy](../../spec/plan-mode/TOOL_POLICY.md).

1. No `/dd:plan-policy`, `/dd:plan-child` or general policy editor. Eligible command approval supports five scopes; existing `planMode` config remains manually edited. In-context activation binds its exact project revision separately from individual grants. Reject stale approvals; preserve unrelated settings. Invalid config blocks commands/writes, not reads.
2. Verify once consumption, session reuse, policy/root/environment/executable invalidation including A/B/A; explicit env/non-default shell once-only. Denied MCP batch runs nothing; context changes during later prompts invalidate earlier entries. Test unknown/nested tool guards.
3. `pi --dd-plan` overrides restored off/executing state. Through native `bash`, run `hc run --bg pi --dd-plan [task]` with and without a task. Require user approval, audited explicit plugin and authenticated readiness BEFORE task delivery. Missing/failed plugin, forged readiness or timeout: no task, scoped cleanup.
4. `hc send/wait/get/read/interrupt/kill/rm` require owned IDs; reject unrelated IDs. `hc ls` uses generic approval, not adoption. Parent narrowing/context change/reload/disconnect cancels pending calls and later delivery. Matching persistent rules work; environment mismatch stays unavailable. No inherited once/session grants or further delegation; permitted Markdown works.
5. Observe cleanup failures visibly. In-flight cancellation is best effort, not rollback/sandboxing. Ordinary plugin-less Pi is valid but unrestricted; readiness protects managed delivery, not all external input.
6. MCP `execute`/`execute_file` stateful hc must deny with native `bash` guidance; mixed batches run nothing. Ordinary safe reads remain unchanged.
7. Remote/templates/custom launch flags must report route scope limits, not universal hc restrictions. Record actual results, not assumed acceptance.

## Remembered Command Acceptance

Use isolated projects/user home. Verify five eligible scopes, restart/two-project matching, script/interpreter changes, deny/stale/batch/save failures, child isolation, native and user_bash admission, revocation and readable keyboard previews. Follow [policy settings](../../spec/PLAN_MODE_TOOL_SETTINGS.md); report actual host results separately from units.

## Pending Impact Checks

Follow [PI_IMPACT.md](PI_IMPACT.md) for pending-path, review and clearing scenarios.
