import type { ExtensionContext, TurnEndEvent } from "@earendil-works/pi-coding-agent";
import { findChatProposalCandidates, type ChatProposalFailure } from "../chat-proposal.ts";
import { PRESENT_PLAN_TOOL } from "../runtime/constants.ts";
import { getMessageText, isAssistantMessage } from "../runtime/messages.ts";
import type { ReviewIdentity } from "./review-snapshot.ts";

type PresentationResult = { identity: ReviewIdentity; pickBoundSaved: boolean }
	| { noticePath: string }
	| ChatProposalFailure;

export class PlanPresentation {
	private started = false;
	private sawUser = false;
	private signal?: { toolCallId: string; source: ReviewIdentity | "chat"; acknowledged: boolean };
	private savedUpdate?: string;
	private final?: { entryId: string; result: PresentationResult };
	private ready = false;

	constructor(private readonly isCurrent: (ctx: ExtensionContext) => boolean, private readonly inline: boolean) {}

	noteSavedUpdate(path: string): void {
		if (!this.inline) this.savedUpdate = path;
	}

	start(): boolean {
		if (this.started) return false;
		return this.started = true;
	}

	acceptUser(): boolean {
		if (this.sawUser) return false;
		return this.sawUser = true;
	}

	stage(ctx: ExtensionContext, toolCallId: string, source: ReviewIdentity | "chat"): void {
		if (!this.started || !this.isCurrent(ctx) || ctx.hasPendingMessages?.()) throw new Error("Plan presentation requires the current planning turn.");
		if (this.signal) throw new Error("Present a single plan as the last tool call of a planning turn.");
		this.signal = { toolCallId, source, acknowledged: false };
	}

	finishTurn(ctx: ExtensionContext, event: TurnEndEvent): boolean {
		if (!this.isCurrent(ctx) || event.outcome !== "completed" || this.final || ctx.hasPendingMessages?.()) return false;
		const signal = this.signal;
		if (!signal && (!this.savedUpdate || !isAssistantMessage(event.message) || event.message.stopReason === "toolUse")) return true;
		if (signal && !signal.acknowledged) {
			const [result] = event.toolResults;
			if (event.toolResults.length !== 1 || result?.toolCallId !== signal.toolCallId || result.toolName !== PRESENT_PLAN_TOOL || result.isError) return false;
			signal.acknowledged = true;
			return true;
		}
		if (event.continue || event.toolResults.length || !isAssistantMessage(event.message)
			|| event.message.stopReason !== "stop" || !getMessageText(event.message).trim()) return false;
		const entryId = event.messageEntryId;
		if (!entryId) return false;
		if (!signal) this.final = { entryId, result: { noticePath: this.savedUpdate! } };
		else if (signal.source === "chat") {
			const { candidate, reason } = findChatProposalCandidates(ctx.sessionManager.getBranch(), entryId);
			if (candidate) this.final = { entryId, result: { identity: { kind: "chat", entryId, digest: candidate.digest }, pickBoundSaved: true } };
			else if (reason) this.final = { entryId, result: reason };
			else return false;
		} else this.final = { entryId, result: { identity: signal.source, pickBoundSaved: false } };
		return true;
	}

	prepareSettlement(clean: boolean): void {
		this.ready = clean && !!this.final;
	}

	settle(ctx: ExtensionContext): PresentationResult | undefined {
		if (!this.ready || !this.final || !this.isCurrent(ctx) || ctx.hasPendingMessages?.()) return;
		// Turn-boundary callbacks can append journal entries after the persisted final message.
		const { entryId, result } = this.final;
		const branch = ctx.sessionManager.getBranch();
		const latest = branch.slice().reverse().find(entry => entry.type === "message"
			&& (entry.message.role === "assistant" || entry.message.role === "user"));
		if (latest?.id !== entryId || branch.some(entry => entry.type === "context_edit" && entry.targetId === entryId)) return;
		if (ctx.sessionManager.buildContextEntries?.().some(entry => entry.id === entryId) === false) return;
		return result;
	}
}
