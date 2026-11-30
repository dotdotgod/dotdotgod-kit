# Plan Mode Workflow

## Planning Context Shaping

Initial impact and references are advisory. [Use focused memory and review impact](README.md#planning-context).

## Plan Sizing

Answer read and explanation requests directly; do not write a plan for them. [Save planning work](README.md#plan-file-shape) under the active plan root. An explicitly offered chat proposal can still be reviewed; explicit checks apply.

## Plan Review Choice

A finished plan can be presented without a command, including after `/dd:plan <request>`. The planning-only `present_plan` tool signals the source:

- `chat`: use the successful final assistant proposal from the same turn, not tool arguments or an older reply.
- `saved`: use the exact active plan README path, resolved inside the configured plan root. Never substitute another file or chat for an invalid named target.
- `previous`: reopen the last plan or proposal actually offered, not the latest assistant prose.

A valid presentation opens review once. Investigation results, explanations, questions, draft edits and touched files do not open review on their own. An invalid, interrupted or superseded presentation does not open review. `/dd:plan <saved-README-path>` presents that exact plan immediately when idle, without waiting for a planning turn or the classifier.

After Keep chatting or dismissal, ask in ordinary chat to see the choice again. Recognized review intent can reopen the retained offer directly. If classification is disabled, abstains, or fails, a functioning planning assistant can use `previous` to re-present the exact offer, even after an intervening advisory reply. Reopening revalidates the source and creates a fresh review, not a replay of the old choice. Missing, replaced or changed sources, an unavailable chat entry, or a stale branch, session or mode do not fall back to another proposal.

Optional idle [intent detection](../DECISION_CONFIG.md#plan-mode-intent) can route a review request, never approve execution. A named intent matches only its exact active slug. An explicitly offered chat presentation has its own review. A recognized review request with no clearly identified or bound target starts a fresh plan from that request, without listing or choosing existing plans. The planning assistant chooses a descriptive ASCII kebab-case slug (at most 64 characters) for `<documentation.root>/plan/<task-slug>/README.md`, for example `deployment-rollback-checks`. If the directory already exists, it can retry with a different slug or a short suffix such as `-2`. Plan Mode locks the first valid, unused path before the host write; later attempts for that request must use the same path. A successful write binds follow-up edits to the new plan folder. Report the new path (or actual save failure); do not present or execute it in that authoring turn. The path goes through Pi's normal file-write tool and its host checks. Preflight refuses to reuse or overwrite an existing destination, even if it is empty or was left by a failed write. The host write is not atomic with that check. A missing named plan reports the miss without substituting. Abstention or failure does not itself open review.

Typed classifiers must select `request_review` with probability at least 0.55 and a lead of at least 0.10 over the runner-up, or no review opens. A target lead below 0.10 leaves the target unresolved. For `named`, only an offered active slug can bind: no match gives `missing_named`; a slug probability below 0.55 or lead below 0.10 gives `ambiguous`. The exact slug is matched again against active plans before review. A chat target without a proposal gives `ambiguous` if active plans exist, otherwise no review. Display confidence is not used.

Chat review binds the selected kept branch entry and canonical text; it does not infer readiness from visible prose. Successful visible text is newline-normalized and trimmed; C0/C1 controls and DEL (except LF/tab) and proposals over 24 KiB are rejected. The TUI shows the full canonical text; RPC/native fallback pages through it before offering the final choices. Open decisions require a saved plan and the [wizard](DECISION_WIZARD.md); malformed checks block review. Only fresh [Execute](EXECUTION_VERIFICATION.md#review-and-approval) grants authority. Headless cannot approve; print stays silent.

Final review offers only **Execute** and **Keep chatting** for both saved plans and chat proposals. Execute starts one handoff without another confirmation. Keep chatting, Esc, or a non-affirmative selector result returns to restricted planning without sending a synthetic turn. Request revisions in ordinary chat.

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
