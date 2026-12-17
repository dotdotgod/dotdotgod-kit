# Docs Structure

## Purpose

This document defines the long-term documentation structure used by dotdotgod and projects initialized with it.

## Documentation Root and Migration

The paths below show this repository’s `docs` layout. Other projects may use a nested root (e.g. `docs/team`) or `.` for the workspace. At `.` use `spec/`, `arch/` and `test/` without a `./` prefix in file IDs. The root README need not become a strict documentation index. Naming, size and README checks apply within managed subtrees; general workspace Markdown and external areas outside a non-workspace root get link and scope checks without those strict conventions. Spec traceability follows the configured required paths independently.

Changing the root does not move files, rewrite links, rebase existing policy arrays or clean old Git ignores. For a manual move, review explicit paths, links, README indexes and ignores together, then validate. Alternatively, declare exact Markdown files or subtrees as external areas without moving them. Workspace-root discovery does not automatically collect hidden directories or build outputs and does not expand Plan Mode writes or bypass host policy.

## Top-Level Areas

- `docs/spec/`: product behavior, API contracts, user-facing requirements, and feature contracts.
- `docs/test/`: test strategy, coverage notes, regression cases, and manual verification records.
- `docs/arch/`: architecture decisions, code conventions, module boundaries, data flow, infrastructure/runtime dependencies, integration boundaries, and migration design.
- `docs/plan/`: local active implementation plans.
- `docs/post/`: local project posts about questions, decisions, experiments, and implementation work.
- `docs/archive/`: local completed plans, historical notes, payload captures, and investigation notes.

## Naming

- Directories under `docs/` use kebab-case.
- Markdown files under `docs/` use UPPER_SNAKE_CASE.
- `README.md` is the only mixed-case markdown filename exception and is required for index/overview files.

## File Size Guideline

Prefer keeping individual markdown files under:

- 200 lines
- 10,000 characters

When either guideline is exceeded, split the document into focused UPPER_SNAKE_CASE files and keep `README.md` as the index/overview. Projects may adjust the CLI enforcement budgets or exempt explicit paths with `validation.markdown` config, but exceptions should stay narrow and intentional.

## README as Local Table of Contents

Each docs subdirectory `README.md` acts as the local table of contents.

It should list important files, task directories, status, and a one-line purpose for each entry.

When adding, renaming, splitting, moving, or archiving docs, update the nearest relevant `README.md` in the same change.

## Domain Directory Promotion

Start small with one focused markdown file.

When one domain grows into multiple docs, promote it to:

```text
docs/<area>/<domain>/README.md
```

and place related UPPER_SNAKE_CASE markdown files in that directory.

Examples:

```text
docs/spec/payment/README.md
docs/spec/payment/LIST_API.md
docs/spec/payment/SUMMARY_API.md
```

```text
docs/arch/conventions/README.md
docs/arch/conventions/COMPONENT_STRUCTURE.md
docs/arch/conventions/DATA_LOADING.md
```

## Review Documentation When Behavior Changes

Keep defaults, opt-ins, failure cases and data transfers in the spec. Link to that contract from architecture notes (how it works) and tests (how to reproduce it). Check CLI examples against the current checkout, including an unconfigured project. Review related posts when flags, storage or provider behavior changes.

Reports describe the measured revision. Record the version or commit, environment, inputs and reproduction steps when available. Preserve historical measurements and release instructions; link to the current spec rather than rewriting old results.

## Spec Writing Contract

Behavior specs describe the current product contract: supported commands, API shapes, user-visible behavior, defaults, constraints, and validation outcomes.

Specs should not describe how behavior changed over time. Rewrite historical-change wording into direct current-state rules. Examples:

- Use "unsupported graph subcommands return an unknown-command error" instead of "removed graph subcommands return an unknown-command error".
- Use "this path is outside traceability enforcement" instead of "this path no longer fails traceability".
- Use "the default tool list applies when the setting is absent" instead of "the default tools remain unchanged".

Historical context, migration rationale, future extension ideas, and completed-plan notes belong in `docs/arch/`, `docs/test/`, `docs/archive/`, or active `docs/plan/` files rather than behavior specs. If compatibility behavior is still user-visible, keep it in the spec but phrase it as a current supported or unsupported rule.

Config/action terms such as `remove`, `exclude`, `fallback`, and `replacement semantics` are allowed when they name current behavior precisely.

## Focused Behavior Contracts

Use focused behavior contracts when one feature has distinct user-visible rules, validation outcomes, edge cases, or verification paths that agents must reason about independently.

A focused contract should:

- describe one cohesive current-state behavior or a small set of tightly related rules
- name supported inputs, outputs, defaults, constraints, and failure outcomes
- avoid implementation history and migration narrative
- link to implementation, tests, related docs, and verification commands through the final traceability block
- split into a domain directory when multiple focused contracts share one product area

Focused contracts are a documentation practice. They do not create validator semantics beyond the traceability, naming, size, README, link, and shape checks implemented by the CLI.

## Traceability Blocks

Behavior specs may include fenced `json dotdotgod` traceability blocks as the final section to connect specs to implementation, verification evidence, related context, and maintained design decisions. Runnable verification commands belong in linked verification documents or project command guidance.

The dotdotgod CLI owns the schema and validation behavior. Docs may describe examples, but they are not the enforcement source. Architecture docs should stay focused on decisions, rules, rationale, and change guidance.

## Code Convention Documents

Code conventions may start as:

```text
docs/arch/CODE_CONVENTIONS.md
```

When they grow across multiple topics, promote them to:

```text
docs/arch/conventions/README.md
```

with supporting UPPER_SNAKE_CASE files in the same directory.

## Memory Scope Vocabulary

The default docs structure separates shared and local memory:

- Shared memory is durable project memory intended to be committed and used by every agent. By default this includes `docs/spec/`, `docs/arch/`, and `docs/test/`.
- Local memory is ignored project-local working memory. This project uses `docs/plan/`, `docs/post/`, and `docs/archive/`.
- Fresh memory is current or active memory that should be surfaced early, such as active plans.
- Stale memory is historical or completed memory that should be available through an index or targeted lookup, such as archive bodies.
- The archive map is the README directly under `docs/archive/`; it is stale local memory but stays visible by default.
- Archive bodies are the rest of `docs/archive/**`; they are stale local memory and are not loaded indiscriminately.

Projects can keep these defaults or configure [memory areas](MEMORY_AREA_CONFIG.md). Resolve plan and archive locations by role before applying the path conventions below. With workspace-root defaults, use `plan/<task-slug>/` and `archive/plan/<task-slug>/`; generated ignore entries `/plan` and `/archive` apply only at the workspace root.

## Plan and Archive Directories

Active task plans use:

```text
docs/plan/<task-slug>/README.md
```

Completed or superseded plan task directories move to:

```text
docs/archive/plan/<task-slug>/
```

Temporary investigations, reports, payload captures, and historical notes move to:

```text
docs/archive/report/<report-slug>/
```

Project posts use `docs/post/<post-slug>/README.md` and remain local working memory rather than shared behavior contracts.

`docs/plan`, `docs/post`, and `docs/archive` are ignored by git in this project.
