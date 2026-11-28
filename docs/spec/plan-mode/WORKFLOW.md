# Plan Mode Workflow

## Planning Context Shaping

Initial impact and references are advisory. [Use focused memory and review impact](README.md#planning-context).

## Plan Sizing

[Save durable work](README.md#plan-file-shape), including small tasks with mandatory commands; simple checklists can stay in chat.

## Plan Review Choice

Inline planning suppresses review. In idle chat, recognized [intent](../DECISION_CONFIG.md#plan-mode-intent) opens review immediately. Multiple matches require a choice; missing named plans never switch targets. Valid snapshots resolve the [Decision Wizard](DECISION_WIZARD.md) first. Only fresh [Execute](EXECUTION_VERIFICATION.md#review-and-approval) after path/byte validation approves execution.

## Pre-Approval Evidence

Investigate verifiable code, docs, callers, and impact before presenting the plan. Ask only user-owned product, UX, or policy questions in the Discussion Queue. [Material evidence](README.md#writing-pre-approval-evidence) is optional and advisory. TUI and RPC/native fallback summarize valid rows, skip malformed rows, and keep Execute, Stay, Refine, and Cancel available after required queue decisions are resolved. Headless review never executes; print stays silent.

## Progress, Resume, and Checklists

Keep resume context in the README. [Optional support files](README.md#plan-file-shape) do not replace `Plan:`.

## Todo Extraction and Execution

Numbered steps in `Plan:` end at the next heading. Keep only concrete steps there. Extraction preserves action verbs, multilingual text and inline-code wording; fenced examples and structural placeholders are ignored. Execute persists approval before restoring tools. `[DONE:n]` is progress, not proof. Even zero-todo plans need [verified settlement](EXECUTION_VERIFICATION.md#settlement-and-re-planning). Clean completion is quiet and does not auto-index.

## Traceability



<!-- dotdotgod:traceability-links:start version=1 source=json-dotdotgod -->
<!-- generated: do not edit manually -->

### Traceability Links

- Implemented by:
  - [packages/pi/extensions/plan-mode/decision-wizard.ts](../../../packages/pi/extensions/plan-mode/decision-wizard.ts)
  - [packages/pi/extensions/plan-mode/components/decision-wizard.ts](../../../packages/pi/extensions/plan-mode/components/decision-wizard.ts)
  - [packages/pi/extensions/plan-mode/controllers/decision-wizard.ts](../../../packages/pi/extensions/plan-mode/controllers/decision-wizard.ts)
  - [packages/pi/extensions/plan-mode/index.ts](../../../packages/pi/extensions/plan-mode/index.ts)
  - [packages/pi/extensions/plan-mode/controllers/mode-lifecycle.ts](../../../packages/pi/extensions/plan-mode/controllers/mode-lifecycle.ts)
  - [packages/pi/extensions/plan-mode/controllers/plan-artifact.ts](../../../packages/pi/extensions/plan-mode/controllers/plan-artifact.ts)
  - [packages/pi/extensions/plan-mode/controllers/context-shaping.ts](../../../packages/pi/extensions/plan-mode/controllers/context-shaping.ts)
  - [packages/pi/extensions/plan-mode/controllers/context-orchestration.ts](../../../packages/pi/extensions/plan-mode/controllers/context-orchestration.ts)
  - [packages/cli/src/context/impact-state.mjs](../../../packages/cli/src/context/impact-state.mjs)
  - [packages/pi/extensions/plan-mode/controllers/review-gates.ts](../../../packages/pi/extensions/plan-mode/controllers/review-gates.ts)
  - [packages/pi/extensions/plan-mode/components/plan-mode-components.ts](../../../packages/pi/extensions/plan-mode/components/plan-mode-components.ts)
  - [packages/pi/extensions/plan-mode/controllers/execution-flow.ts](../../../packages/pi/extensions/plan-mode/controllers/execution-flow.ts)
  - [packages/pi/extensions/plan-mode/controllers/execution-progress.ts](../../../packages/pi/extensions/plan-mode/controllers/execution-progress.ts)
  - [packages/pi/extensions/plan-mode/prompts.ts](../../../packages/pi/extensions/plan-mode/prompts.ts)
  - [packages/pi/extensions/plan-mode/utils.ts](../../../packages/pi/extensions/plan-mode/utils.ts)
  - [packages/cli/assets/workflows/plan.md](../../../packages/cli/assets/workflows/plan.md)
  - [packages/pi/extensions/plan-mode/execution-intent.ts](../../../packages/pi/extensions/plan-mode/execution-intent.ts)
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
  - `PLAN-MODE-REVIEW-001` — Plan review confirms decision batches before separate execution approval (sections: 2, implementedBy: 8, verifiedBy: 5, relatedDocs: 1)
  - `PLAN-MODE-RESUME-001` — Durable plans provide resume context, optional support files, and checklist state (sections: 1, implementedBy: 3, verifiedBy: 1, designDecisions: 1)
  - `PLAN-MODE-EXECUTION-001` — Execution starts only after review and settles after verification (sections: 1, implementedBy: 3, verifiedBy: 1, relatedDocs: 2)

<!-- dotdotgod:traceability-links:end -->

```json dotdotgod
{"kind":"spec","implementedBy":["packages/pi/extensions/plan-mode/decision-wizard.ts","packages/pi/extensions/plan-mode/components/decision-wizard.ts","packages/pi/extensions/plan-mode/controllers/decision-wizard.ts","packages/pi/extensions/plan-mode/index.ts","packages/pi/extensions/plan-mode/controllers/mode-lifecycle.ts","packages/pi/extensions/plan-mode/controllers/plan-artifact.ts","packages/pi/extensions/plan-mode/controllers/context-shaping.ts","packages/pi/extensions/plan-mode/controllers/context-orchestration.ts","packages/cli/src/context/impact-state.mjs","packages/pi/extensions/plan-mode/controllers/review-gates.ts","packages/pi/extensions/plan-mode/components/plan-mode-components.ts","packages/pi/extensions/plan-mode/controllers/execution-flow.ts","packages/pi/extensions/plan-mode/controllers/execution-progress.ts","packages/pi/extensions/plan-mode/prompts.ts","packages/pi/extensions/plan-mode/utils.ts","packages/cli/assets/workflows/plan.md","packages/pi/extensions/plan-mode/execution-intent.ts"],"verifiedBy":["packages/pi/test/decision-wizard.test.ts","packages/pi/test/plan-mode-utils.test.ts","packages/pi/test/planning-context.test.ts","docs/test/README.md","docs/test/manual-smoke/CROSS_AGENT_ADAPTERS.md","packages/pi/test/plan-mode-execution-intent.test.ts"],"relatedDocs":["docs/spec/plan-mode/README.md","docs/spec/PLAN_MODE_TOOL_SETTINGS.md","docs/spec/IMPACT_RANKING_CONFIG.md"],"contracts":[{"id":"PLAN-MODE-CONTEXT-001","title":"Planning context shaping manages advisory impact and reference context","sections":["Planning Context Shaping"],"implementedBy":["packages/pi/extensions/plan-mode/controllers/context-shaping.ts","packages/pi/extensions/plan-mode/controllers/context-orchestration.ts","packages/pi/extensions/plan-mode/utils.ts"],"verifiedBy":["packages/pi/test/plan-mode-utils.test.ts","packages/pi/test/planning-context.test.ts"],"relatedDocs":["docs/spec/plan-mode/README.md","docs/spec/IMPACT_RANKING_CONFIG.md"]},{"id":"PLAN-MODE-REVIEW-001","title":"Plan review confirms decision batches before separate execution approval","sections":["Plan Review Choice","Pre-Approval Evidence"],"implementedBy":["packages/pi/extensions/plan-mode/decision-wizard.ts","packages/pi/extensions/plan-mode/components/decision-wizard.ts","packages/pi/extensions/plan-mode/controllers/decision-wizard.ts","packages/pi/extensions/plan-mode/controllers/review-gates.ts","packages/pi/extensions/plan-mode/index.ts","packages/pi/extensions/plan-mode/controllers/plan-artifact.ts","packages/pi/extensions/plan-mode/plan-evidence.ts","packages/pi/extensions/plan-mode/execution-intent.ts"],"verifiedBy":["packages/pi/test/decision-wizard.test.ts","packages/pi/test/plan-mode-utils.test.ts","packages/pi/test/plan-mode-extension.test.ts","packages/pi/test/plan-mode-evidence.test.ts","packages/pi/test/plan-mode-execution-intent.test.ts"],"relatedDocs":["docs/spec/PLAN_MODE_TOOL_SETTINGS.md"]},{"id":"PLAN-MODE-RESUME-001","title":"Durable plans provide resume context, optional support files, and checklist state","sections":["Progress, Resume, and Checklists"],"implementedBy":["packages/pi/extensions/plan-mode/controllers/plan-artifact.ts","packages/pi/extensions/plan-mode/utils.ts","packages/cli/assets/workflows/plan.md"],"verifiedBy":["packages/pi/test/plan-mode-utils.test.ts"],"relatedDocs":[],"designDecisions":["docs/arch/DOCS_STRUCTURE.md"]},{"id":"PLAN-MODE-EXECUTION-001","title":"Execution starts only after review and settles after verification","sections":["Todo Extraction and Execution"],"implementedBy":["packages/pi/extensions/plan-mode/controllers/execution-flow.ts","packages/pi/extensions/plan-mode/controllers/execution-progress.ts","packages/pi/extensions/plan-mode/index.ts"],"verifiedBy":["packages/pi/test/plan-mode-utils.test.ts"],"relatedDocs":["docs/spec/plan-mode/README.md","docs/spec/plan-mode/EXECUTION_VERIFICATION.md"]}],"designDecisions":["docs/arch/EXTENSION_ARCHITECTURE.md","docs/arch/CODE_CONVENTIONS.md"]}
```
