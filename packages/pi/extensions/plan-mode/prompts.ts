// @ts-expect-error The CLI memory subpath exports JavaScript without declarations.
import { joinDocRoot, normalizeDocumentationRoot } from "@dotdotgod/cli/memory/paths";
import { mcpTool } from "../shared/mcp.ts";
import { fenceChatProposal } from "./chat-proposal.ts";
import { MAX_CONSECUTIVE_CHECK_FAILURES, type SafeExecutionUxSummary } from "./execution-evidence.ts";
import { formatRemainingItemsSummary, formatSafeCheckRef } from "./presentation.ts";
import { PRESENT_PLAN_TOOL } from "./runtime/constants.ts";
import type { TodoItem } from "./todos.ts";

const DEFAULT_PLAN_MODE_TOOLS = [
	"read",
	"bash",
	mcpTool("project_impact"),
	mcpTool("impact_status"),
	"edit",
	"write",
	"grep",
	"find",
	"ls",
	"questionnaire",
	PRESENT_PLAN_TOOL,
	"web_search",
	"code_search",
	"fetch_content",
	"get_search_content",
];

export function parsePlanModeExtraTools(value: unknown): string[] {
	if (typeof value !== "string") return [];
	const seen = new Set<string>();
	return value
		.split(",")
		.map((tool) => tool.trim())
		.filter((tool) => /^[A-Za-z0-9_:-]+$/.test(tool))
		.filter((tool) => {
			if (seen.has(tool)) return false;
			seen.add(tool);
			return true;
		});
}

export function resolvePlanModeTools(extraTools: unknown, availableTools?: readonly string[]): string[] {
	const available = availableTools ? new Set(availableTools) : undefined;
	const seen = new Set<string>();
	const requested = [...DEFAULT_PLAN_MODE_TOOLS, ...parsePlanModeExtraTools(extraTools)];
	return requested.filter((tool) => {
		if (seen.has(tool)) return false;
		if (available && !available.has(tool)) return false;
		seen.add(tool);
		return true;
	});
}


const PLAN_INVESTIGATION_GUIDANCE = "Complete all verifiable codebase, docs, caller, and impact investigation before presenting the saved plan for review. Reserve the ## Discussion Queue for user-owned product, UX, or policy decisions, not facts you can verify in the repository.";

const PLAN_REVIEW_GUIDANCE = `To present a finished plan, call ${PRESENT_PLAN_TOOL} last: source saved with its exact README planPath, or source chat then give the complete proposal in the final reply. For requests to see the same offer again, use source previous and a brief final reply. Do not signal for drafts, research or questions. Execute approves; Keep chatting or dismissal stays in Plan Mode.`;

const PLAN_DECISION_GUIDANCE = `For saved plans, put user-owned open decisions under a ## Discussion Queue heading. Use rows like - [ ] Q1 scope blocks-execute-review: <question>, with indented - Why:, - Affects:, - Options: (nested - A: <choice> rows), - Recommended: A, - Verification impact:, and - Status: open fields. IDs must be unique. Required decisions use blocks-execute-review; deferring them does not authorize execution. The decision wizard collects options or custom answers and confirms them together before a single follow-up. Record confirmed answers with Status: answered and revise affected plan steps; preserve new or unresolved questions. Answer confirmation is not execution approval. Without interactive UI, surface unresolved questions in the final response and remain in planning.`;

const PLAN_EVIDENCE_GUIDANCE = `Use ## Evidence only if a saved-plan claim, if wrong, changes scope, safety, compatibility, or checks (no N/A stub). One row per unique ID: - E1 [Confirmed] <claim> | source: <rev:repo-relative-path:symbol-or-lines> | affects: <step/check>. Verdicts: Confirmed, Ruled out, Unverified. For Unverified verdicts, use gap: <missing fact, consequence, next check> instead of source. Evidence is advisory and never blocks approval. Ruling out B does not prove A; Discussion Queue answers are not technical proof. No invented citations, raw logs, literal secrets, or machine-local paths.
If splitting helps, note writable ownership, shared API dependencies in order, and per-step checks. For pivotal independent re-checks, reopen original sources from the original question and record conflicts or access failures; solo rereads are not independent, and no agents launch implicitly.`;

function buildPlanModeFullContextPrompt(allowedTools: string[], planDirectory: string): string {
	return `[PLAN MODE ACTIVE]
You are in Plan Mode. This is a planning-only exploration and design phase before code changes.

Restrictions:
- Allowed tools: ${allowedTools.join(", ")}
- Host-permitted reads are allowed without Plan Mode approval, including outside the workspace. Report read failures.
- edit/write are allowed only for plan Markdown under ${planDirectory}/<task-slug>/. Other paths cannot be unlocked in Plan Mode. Report save failures.
- Inside ${planDirectory}/, task directories must use kebab-case and Markdown filenames must use UPPER_SNAKE_CASE.md. AGENTS.md, CLAUDE.md, CODEX.md, symlinks, and multiply linked files cannot be edited.
- Forbidden: source/code/config mutation, including Markdown implementation edits. This planning policy is not a filesystem sandbox.
- Bash and MCP execution allow verified reads only. Unknown, write-capable, and general-purpose commands are denied without an approval prompt. Prefer native file tools and installed context tools.

Workflow:
1. Answer read and explanation requests without writing or offering a plan. For planning work, use the clearly identified or bound active plan, or a fresh plan if the target is unclear; do not ask the user to choose among existing plans.
2. Reuse loaded memory and the documentation map, then use focused query and README indexes to select maintained docs and verify conclusions in them.
3. Inspect the source needed to confirm targets and constraints.
4. Run impact review on likely changed files and refine targets, risks, and verification.
5. Save ${planDirectory}/<task-slug>/README.md with scope, targets, and required completion gates, and report its path. When asked to author a fresh plan, finish that request without presenting it for execution in the same turn.
6. Resolve blocking decisions and stop until the user chooses Execute in review. ${PLAN_REVIEW_GUIDANCE} Do not ask the user for another confirmation, to type a review command, or to disable Plan Mode.

Saved plan structure:
- ## Plan: concrete executable numbered steps only; do not include template headings or placeholders here.
- ## Verification: runnable commands in shell code fences or backticked single-command bullets, with expected observable outcomes. Use environment references like $API_TOKEN, no literal secrets.
- ## Re-plan If: concrete conditions that invalidate plan assumptions and require revising the plan rather than guessing.

${PLAN_INVESTIGATION_GUIDANCE}
${PLAN_DECISION_GUIDANCE}
${PLAN_EVIDENCE_GUIDANCE}
Use questionnaire for clarification before a saved plan exists and web tools only for required external evidence.`;
}

function buildPlanModeCompactContextPrompt(planDirectory: string): string {
	return `[PLAN MODE ACTIVE]
Compact reminder: Keep source, code, and config unchanged. Host-permitted reads need no Plan Mode approval; answer read and explanation requests without writing or offering a plan. Only edit/write active plan Markdown under ${planDirectory}/<task-slug>/. Use the identified or bound plan; if no target is clear, save a fresh ${planDirectory}/<task-slug>/README.md without a picker and report its path or the save failure. Unverified commands are denied without approval. ${PLAN_REVIEW_GUIDANCE} Use ## Plan: for numbered executable steps, ## Verification for runnable commands and expected results ($VAR references, no literal secrets), and ## Re-plan If for invalidated assumptions. Keep user decisions in Discussion Queue; required deferred items still block execution. The wizard confirms answers together, not execution. Record confirmed answers and preserve new questions.\n${PLAN_INVESTIGATION_GUIDANCE}\n${PLAN_EVIDENCE_GUIDANCE}`;
}

export function buildPlanModeContextPrompt(compact = false, allowedTools = DEFAULT_PLAN_MODE_TOOLS, documentationRoot = "docs", planDirectory?: string): string {
	const root = normalizeDocumentationRoot(documentationRoot);
	const route = planDirectory ?? (root !== null ? joinDocRoot(root, "plan") : "");
	if (!route) return "[PLAN MODE ACTIVE]\nNo safe plan directory is configured. Do not edit or write; report that saved planning is unavailable. Host-permitted reads and chat proposals remain available.";
	return compact ? buildPlanModeCompactContextPrompt(route) : buildPlanModeFullContextPrompt(allowedTools, route);
}

export function buildPlanExecutionContextPrompt(
	summary: SafeExecutionUxSummary,
	todos: readonly TodoItem[],
	options: { planDirectory: string; archiveDirectory: string; impactReminder?: string | undefined; chatProposal?: string },
): string {
	const remaining = todos.filter(todo => !todo.completed);
	const todoList = remaining.length > 0
		? remaining.map(todo => options.chatProposal ? `Step ${todo.step}` : `${todo.step}. ${todo.text}`).join("\n")
		: "No remaining tracked Plan: steps. Finish the approved scope and verify the result.";
	const { planPath, requiredCheckCount } = summary;
	const verification = requiredCheckCount > 0
		? `${options.chatProposal ? "The approved chat proposal" : planPath ?? "The active plan"} defines ${requiredCheckCount} required ## Verification ${requiredCheckCount === 1 ? "check" : "checks"}. Run them after the latest code/config edit and confirm they all pass.`
		: "Source/config edits require a passing substantive verification check after the latest edit.";
	const scope = options.chatProposal
		? `[EXECUTING APPROVED CHAT PROPOSAL - Full tool access enabled]\n\nApproved scope (proposal text):\n${fenceChatProposal(options.chatProposal)}`
		: `[EXECUTING PLAN - Full tool access enabled]\n\nActive plan: ${planPath ?? "unknown"}`;
	return `${scope}

Remaining plan steps:
${todoList}

Work through all steps autonomously in order. Diagnose and repair verification failures within the approved scope and re-run checks without pausing for intermediate check-ins unless genuinely [BLOCKED] or a ## Re-plan If condition holds. Include its [DONE:n] tag in the same response; final responses must include a tag for every step completed in that turn (e.g., [DONE:1] [DONE:2]). [DONE:n] tracks step progress only and does not prove verification passed.
${verification}
After modification or coding work, run dotdotgod validate for docs/project memory; it is not a substitute for code or feature tests. Prefer the local source CLI when available: node packages/cli/bin/dotdotgod.mjs validate . --include-local-memory --check-index. If pre-existing docs errors prevent a pass, report the failure and emit [BLOCKED: <reason>] or [REPLAN: <reason>] rather than claiming a pass or editing out-of-scope files.
On ${MAX_CONSECUTIVE_CHECK_FAILURES} consecutive failures of the same check, or if a ## Re-plan If condition holds, explain the observation and emit [REPLAN: <reason>] instead of guessing.
When user input, credentials, or out-of-scope approval is needed, explain what is needed and emit [BLOCKED: <reason>].
${options.chatProposal ? "" : `When implementation and verification are complete, move the task directory from ${options.planDirectory}/<task-slug>/ to ${options.archiveDirectory}/plan/<task-slug>/ as the final housekeeping step and include its [DONE:n] tag.\n`}When all steps and verification checks pass, conclude with one concise final result report covering changed files, verification commands run and passed, and any remaining caveats or manual checks.${options.impactReminder ? `\n\n${options.impactReminder}` : ""}`;
}

export function buildExecutionContinueMessage(summary: SafeExecutionUxSummary, nextAttempt: number): string {
	const { maxContinuations, remainingTodoSteps, editRevision, needsSubstantiveVerification, missingRequiredCheckIndices, planPath, lastCheck } = summary;
	const lines = [`[PLAN EXECUTION CONTINUATION ${nextAttempt}/${maxContinuations}]`];
	if (remainingTodoSteps.length) lines.push(`Remaining Plan steps: ${remainingTodoSteps.map(n => `#${n}`).join(", ")}.`);
	if (needsSubstantiveVerification) {
		lines.push(editRevision > 0
			? `Source/config edits remain unverified (edit r${editRevision}). Run a substantive verification check.`
			: "Unverified edit debt carried forward from prior execution/recovery without a passing substantive verification check yet.");
	}
	if (missingRequiredCheckIndices.length) {
		const missing = missingRequiredCheckIndices.map(index => formatSafeCheckRef({ kind: "plan", index })).join(", ");
		lines.push(`Missing Verification checks in ${planPath ?? "the active plan"}${editRevision > 0 ? ` for edit r${editRevision}` : ""}: ${missing}.`);
	}
	if (lastCheck && lastCheck.outcome !== "passed") {
		const ref = formatSafeCheckRef(lastCheck.ref);
		if (lastCheck.ref.kind !== "unconfirmed" && lastCheck.outcome !== "aborted" && lastCheck.consecutiveFailures > 0) {
			lines.push(`Last verification failed: ${ref} (attempt ${lastCheck.consecutiveFailures}/${MAX_CONSECUTIVE_CHECK_FAILURES}, outcome: ${lastCheck.outcome}). Diagnose and fix within the approved scope, then re-run ${ref}. If the same check reaches ${MAX_CONSECUTIVE_CHECK_FAILURES} consecutive failures or cannot pass, report the failing check and remaining work in your visible response and emit [REPLAN: <reason>].`);
		} else {
			lines.push(`Last verification did not confirm pass: ${ref} (outcome: ${lastCheck.outcome}). Re-run a concrete verification check within the approved scope.`);
		}
	}
	lines.push("Emit [REPLAN: <reason>] if plan assumptions no longer hold; emit [BLOCKED: <reason>] if user input or out-of-scope approval is required.");
	if (nextAttempt === maxContinuations) {
		lines.push(`Final auto-continuation (${nextAttempt}/${maxContinuations}): if execution still cannot complete, state what is verified, what remains unfinished, and what user action is needed in your visible response.`);
	}
	return lines.join("\n");
}

export function buildPlanReplanHandoffBlock(summary: SafeExecutionUxSummary): string | undefined {
	const { mode, planPath, todoCompleted, todoTotal, editRevision, replanTrigger, lastCheck, needsSubstantiveVerification, missingRequiredCheckIndices } = summary;
	if (mode !== "planning") return undefined;
	const hasFailedCheck = lastCheck && lastCheck.outcome !== "passed";
	if (!replanTrigger && !hasFailedCheck && !needsSubstantiveVerification && !missingRequiredCheckIndices.length && !todoCompleted) return undefined;
	const lines = ["[RE-PLAN / RECOVERY CONTEXT]"];
	if (planPath) lines.push(`Active plan: ${planPath}`);
	if (replanTrigger === "consecutive_failures") {
		const ref = lastCheck ? formatSafeCheckRef(lastCheck.ref) : "A verification check";
		lines.push(`${ref} failed ${lastCheck?.consecutiveFailures || MAX_CONSECUTIVE_CHECK_FAILURES} times consecutively${editRevision > 0 ? ` (edit r${editRevision})` : ""}.`);
	} else if (replanTrigger === "signal") {
		lines.push("Execution requested re-planning ([REPLAN]).");
	} else {
		lines.push("Execution progress or outstanding verification was carried forward.");
	}
	if (todoTotal > 0) lines.push(`Progress preserved: ${todoCompleted}/${todoTotal} steps.`);
	const remaining = formatRemainingItemsSummary(summary);
	if (remaining) lines.push(`Remaining: ${remaining}.`);
	lines.push("Revise the plan and obtain fresh Execute approval through plan review before mutating code.");
	return lines.join("\n");
}

export interface PlanningContextShapeTriggerState {
	mode: "off" | "planning" | "reviewing" | "executing";
	planningContextShapePending: boolean;
}

export function shouldShapePlanningContextOnAgentStart(state: PlanningContextShapeTriggerState): boolean {
	return state.mode === "planning" && state.planningContextShapePending;
}
