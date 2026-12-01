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
19. Read an external screenshot in TUI and headless sessions. Expect a read result (or a real read error), no approval prompt, and no plan. Write to the active plan task directory; reject a non-plan Markdown path, a symlink escape and external writes without an exception prompt.
20. Block source/config, host instruction Markdown and implementation writes; these are trusted workflow guards, not an OS sandbox.
21. Confirm high context usage does not cause Plan Mode to request compaction; Pi's own compaction settings remain unchanged.
22. Submit request B immediately after request A; confirm advisory context uses B without a synthetic compaction-resume message or replay of A. Restore an old compaction snapshot and confirm planning is not blocked.
23. With the CLI available, confirm first-turn context shaping adds bounded graph impact and reference expansion without running validate; without the CLI, Plan Mode continues.
24. Confirm installed context tools and verified shell reads are allowed without prompting. Unknown commands and project CLI code are denied without grants. `init`, `config init`, chaining, redirects, pipes, substitutions and package-runner wrappers remain blocked.
25. Default `manual` gives no automatic hint. With explicit `advisory`, confirm a hidden, non-forcing `project-memory-context` hint (`display: false`); with explicit `always`, confirm the one-time forced-load prompt. All preserve initial text/images. Ask Pi to use `project_memory_load`: focused context succeeds and planning resumes once; empty focus uses depth five. Plan Mode owns no load framing/classification.
26. Confirm later planning turns do not automatically repeat the one-shot planning advisory context refresh; global project-memory assessment remains independently owned.
27. Confirm first-turn and later-turn hidden prompts use full and compact forms respectively while source/config mutation stays blocked.
28. Confirm `pi --dd-plan --plan-extra-tools ctx_search,ctx_execute_file` adds only installed tools and renders the resolved tool list.
29. Choose Execute with and without extracted todos; confirm normal tools, execution guidance, and one handoff. Force a checkpoint write failure; expect restricted tools and no handoff.
30. With extracted todos, confirm execution context includes the active plan path.
31. With classification enabled via explicit `advisory`, `always`, or `model`, reopen a dismissed offer and confirm exact named targets still work. With two plausible plans but no clear target, request review in TUI and headless mode. Expect one new README with a descriptive kebab-case slug, the reported path, and no chooser, review presentation, or implementation. Try an occupied slug (including an empty directory): expect a new slug or short suffix such as `-2` and unchanged existing plans. After a host write failure, verify the selected path stays locked and a retry cannot overwrite a destination that appeared meanwhile. Revise the saved plan and verify no duplicate. A missing named target reports the miss.
32. In TUI and interactive RPC, test with no decision profile (default `manual`, no intent classifier call) and with a failing opt-in classifier. Present an active README and a plain-prose chat proposal without a command. Dismiss each, get an advisory reply, then ask in chat to see the choice again. Expect the same offer, not the later reply. Delete/change the README, drop the chat entry, or change branch/mode before reopening: expect no stale offer, substitute, or execution. Idle `/dd:plan <saved-README-path>` presents the exact active README without a model turn; missing or escaping paths do not substitute.
33. Confirm advisory questions remain lightweight and implementation-looking requests become durable plans first.
34. Start without baseline docs in ordinary mode and `pi --dd-plan`. Confirm global state persists, the initial input remains unchanged, the read-only load tool is available while initialized and unloaded even without a hidden instruction, and the original task resumes once after a successful load.
35. Plans require `dotdotgod graph impact` for intended files before source edits.

## Policy and Child Acceptance

Not live-run evidence; record hc/Pi results. Follow [policy settings](../../spec/PLAN_MODE_TOOL_SETTINGS.md) and [tool policy](../../spec/plan-mode/TOOL_POLICY.md).

1. No `/dd:plan-policy`, `/dd:plan-child`, or command/path grant UI. Legacy project policy entries do not change Plan Mode permissions; independent host restrictions still apply.
2. A denied MCP batch runs nothing. Test nested calls, and change the native command or session between admission and execution to check stale denial.
3. `pi --dd-plan` overrides restored off/executing state. Through native `bash`, run `hc run --bg pi --dd-plan [task]` with and without a task. Require user approval, audited explicit plugin and authenticated readiness BEFORE task delivery. Missing/failed plugin, forged readiness or timeout: no task, scoped cleanup.
4. `hc send/wait/get/read/interrupt/kill/rm` require owned IDs; reject unrelated IDs. `hc ls` needs no command approval and does not adopt terminals. Parent narrowing/context change/reload/disconnect ends child authority. Verify the inherited plan directory and verified-read boundaries; no further delegation.
5. Observe cleanup failures visibly. In-flight cancellation is best effort, not rollback/sandboxing. Ordinary plugin-less Pi is valid but unrestricted; readiness protects managed delivery, not all external input.
6. MCP `execute`/`execute_file` stateful hc must deny with native `bash` guidance; mixed batches run nothing. Ordinary safe reads remain unchanged.
7. Remote/templates/custom launch flags must report route scope limits, not universal hc restrictions. Record actual results, not assumed acceptance.

## Pending Impact Checks

Follow [PI_IMPACT.md](PI_IMPACT.md) for pending-path, review and clearing scenarios.
