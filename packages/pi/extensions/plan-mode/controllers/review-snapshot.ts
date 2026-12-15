import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolveChatProposal, type ChatProposalIdentity } from "../chat-proposal.ts";
import { extractPlanVerificationContract, type ReviewSnapshotResult } from "../execution-evidence.ts";
import { extractPlanEvidence, summarizeDiscussionQueue } from "../plans.ts";
import { normalizeRelativeCwd } from "../runtime/evidence-paths.ts";
import { extractTodoItems } from "../todos.ts";
import { resolveValidatedPlanPath } from "./plan-artifact.ts";

export type ReviewSnapshot = Extract<ReviewSnapshotResult, { ok: true }>;
export const savedReviewSources = new WeakMap<ReviewSnapshot, { bytes: Buffer; target: string }>();

export type ReviewIdentity = ({ kind: "chat" } & ChatProposalIdentity)
	| { kind: "saved"; planPath: string; target: string; digest: string };

export function captureReviewIdentity(snapshot: ReviewSnapshot): ReviewIdentity {
	if (snapshot.chatProposal) return { kind: "chat", ...snapshot.chatProposal };
	const { target, bytes } = savedReviewSources.get(snapshot)!;
	return { kind: "saved", planPath: snapshot.planPath!, target, digest: createHash("sha256").update(bytes).digest("hex") };
}

export function matchesReviewIdentity(snapshot: ReviewSnapshot, identity: ReviewIdentity): boolean {
	const actual = captureReviewIdentity(snapshot);
	return actual.kind === "saved" && identity.kind === "saved"
		? actual.planPath === identity.planPath && actual.target === identity.target && actual.digest === identity.digest
		: actual.kind === "chat" && identity.kind === "chat" && actual.entryId === identity.entryId && actual.digest === identity.digest;
}

export function loadReviewSnapshot(cwd: string, candidate?: string): ReviewSnapshotResult {
	const file = resolveValidatedPlanPath(cwd, candidate);
	if (!file) return { ok: false, reason: "invalid_path" };
	let bytes: Buffer;
	try {
		bytes = readFileSync(file.target);
	} catch {
		return { ok: false, reason: "unreadable" };
	}
	const snapshot = compileReview(cwd, bytes.toString("utf8"), { planPath: file.planPath });
	if (snapshot.ok) savedReviewSources.set(snapshot, { bytes, target: file.target });
	return snapshot;
}

export function loadChatReviewSnapshot(ctx: ExtensionContext, identity: ChatProposalIdentity): ReviewSnapshotResult {
	const proposal = resolveChatProposal(ctx.sessionManager.getBranch(), identity);
	return proposal ? compileReview(ctx.cwd, proposal.markdown, { chatProposal: { entryId: proposal.entryId, digest: proposal.digest } })
		: { ok: false, reason: "changed_during_review" };
}

function compileReview(cwd: string, markdown: string, source: { planPath: string } | { chatProposal: ChatProposalIdentity }): ReviewSnapshotResult {
	try {
		const discussionQueue = summarizeDiscussionQueue(markdown);
		if ("chatProposal" in source && discussionQueue.blocksExecutionReview) return { ok: false, reason: "chat_requires_saved_plan" };
		const verificationContract = extractPlanVerificationContract(markdown, cwd, path => normalizeRelativeCwd(cwd, path));
		if (!verificationContract.ok) return { ok: false, reason: "malformed_verification" };
		return {
			...source, ok: true, markdown, discussionQueue, todos: extractTodoItems(markdown),
			verificationContract, verificationCount: verificationContract.checks.length, evidence: extractPlanEvidence(markdown),
		};
	} catch {
		return { ok: false, reason: "unexpected_error" };
	}
}

export function isReviewSourceFresh(ctx: ExtensionContext, snapshot: ReviewSnapshot): boolean {
	if (snapshot.chatProposal) return resolveChatProposal(ctx.sessionManager.getBranch(), snapshot.chatProposal) !== undefined;
	const source = savedReviewSources.get(snapshot);
	const fresh = resolveValidatedPlanPath(ctx.cwd, snapshot.planPath);
	try {
		return !!(fresh && source?.target === fresh.target && source.bytes.equals(readFileSync(fresh.target)));
	} catch { return false; }
}

