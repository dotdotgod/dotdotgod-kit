# Plan Mode Execution Verification

An assistant claim is not proof. Approved saved plans and chat proposals use the same verification gate, even with no todos.

## Saved Plan Contract

Saved plans use `<docRoot>/plan/<task-slug>/README.md`. In either source, list runnable `## Verification` checks as backticked bullets or single lines in shell/untagged fences. Use env references, not secrets. The parser deduplicates up to 100 checks and supports `&&`, not pipes, redirects or substitutions. Plain chat prose declares no checks or steps; source edit debt still applies.

Under `## Re-plan If`, list concrete invalidating conditions. Use `[REPLAN: <reason>]` on observation or `[BLOCKED: <reason>]` for user input; tags in code are ignored.

## Review and Approval

One saved README read supplies preview, queue, steps and checks; unreadable or escaped paths never fall back to chat. [Reopening an offer](WORKFLOW.md#plan-review-choice) validates the same source again and starts a fresh review without carrying approval. Only a fresh Execute choice can approve: it rechecks the canonical path and bytes, or the exact branch entry and SHA-256 of canonical chat text. Stale reviews or changed sources do not approve. Persist the marker and executing checkpoint before handoff; write failure keeps planning restricted. Only re-approval of the same path or chat entry/digest carries debt.

## Observed Evidence

Branch-scoped v2 `executionEvidence` stores the attempt, mutually exclusive `planPath` or `chatProposal: { entryId, digest }`, contract hash/count, revisions, bounded edited paths, debt, last check and observed-turn flag. Chat markers and checkpoints omit proposal text, including todo wording. Commands, output and signal prose are not evidence; compiled checks and run state stay in RAM.

- **Edits:** Successful observed edit/write results advance the revision. Source/config, recognized extensionless files (e.g. `Makefile`), and runtime prompts/skills (e.g. `SKILL.md` and package Markdown) also create substantive debt. Plain docs, including `docs/spec/`, only stale explicit checks. Plan/archive, generated/cache directories, and invalid or external paths are excluded. External editors, shell writes, and user `!` commands are not observed.
- **Checks:** Required passes must match the current edit revision. A substantive pass at or after the latest source edit clears source debt; carried debt needs a substantive pass at the current revision. Recognized test, lint, typecheck, build, validate and verify runners can supply substantive evidence; docs validation does not test code.
- **Receipts:** Normalize native `bash` and structured dotdotgod MCP `execute` results; match argv, effective cwd and env assignments. Contradictory bash status or invalid MCP envelopes give no pass; one malformed MCP row does not invalidate valid rows. Timeouts, aborts, capture limits and unconfirmed receipts are not passes.
- **Ordering:** Consume each admitted result once, rejecting stale attempt/generation or edit revision. Parallel MCP batches apply passes first, with at most one strike per check per call. An overlapping V2 can keep independent pass credit without clearing V1's failure. A non-passing retry invalidates the required check's prior credit; non-check commands do not alter the last check.

## Settlement and Re-planning

The agent works autonomously and repairs failed checks within scope. On success it reports changed files, passing commands, and any caveats or manual checks.

The `agent_before_settle` gate evaluates in this order:

1. Outside `executing`, do nothing.
2. On host abort or error, pause if an execution turn was observed or its handoff dispatched; otherwise do nothing.
3. Without an observed execution turn, do nothing. Approval alone never completes or continues execution.
4. On `[REPLAN]`, return to planning.
5. On 4 consecutive failures of the same confirmed check, return to planning. Aborted or unconfirmed receipts are not failure strikes.
6. On `[BLOCKED]`, pause for user input.
7. If no todos, verification debt, missing current-revision checks, or unresolved non-passing last check remain, stage completion.
8. Defer to an existing host continuation or pending messages when the host can continue.
9. If the progress fingerprint is unchanged since the last automatic continuation, pause with `no_progress`.
10. If 10 automatic continuations have already been issued in this run, pause with `budget_exhausted`.
11. Otherwise append a hidden continuation prompt to the existing staged entries and request continuation.

`[DONE:n]` records progress, not proof. Pause stays in `executing`; reply to continue or use `/dd:plan <reason>` to revise. Escalation (`executing` → `planning`) preserves progress/debt while restricting tools and revoking execution authority before awaiting child revocation. Re-approval is required. `agent_settled` persists `off` before clearing state, only for the current attempt/generation with `aborted === false`. A missing boolean or failed checkpoint leaves execution active. No completion popup or automatic indexing.

## Status and Delivery

One `plan-mode` footer slot shows `⏸ plan` in planning/reviewing, and `📋 N/M` (or `📋 exec` without todos) in execution. Append `· Vp/k` for explicit checks, `· verify` for substantive debt, and `(a/10)` for auto-continuations, e.g. `📋 1/3 · V0/2 · verify (1/10)`. Pauses replace those suffixes with `· blocked` or `· paused`; the latter covers `no_progress`, `budget_exhausted`, `aborted`, and `error`. The footer never prints edit revisions and clears on completion.

TUI/RPC use UI notifications. The three non-UI channels all require `!hasUI && mode !== "print"` and do not trigger a turn:

1. Settle stop/re-plan notices stage in `agent_before_settle` and flush once in `agent_settled`. A late abort suppresses a stop notice, not an already committed re-plan.
2. Idle recovery emits after its restricted-planning checkpoint; ordinary `/tree` freshness warnings need no write.
3. A saved-plan review can report pending-decision status without opening a dialog or granting execution.

Print mode sends none of these custom messages, preserving the final assistant message on stdout. The `context` hook always strips execution-status messages; planning instructions survive only in planning/reviewing. Execution prompts require the current `attemptId`; continuation prompts also require a positive current `activeRunId` matching their `runId`.

## Branch Restore

Restore uses only the current branch and never saved tool selections. Execution requires a matching marker, valid saved path or exact uncompacted chat entry/digest, and matching check hash/count. Non-aborted step progress is replayed only for the matching attempt; pass freshness is reset. Valid `/tree` execution warns without a write. Headless/print startup and branch restore never resume chat execution. A validated chat identity survives headless recovery only for debt, without progress or authority. Missing or changed sources and corrupt evidence recover without trusting invalid chat identity. Compaction is checked before tools or user bash. Missing execution evidence does not trigger legacy progress replay. Old advisory gate items and controller aliases are ignored. Recovery checkpoints before notice and requires fresh Execute.

## Traceability



<!-- dotdotgod:traceability-links:start version=1 source=json-dotdotgod -->
<!-- generated: do not edit manually -->

### Traceability Links

- Implemented by:
  - [packages/pi/extensions/plan-mode/execution-evidence.ts](../../../packages/pi/extensions/plan-mode/execution-evidence.ts)
  - [packages/pi/extensions/plan-mode/controllers/execution-evidence.ts](../../../packages/pi/extensions/plan-mode/controllers/execution-evidence.ts)
  - [packages/pi/extensions/plan-mode/controllers/execution-flow.ts](../../../packages/pi/extensions/plan-mode/controllers/execution-flow.ts)
  - [packages/pi/extensions/plan-mode/presentation.ts](../../../packages/pi/extensions/plan-mode/presentation.ts)
  - [packages/pi/extensions/plan-mode/chat-proposal.ts](../../../packages/pi/extensions/plan-mode/chat-proposal.ts)
- Verified by:
  - [packages/pi/test/plan-mode-execution-verification.test.ts](../../../packages/pi/test/plan-mode-execution-verification.test.ts)
  - [packages/pi/test/plan-mode-execution-presentation.test.ts](../../../packages/pi/test/plan-mode-execution-presentation.test.ts)
  - [packages/pi/test/plan-mode-execution-handlers.test.ts](../../../packages/pi/test/plan-mode-execution-handlers.test.ts)
- Related docs:
  - [docs/spec/plan-mode/WORKFLOW.md](WORKFLOW.md)
  - [docs/spec/plan-mode/DEBUG_AND_ARCHIVE.md](DEBUG_AND_ARCHIVE.md)
- Design decisions:
  - [docs/arch/EXTENSION_ARCHITECTURE.md](../../arch/EXTENSION_ARCHITECTURE.md)
- Contracts:
  - `PLAN-MODE-VERIFICATION-001` — Plan execution settles only after observed verification or pauses for re-planning (sections: 5)

<!-- dotdotgod:traceability-links:end -->

```json dotdotgod
{"kind":"spec","implementedBy":["packages/pi/extensions/plan-mode/execution-evidence.ts","packages/pi/extensions/plan-mode/controllers/execution-evidence.ts","packages/pi/extensions/plan-mode/controllers/execution-flow.ts","packages/pi/extensions/plan-mode/presentation.ts","packages/pi/extensions/plan-mode/chat-proposal.ts"],"verifiedBy":["packages/pi/test/plan-mode-execution-verification.test.ts","packages/pi/test/plan-mode-execution-presentation.test.ts","packages/pi/test/plan-mode-execution-handlers.test.ts"],"relatedDocs":["docs/spec/plan-mode/WORKFLOW.md","docs/spec/plan-mode/DEBUG_AND_ARCHIVE.md"],"designDecisions":["docs/arch/EXTENSION_ARCHITECTURE.md"],"contracts":[{"id":"PLAN-MODE-VERIFICATION-001","title":"Plan execution settles only after observed verification or pauses for re-planning","sections":["Review and Approval","Observed Evidence","Settlement and Re-planning","Status and Delivery","Branch Restore"]}]}
```
