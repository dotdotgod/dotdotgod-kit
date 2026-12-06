# Plans

Use this area for active implementation plans.

## Naming

- Task directories use kebab-case: `docs/plan/<task-slug>/`.
- Markdown file names use UPPER_SNAKE_CASE: `README.md`, `RESEARCH_NOTES.md`, `VERIFICATION.md`.

## Structure

- Create one directory per task: `docs/plan/<task-slug>/`.
- Put the task overview, index, scope, status, and main plan in `docs/plan/<task-slug>/README.md`.
- Add supporting research, checklists, payload captures, or verification notes as additional UPPER_SNAKE_CASE markdown files in the same task directory.
- Move completed or superseded task directories to `docs/archive/plan/<task-slug>/`.

## Lifecycle

Use lightweight status labels so this directory reflects current intent:

- `active`: currently being executed or expected to resume soon.
- `paused`: valid but waiting for user input, external timing, or prioritization.
- `ready-to-archive`: completed or superseded and waiting for final archive housekeeping.

Prefer pausing or archiving stale work over leaving every possible future idea as active.

## Active Plans

- [Legacy and Unused Code Cleanup](legacy-cleanup/README.md): ready-to-archive; breaking-release cleanup of dead code, retired config/decision/API/Pi/adapter shims, and fresh-only SQLite schemas.

- [Flexible Documentation Paths](flexible-documentation-paths/README.md): ready-to-archive; committed at `e441a2b`, workspace document discovery, validation and plan storage.

- `plan-mode-no-unnecessary-prompts/README.md` — read freely, write only plans, and create a fresh plan on ambiguous review.

- `pi-commandless-execution/README.md` — implemented: finished saved/chat plans open review; dismissed offers can be reopened in ordinary conversation (Q1 A).

- `decision-classifier-support/` — active: add direct System One and Pi host classifiers for memory triage and Plan Mode review intent.

- `plan-mode-chat-proposal-review/` — active: approve an exact chat proposal in Pi Plan Mode, with explicit review available when intent detection fails.

- `plan-mode-llm-decision-intent/` — active: replace Plan Mode regex/literal execution-intent classification with decision-model-first / active-LLM-fallback classification wired to immediate queue-first review UI, plus cleanup of `todos.ts`, fallback selector IDs, and evaluation script grading.

- `unified-runtime-installer/` — active: Option C single-runtime installer consolidation (`11 -> 3` packages, `9 -> 2` public npm `@dotdotgod/cli` + `@dotdotgod/pi`, private `@dotdotgod/obsidian`, zero 5x23MB duplicate bundles, `dotdotgod adapter` 5 hosts + `pi --with-skills`); T0–T12 implemented and workspace verified, remaining manual/release sign-off tracked locally.

- `antigravity-pi-workflow-analysis/` — active: source/binary-grounded comparison of installed Antigravity CLI and Pi workflows; Astra/max investigators, preliminary causal hypotheses, and a controlled pilot proposal pending session examples and model parity.

- `load-ab-workstation-experiment/` — active: 10-day `dotdot-workstation` experiment comparing 4 topologies (`pi-solo`, `pi-sol-lead`, `pi-astra-lead`, `agy-neon-lead` all delegating to `pi-sol-medium`) across 5 arms on `limelink-api` and `lime-note` (3,232 runs, 6 workers, max 3 cycles, daily `02:00 KST`).

- `pi-plan-mode-persistent-approvals/` — active: confirmed five-scope command approval UX; research-first target identity, host integration and safe persistence tasks, implementation not started.

- `pi-plan-mode-policy/` — active: duplicate commands/save UI removed; native hc readiness/ceiling routing implemented, workspace verify passed (Pi 225) and isolated hc lifecycle smoke passed; full live acceptance still partial.

- `standalone-document-clarify/` — active: exclusive standalone migration implemented; package and five-target copy checks pass, native upgrade/discovery/rollback gates remain open.

- `remove-speculative-validation/` — active: investigate unnecessary checks across all six adapters/plugins and shared callers; deletion ledger pending, planning only.

- `standalone-skill-installation/` — active: installation guidance and five-target copy asset checks completed; native host discovery remains unverified, Claude Code binary unavailable.

- `vector-cache-scope-preservation/` — ready-to-archive: scope-safe snapshots, batch recovery, project locking and diagnostics implemented; verification passed and release 0.6.7 committed.



- `remove-path-access-restrictions/` — paused: remove dotdotgod-owned filesystem-area access gates across adapters/CLI; scope confirmed, awaiting execution approval.

- `hermes-desktop-session-binding/` — paused: verify Desktop approval/session contracts before implementing repository binding and nested tool identity propagation.

- `markdown-answer-smoke/` — active: live Markdown answer submission smoke test only; no source changes or execution approval.







- `wizard-layout-smoke/` — active: live-session question and summary layout verification only; no implementation or commit authorization.

- `plan-decision-wizard/` — active: sequential decision wizard implemented and automatically verified; awaiting review and completion confirmation before archive.

- `2-stage2-3/` — active: plan and support design for extending `/plan-generator` from Stage 01 into Stage 02 context-load and Stage 03 discovery using store state plus data-only stage constants.
- `codex-plugin-metadata/` — paused: plan to align Claude Code and Codex plugin metadata and verification with current platform docs and the impact-review workflow contract; ready for execution when prioritized.
- `cli-core-module-split/` — active: plan to split `packages/cli/src/core.mjs` into responsibility-focused modules while preserving CLI behavior and public exports.
- `context-metrics-follow-up/` — paused: follow-up checklist for reviewing context size, lazy refresh behavior, snapshot boundedness, and graph usefulness after more representative usage.
- `documentation-clarity-program/` — active: phased plan to clarify README, AGENTS.md, spec, test, architecture, and report documentation with role-specific subagent review and writing passes.
- `hide-automatic-project-memory-instructions/` — ready-to-archive: implemented hidden model-only automatic-load guidance while preserving lifecycle gating, retry, and active-branch behavior; interactive TUI smoke remains optional release verification.
- `landing-site/` — paused: plan for adding a static React landing and documentation site to the pnpm monorepo; waiting on framework, deployment, and design decisions.
- `graph-serve/` — ready: local React/Sigma graph explorer for bounded community and impact navigation with explainable relationships, accessible list parity, and purposeful graph morphing.
- `graph-node-impact-activation/` — active: impact-only graph workspace with file-node re-rooting, code/document emphasis, accessible inspection parity, and interruptible reduced-motion-aware Sigma transitions.
- `load-documentation-vector-query/` — active: replace load-snapshot with a complete prefix-compressed Markdown documentation tree and local multilingual E5 vector retrieval through `dotdotgod query`.
- `load-request-framing/` — ready-to-archive: implemented synthetic load-prompt skipping in Plan Mode latest-request framing, explicit `/dd:load` full and `/dd:load:compact` commands, and reduced compact load-snapshot prompt content.
- `load-snapshot-prompt-safety/` — ready-to-archive: superseded by removal of `load-snapshot` in `load-documentation-vector-query/`; retain only until archive housekeeping.
- `notion-docs-sync/` — active: plan for a Notion integration that links Notion task/issue pages with GitHub-hosted markdown under `docs/` and preserves traceability; Phase 1-3 use CLI dry-run, CLI write mode, and GitHub Actions without custom server resources.
- `pi-subagents-resource-conflict/` — active: plan to suppress duplicate `pi-subagents` skill and prompt resources when standalone `pi-subagents` is already installed alongside `@dotdotgod/pi`.
- `plan-generator-user-decision-surfacing/` — active: plan to surface durable-plan user-owned open decisions as `input-waiting` blockers with concrete final-response questions and options.
- `plan-generator-stage-01-loop/` — active: plan to complete only the `/plan-generator` Stage 01 agent-end evaluation loop, pass/blocked/retry handling, store persistence, and next-context handoff.
- `plan-generator-interrupt-toggle-resume/` — active: plan Esc pause, next-message same-stage resume, and no-arg `/plan-generator` toggle-off behavior for active generator workflows.
- `plan-generator-path-resume/` — active: plan `/plan-generator docs/plan/<task>/README.md` path mode to resume existing durable plans from checkpoints or start Stage 01 in place when no checkpoint exists.
- `plan-generator-stage-simplification/` — active: simplify `/plan-generator` and CLI plan validation from the old 9-stage flow to intake, context load, discovery, plan, and optional workstream handoff.
- `plan-generator-resume-progress/` — paused: earlier resume-semantics plan paused after the stage-flow review; resume after the simplified generator stage model lands.
- `restore-plan-generator-llm-slug/` — active: plan to restore LLM-generated task slugs for `/plan-generator` while keeping deterministic fallback, collision handling, and regression tests.

This directory is local-only and ignored by git by default.
