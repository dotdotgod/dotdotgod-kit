# Automatic Project Memory Smoke Tests

Use these checks when changing Pi's mode-neutral automatic project-memory assessment, pending Load tool, active-branch lifecycle, or recent-load suppression.

## Fresh Ordinary Session

1. Install the local adapter with `pi install /path/to/dotdotgod/packages/pi`. Start a fresh ordinary-mode Pi session in an initialized disposable project with no project or global decision profile.
2. Submit a substantive request. Expect no automatic load hint or provider call in default `manual` mode. Confirm `project_memory_load` is available despite startup context files; ask Pi to use it with a concise focus and confirm it succeeds and work continues.
3. In a fresh session with explicit `decision.mode: "advisory"`, expect a non-forcing `project-memory-context` hint with `display: false` that does not render as user text.
4. In another fresh session with explicit `decision.mode: "always"`, confirm the one-time forced-load instruction and a successful tool call before substantive work.
5. In each run the submitted user text and images stay unchanged, with no project-memory marker.
6. Confirm the pending tool disappears after successful completion.
7. Confirm the completed tool result shows at most three lines in the Pi TUI, includes the configured expansion hint, expands to the complete result with `Ctrl+O` by default, and collapses again with the same keybinding.

## Duplicate And Branch Boundaries

1. Submit another request within 25 active-branch entries and confirm the recent reachable Load suppresses a duplicate call.
2. Fork before assessment and confirm the new branch performs its own assessment.
3. Fork after assessment but before completion and confirm the new branch keeps the pending Load retryable.
4. Fork after reachable completion and confirm the new branch reuses that completion.
5. Confirm an abandoned sibling's assessment or completion does not suppress loading on the active branch.

## Opt-Out And Failure Recovery

1. With `advisory` or `always` configured, start a request with `/dd:no-load`, `dd:no-load`, or `/no-load` and confirm guidance is skipped for that request.
2. Interrupt or fail a pending Load before completion and confirm the tool remains retryable.
3. Confirm duplicate in-flight calls are rejected.
4. Run `/load` and `/dd:load` separately and confirm both explicit full-load commands remain available regardless of automatic state.

## Focused Verification

```bash
pnpm --filter @dotdotgod/pi test
pnpm --filter @dotdotgod/pi run verify
```
