# Plan Mode Workflow

## Planning Context Shaping

Use input source and custom message metadata for provenance. Preserve user and unattributed messages even when they quote mode markers or continuation prompts. Filter stale extension context by type and execution identity.

Initial impact and references are advisory. [Use focused memory and review impact](README.md#planning-context).

## Plan Sizing

Answer read and explanation requests directly; do not write a plan for them. [Save planning work](README.md#plan-file-shape) under the active plan root. An explicitly offered chat proposal can still be reviewed; explicit checks apply.

## Plan Review Choice

A finished plan can be presented without a command, including after `/dd:plan <request>`. The planning-only `present_plan` tool signals the source:

- `chat`: use the successful final assistant proposal from the same turn, not tool arguments or an older reply.
- `saved`: use the exact active plan README path, resolved inside the configured plan root. Never substitute another file or chat for an invalid named target.
- `previous`: reopen the last plan or proposal actually offered, not the latest assistant prose.

A valid presentation opens review once; invalid, interrupted, or superseded ones do not. Investigation, explanations, questions, drafts, and touched files alone do not open review. When idle, `/dd:plan <saved-README-path>` presents that exact plan without waiting for a planning turn or classifier.

After Keep chatting or dismissal, ask in ordinary chat to reopen review. Recognized intent can reopen it directly; if classification is disabled, abstains, or fails, the planning assistant can use `previous`, even after advisory prose. Reopening revalidates the exact source and starts a fresh review. Missing, replaced, or changed sources, an unavailable chat entry, or a stale branch, session, or mode never cause substitution.

Optional idle [intent detection](../DECISION_CONFIG.md#plan-mode-intent) routes review, never approves execution. Named targets match only the exact active slug; report a missing name without substitution. Explicit chat offers have their own review. Abstention or failure does not open review.

A recognized review request with no clear or bound target starts a fresh plan from the request without listing or choosing existing plans. Choose a descriptive ASCII kebab-case slug (max 64 characters), e.g. `deployment-rollback-checks`, for `<documentation.root>/plan/<task-slug>/README.md`. If occupied, choose another slug or append a short suffix such as `-2`. Lock the first valid unused path before the write and keep it for retries. Pi's normal write tool and host checks apply. Preflight rejects existing destinations, even empty ones or remnants of failed writes; the write is not atomic with preflight. Success binds follow-up edits to that folder. Report the new path or actual failure; do not present or execute in that authoring turn.

Typed review requires `request_review` probability ≥0.55 and a lead ≥0.10 over the runner-up; a target lead <0.10 leaves it unresolved. A `named` target must bind an offered active slug: no match gives `missing_named`; slug probability <0.55 or lead <0.10 gives `ambiguous`. Recheck the exact slug against active plans. Chat without a proposal yields `ambiguous` if active plans exist, otherwise no review. Ignore display confidence.

Chat review binds the kept branch entry and canonical text, not apparent readiness. Normalize newlines and trim successful visible text; reject C0/C1 and DEL except LF/tab, or text over 24 KiB. TUI shows the full text; RPC/native fallback pages through it before final choices. Open decisions require a saved plan and the [wizard](DECISION_WIZARD.md); malformed checks block review. Only fresh [Execute](EXECUTION_VERIFICATION.md#review-and-approval) grants authority. Headless cannot approve; print is silent.

Both sources offer only **Execute** and **Keep chatting**. Execute starts one handoff with no second confirmation. Keep chatting, Esc, or a non-affirmative result returns to restricted planning without a synthetic turn. Ask for revisions in ordinary chat.

## Pre-Approval Evidence

Investigate code, docs, callers and impact before presenting a plan. Ask only user-owned decisions. [Evidence](README.md#writing-pre-approval-evidence) is advisory; saved-plan previews summarize valid rows and skip malformed ones.

## Progress, Resume, and Checklists

Keep saved-plan resume context in its README. Optional support files do not replace `Plan:`.

## Todo Extraction and Execution

Numbered `Plan:` steps end at the next heading. Extraction keeps multilingual verbs and inline code, not fenced examples or placeholders. Persist approval before restoring tools. `[DONE:n]` tracks progress, not proof; even zero-todo targets require [verified settlement](EXECUTION_VERIFICATION.md#settlement-and-re-planning). Completion is quiet and does not auto-index.

## Traceability



<!-- dotdotgod:traceability-links:start version=1 source=json-dotdotgod -->
<!-- generated: do not edit manually -->

### Traceability Links

- Implemented by:
  - [packages/pi/extensions/plan-mode/controllers/mode-lifecycle.ts](../../../packages/pi/extensions/plan-mode/controllers/mode-lifecycle.ts)
  - [packages/cli/src/context/impact-state.mjs](../../../packages/cli/src/context/impact-state.mjs)
  - [packages/pi/extensions/plan-mode/components/plan-mode-components.ts](../../../packages/pi/extensions/plan-mode/components/plan-mode-components.ts)
  - [packages/pi/extensions/plan-mode/prompts.ts](../../../packages/pi/extensions/plan-mode/prompts.ts)
- Verified by:
  - [docs/test/README.md](../../test/README.md)
  - [docs/test/manual-smoke/CROSS_AGENT_ADAPTERS.md](../../test/manual-smoke/CROSS_AGENT_ADAPTERS.md)
- Design decisions:
  - [docs/arch/EXTENSION_ARCHITECTURE.md](../../arch/EXTENSION_ARCHITECTURE.md)
  - [docs/arch/CODE_CONVENTIONS.md](../../arch/CODE_CONVENTIONS.md)
- Contracts:
  - `PLAN-MODE-CONTEXT-001` — Planning context shaping manages advisory impact and reference context (sections: 1, implementedBy: 3, verifiedBy: 2, relatedDocs: 2)
  - `PLAN-MODE-REVIEW-001` — Saved plans and chat proposals require explicit execution review (sections: 2, implementedBy: 12, verifiedBy: 6, relatedDocs: 2)
  - `PLAN-MODE-RESUME-001` — Durable plans provide resume context, optional support files, and checklist state (sections: 1, implementedBy: 3, verifiedBy: 1, designDecisions: 1)
  - `PLAN-MODE-EXECUTION-001` — Execution starts only after review and settles after verification (sections: 1, implementedBy: 3, verifiedBy: 1, relatedDocs: 2)

<!-- dotdotgod:traceability-links:end -->

```json dotdotgod
{"kind":"spec","implementedBy":["packages/pi/extensions/plan-mode/controllers/mode-lifecycle.ts","packages/cli/src/context/impact-state.mjs","packages/pi/extensions/plan-mode/components/plan-mode-components.ts","packages/pi/extensions/plan-mode/prompts.ts"],"verifiedBy":["docs/test/README.md","docs/test/manual-smoke/CROSS_AGENT_ADAPTERS.md"],"relatedDocs":[],"contracts":[{"id":"PLAN-MODE-CONTEXT-001","title":"Planning context shaping manages advisory impact and reference context","sections":["Planning Context Shaping"],"implementedBy":["packages/pi/extensions/plan-mode/controllers/context-shaping.ts","packages/pi/extensions/plan-mode/controllers/context-orchestration.ts","packages/pi/extensions/plan-mode/utils.ts"],"verifiedBy":["packages/pi/test/plan-mode-utils.test.ts","packages/pi/test/planning-context.test.ts"],"relatedDocs":["docs/spec/plan-mode/README.md","docs/spec/IMPACT_RANKING_CONFIG.md"]},{"id":"PLAN-MODE-REVIEW-001","title":"Saved plans and chat proposals require explicit execution review","sections":["Plan Review Choice","Pre-Approval Evidence"],"implementedBy":["packages/pi/extensions/plan-mode/decision-wizard.ts","packages/pi/extensions/plan-mode/components/decision-wizard.ts","packages/pi/extensions/plan-mode/controllers/decision-wizard.ts","packages/pi/extensions/plan-mode/controllers/review-gates.ts","packages/pi/extensions/plan-mode/index.ts","packages/pi/extensions/plan-mode/controllers/plan-artifact.ts","packages/pi/extensions/plan-mode/plan-evidence.ts","packages/pi/extensions/plan-mode/execution-intent.ts","packages/pi/extensions/plan-mode/chat-proposal.ts","packages/pi/extensions/plan-mode/controllers/review-snapshot.ts","packages/pi/extensions/plan-mode/plans.ts","packages/pi/extensions/shared/host-complete.ts"],"verifiedBy":["packages/pi/test/decision-wizard.test.ts","packages/pi/test/plan-mode-utils.test.ts","packages/pi/test/plan-mode-extension.test.ts","packages/pi/test/plan-mode-evidence.test.ts","packages/pi/test/plan-mode-execution-intent.test.ts","packages/pi/test/plan-mode-execution-handlers.test.ts"],"relatedDocs":["docs/spec/PLAN_MODE_TOOL_SETTINGS.md","docs/spec/DECISION_CONFIG.md"]},{"id":"PLAN-MODE-RESUME-001","title":"Durable plans provide resume context, optional support files, and checklist state","sections":["Progress, Resume, and Checklists"],"implementedBy":["packages/pi/extensions/plan-mode/controllers/plan-artifact.ts","packages/pi/extensions/plan-mode/utils.ts","packages/cli/assets/workflows/plan.md"],"verifiedBy":["packages/pi/test/plan-mode-utils.test.ts"],"relatedDocs":[],"designDecisions":["docs/arch/DOCS_STRUCTURE.md"]},{"id":"PLAN-MODE-EXECUTION-001","title":"Execution starts only after review and settles after verification","sections":["Todo Extraction and Execution"],"implementedBy":["packages/pi/extensions/plan-mode/controllers/execution-flow.ts","packages/pi/extensions/plan-mode/controllers/execution-progress.ts","packages/pi/extensions/plan-mode/index.ts"],"verifiedBy":["packages/pi/test/plan-mode-utils.test.ts"],"relatedDocs":["docs/spec/plan-mode/README.md","docs/spec/plan-mode/EXECUTION_VERIFICATION.md"]}],"designDecisions":["docs/arch/EXTENSION_ARCHITECTURE.md","docs/arch/CODE_CONVENTIONS.md"]}
```
