import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { resolveChatProposal } from "./chat-proposal.ts";
import type { ExecutionEvidenceController } from "./controllers/execution-evidence.ts";
import type { ModeLifecycleController } from "./controllers/mode-lifecycle.ts";
import { PLAN_DIRECTORY } from "./runtime/paths.ts";

export type PlanModeRequestKind = "advisory" | "explicit_execution";

export async function projectPlanModeContext(messages: AgentMessage[], ctx: ExtensionContext, {
	mode, evidence, recover, buildChatPrompt,
}: {
	mode: ModeLifecycleController;
	evidence: ExecutionEvidenceController;
	recover: () => Promise<void>;
	buildChatPrompt: (markdown: string) => string;
}): Promise<{ messages: AgentMessage[] }> {
	const identity = mode.executing ? evidence.chatProposal : undefined;
	const proposal = identity && resolveChatProposal(ctx.sessionManager.getBranch(), identity);
	if (identity && !proposal) await recover();
	const filtered = filterPlanModeContext(
		messages, mode.planningEnabled, mode.executing ? evidence.attemptId : undefined, evidence.activeRunId,
	);
	if (proposal) filtered.push({
		role: "custom", customType: "plan-execution-context", display: false, timestamp: Date.now(),
		content: buildChatPrompt(proposal.markdown), details: { attemptId: evidence.attemptId },
	});
	return { messages: filtered };
}

function filterPlanModeContext(
	messages: AgentMessage[], planning: boolean, attemptId: string | undefined, runId: number,
): AgentMessage[] {
	return messages.filter(message => {
		if (message.role !== "custom") return true;
		switch (message.customType) {
			case "plan-mode-execution-status": return false;
			case "plan-mode-context": return planning;
			case "plan-execution-context":
			case "plan-execution-continue": {
				const details = message.details as { attemptId?: unknown; runId?: unknown } | undefined;
				return attemptId !== undefined && details?.attemptId === attemptId
					&& (message.customType !== "plan-execution-continue" || (runId > 0 && details?.runId === runId));
			}
			default: return true;
		}
	});
}

export function buildPlanModeRequestFraming(_latestRequest: string | undefined, kind: PlanModeRequestKind = "advisory", boundPlanPath?: string): string {
	if (kind === "explicit_execution") {
		return `Plan Mode request framing: the latest user request requests execution review of a saved plan, not execution approval. Confirm the target ${PLAN_DIRECTORY}/<task-slug>/README.md through the existing Plan Mode execution path before making source/code/config changes.`;
	}
	return `Plan Mode request framing: answer read or explanation requests directly, without writing or offering a plan. For planning work, ${boundPlanPath ? `make follow-up edits to the bound plan ${boundPlanPath} and report that path` : `save a plan document under ${PLAN_DIRECTORY}/<task-slug>/README.md`}. Never change source/code/config.`;
}

