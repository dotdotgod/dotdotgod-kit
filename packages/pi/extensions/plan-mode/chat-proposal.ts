import { createHash } from "node:crypto";
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import { getMessageText, isAssistantMessage } from "./runtime/messages.ts";

export const MAX_CHAT_PROPOSAL_BYTES = 24 * 1024;
export interface ChatProposalIdentity { entryId: string; digest: string }
export interface ChatProposal extends ChatProposalIdentity { markdown: string }
export type ChatProposalFailure = "proposal_too_large" | "invalid_chat_proposal";

function isChatEntryId(value: unknown): value is string {
	return typeof value === "string" && value.trim() !== "" && value.length <= 200 && !/\p{Cc}/u.test(value);
}

export function isChatProposalIdentity(value: unknown): value is ChatProposalIdentity {
	return value !== null && typeof value === "object" && Object.keys(value).length === 2
		&& "entryId" in value && isChatEntryId(value.entryId)
		&& "digest" in value && typeof value.digest === "string" && /^[0-9a-f]{64}$/.test(value.digest);
}

export function sameExecutionTarget(prior: { planPath?: string; chatProposal?: ChatProposalIdentity } | undefined,
	next: { planPath?: string; chatProposal?: ChatProposalIdentity }): boolean {
	if (next.planPath !== undefined) return prior?.planPath === next.planPath;
	return next.chatProposal !== undefined && prior?.chatProposal?.entryId === next.chatProposal.entryId
		&& prior.chatProposal.digest === next.chatProposal.digest;
}

export function findChatProposalCandidates(entries: readonly unknown[], entryId?: string): {
	candidate?: ChatProposal; reason?: ChatProposalFailure; lastAssistantTurn?: string;
} {
	// Pi's getBranch retains summarized history; only the latest compaction's kept tail is eligible.
	type Entry = { type?: string; id?: unknown; message?: AgentMessage; firstKeptEntryId?: unknown; targetId?: unknown };
	const branch = entries as readonly Entry[];
	let compacted = branch.length - 1;
	while (compacted >= 0 && branch[compacted]?.type !== "compaction") compacted--;
	const firstKept = compacted === -1 ? 0 : branch.findIndex(entry => isChatEntryId(entry?.id) && entry.id === branch[compacted]?.firstKeptEntryId);
	for (let i = branch.length - 1; i >= (firstKept < 0 ? compacted + 1 : firstKept); i--) {
		const entry = branch[i];
		if (entry?.type !== "message" || entry.message?.role !== "assistant"
			|| (entryId !== undefined && entry.id !== entryId)) continue;
		if (isChatEntryId(entry.id) && branch.slice(i + 1).some(later => later.type === "context_edit" && later.targetId === entry.id)) return {};
		// The newest assistant reply is the only implicit candidate, even if ineligible.
		if (!isAssistantMessage(entry.message)) return {};
		const { stopReason } = entry.message;
		if (stopReason !== undefined && stopReason !== "stop") return {};
		if (entry.message.content.some(block => !block || (block.type === "text" && typeof block.text !== "string"))) {
			return { reason: "invalid_chat_proposal" };
		}
		const normalized = getMessageText(entry.message).replace(/\r\n?/g, "\n");
		if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/.test(normalized)) return { reason: "invalid_chat_proposal" };
		const markdown = normalized.trim();
		if (!markdown) return {};
		if (Buffer.byteLength(markdown, "utf8") > MAX_CHAT_PROPOSAL_BYTES) return { reason: "proposal_too_large" };
		if (!isChatEntryId(entry.id)) return { lastAssistantTurn: markdown };
		return { candidate: { entryId: entry.id, digest: createHash("sha256").update(markdown, "utf8").digest("hex"), markdown }, lastAssistantTurn: markdown };
	}
	return {};
}

export function fenceChatProposal(markdown: string): string {
	const longest = Math.max(2, ...(markdown.match(/`+/g) ?? []).map(run => run.length));
	const fence = "`".repeat(longest + 1);
	return `${fence}\n${markdown}\n${fence}`;
}

export function resolveChatProposal(entries: readonly unknown[], identity: ChatProposalIdentity): ChatProposal | undefined {
	const { candidate } = findChatProposalCandidates(entries, identity.entryId);
	return candidate?.digest === identity.digest ? candidate : undefined;
}
