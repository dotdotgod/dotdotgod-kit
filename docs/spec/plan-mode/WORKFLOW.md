# Plan Mode Workflow

## Planning Context Shaping

Initial impact and references are advisory. [Use focused memory and review impact](README.md#planning-context).

## Plan Sizing

[Save durable work](README.md#plan-file-shape). A concrete chat proposal can be plain prose; explicit checks still apply.

## Plan Review Choice

Inline planning suppresses automatic review. Idle [intent detection](../DECISION_CONFIG.md#plan-mode-intent) opens review, not execution. In interactive planning, use `/dd:review [plan-path]` to bypass classification. A supplied path is normalized then matched exactly to an active README; it never silently substitutes another source. Without a path, review one available candidate directly or pick an exact offered Saved plan / Chat proposal label.

A named intent matches only its exact active slug. An explicit chat intent selects chat directly unless a pending/current active README is bound, in which case both are offered. Current or unspecified intent prefers an active binding; otherwise choose among candidates. Ambiguous intent offers all candidates. On classifier error, a notice advises `/dd:review` without opening a modal; the pre-error chat reply remains available until a branch or mode change. The error suppresses automatic review of a previously pending plan for that turn. A successful write or edit of an active plan README in the same turn still triggers review of that saved plan at turn end, subject to the usual review gates.

Typed classifiers must select `request_review` with probability at least 0.55 and a lead of at least 0.10 over the runner-up, or no review opens. A target lead below 0.10 opens the picker. For `named`, only an offered active slug can bind: no match gives `missing_named`; a slug probability below 0.55 or lead below 0.10 gives `ambiguous`. The exact slug is matched again against active plans before review. A chat target without a proposal gives `ambiguous` if active plans exist, otherwise no review. Display confidence is not used.

Implicit chat review considers only the newest assistant reply in the kept branch, never an older fallback for an ineligible reply. An exact preserved reply can still be selected while kept. Successful visible text is newline-normalized and trimmed; C0/C1 controls and DEL (except LF/tab) and proposals over 24 KiB are rejected. The TUI shows the full canonical text; RPC/native fallback pages through it before offering Execute, Stay in plan, Refine, and Cancel. Chat Refine uses the selected reply as transient context without copying proposal text into the journal or requiring a README. Open decisions require a saved plan and the [wizard](DECISION_WIZARD.md); malformed checks block review. Only fresh [Execute](EXECUTION_VERIFICATION.md#review-and-approval) grants authority. Headless cannot approve; print stays silent.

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
  - [packages/pi/extensions/plan-mode/index.ts](../../../packages/pi/extensions/plan-mode/index.ts)
  - [packages/pi/extensions/plan-mode/controllers/mode-lifecycle.ts](../../../packages/pi/extensions/plan-mode/controllers/mode-lifecycle.ts)
  - [packages/cli/src/context/impact-state.mjs](../../../packages/cli/src/context/impact-state.mjs)
  - [packages/pi/extensions/plan-mode/components/plan-mode-components.ts](../../../packages/pi/extensions/plan-mode/components/plan-mode-components.ts)
  - [packages/pi/extensions/plan-mode/prompts.ts](../../../packages/pi/extensions/plan-mode/prompts.ts)
- Verified by:
  - [packages/pi/test/decision-wizard.test.ts](../../../packages/pi/test/decision-wizard.test.ts)
  - [packages/pi/test/plan-mode-utils.test.ts](../../../packages/pi/test/plan-mode-utils.test.ts)
  - [packages/pi/test/planning-context.test.ts](../../../packages/pi/test/planning-context.test.ts)
  - [docs/test/README.md](../../test/README.md)
  - [docs/test/manual-smoke/CROSS_AGENT_ADAPTERS.md](../../test/manual-smoke/CROSS_AGENT_ADAPTERS.md)
  - [packages/pi/test/plan-mode-execution-intent.test.ts](../../../packages/pi/test/plan-mode-execution-intent.test.ts)
- Related docs:
  - [docs/spec/plan-mode/README.md](README.md)
  - [docs/spec/PLAN_MODE_TOOL_SETTINGS.md](../PLAN_MODE_TOOL_SETTINGS.md)
  - [docs/spec/IMPACT_RANKING_CONFIG.md](../IMPACT_RANKING_CONFIG.md)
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
{"kind":"spec","implementedBy":["packages/pi/extensions/plan-mode/index.ts","packages/pi/extensions/plan-mode/controllers/mode-lifecycle.ts","packages/cli/src/context/impact-state.mjs","packages/pi/extensions/plan-mode/components/plan-mode-components.ts","packages/pi/extensions/plan-mode/prompts.ts"],"verifiedBy":["packages/pi/test/decision-wizard.test.ts","packages/pi/test/plan-mode-utils.test.ts","packages/pi/test/planning-context.test.ts","docs/test/README.md","docs/test/manual-smoke/CROSS_AGENT_ADAPTERS.md","packages/pi/test/plan-mode-execution-intent.test.ts"],"relatedDocs":["docs/spec/plan-mode/README.md","docs/spec/PLAN_MODE_TOOL_SETTINGS.md","docs/spec/IMPACT_RANKING_CONFIG.md"],"contracts":[{"id":"PLAN-MODE-CONTEXT-001","title":"Planning context shaping manages advisory impact and reference context","sections":["Planning Context Shaping"],"implementedBy":["packages/pi/extensions/plan-mode/controllers/context-shaping.ts","packages/pi/extensions/plan-mode/controllers/context-orchestration.ts","packages/pi/extensions/plan-mode/utils.ts"],"verifiedBy":["packages/pi/test/plan-mode-utils.test.ts","packages/pi/test/planning-context.test.ts"],"relatedDocs":["docs/spec/plan-mode/README.md","docs/spec/IMPACT_RANKING_CONFIG.md"]},{"id":"PLAN-MODE-REVIEW-001","title":"Saved plans and chat proposals require explicit execution review","sections":["Plan Review Choice","Pre-Approval Evidence"],"implementedBy":["packages/pi/extensions/plan-mode/decision-wizard.ts","packages/pi/extensions/plan-mode/components/decision-wizard.ts","packages/pi/extensions/plan-mode/controllers/decision-wizard.ts","packages/pi/extensions/plan-mode/controllers/review-gates.ts","packages/pi/extensions/plan-mode/index.ts","packages/pi/extensions/plan-mode/controllers/plan-artifact.ts","packages/pi/extensions/plan-mode/plan-evidence.ts","packages/pi/extensions/plan-mode/execution-intent.ts","packages/pi/extensions/plan-mode/chat-proposal.ts","packages/pi/extensions/plan-mode/controllers/review-snapshot.ts","packages/pi/extensions/plan-mode/plans.ts","packages/pi/extensions/shared/host-complete.ts"],"verifiedBy":["packages/pi/test/decision-wizard.test.ts","packages/pi/test/plan-mode-utils.test.ts","packages/pi/test/plan-mode-extension.test.ts","packages/pi/test/plan-mode-evidence.test.ts","packages/pi/test/plan-mode-execution-intent.test.ts","packages/pi/test/plan-mode-execution-handlers.test.ts"],"relatedDocs":["docs/spec/PLAN_MODE_TOOL_SETTINGS.md","docs/spec/DECISION_CONFIG.md"]},{"id":"PLAN-MODE-RESUME-001","title":"Durable plans provide resume context, optional support files, and checklist state","sections":["Progress, Resume, and Checklists"],"implementedBy":["packages/pi/extensions/plan-mode/controllers/plan-artifact.ts","packages/pi/extensions/plan-mode/utils.ts","packages/cli/assets/workflows/plan.md"],"verifiedBy":["packages/pi/test/plan-mode-utils.test.ts"],"relatedDocs":[],"designDecisions":["docs/arch/DOCS_STRUCTURE.md"]},{"id":"PLAN-MODE-EXECUTION-001","title":"Execution starts only after review and settles after verification","sections":["Todo Extraction and Execution"],"implementedBy":["packages/pi/extensions/plan-mode/controllers/execution-flow.ts","packages/pi/extensions/plan-mode/controllers/execution-progress.ts","packages/pi/extensions/plan-mode/index.ts"],"verifiedBy":["packages/pi/test/plan-mode-utils.test.ts"],"relatedDocs":["docs/spec/plan-mode/README.md","docs/spec/plan-mode/EXECUTION_VERIFICATION.md"]}],"designDecisions":["docs/arch/EXTENSION_ARCHITECTURE.md","docs/arch/CODE_CONVENTIONS.md"]}
```
