import { PLAN_DIRECTORY, isActivePlanPath, isArchivePath } from "./runtime/paths.ts";
import type { PlanExecutionTargetHint } from "./execution-intent.ts";
import type { ChatProposalIdentity } from "./chat-proposal.ts";
export { extractPlanEvidence, formatPlanEvidenceCount, formatPlanEvidenceSummary } from "./plan-evidence.ts";
export type { PlanEvidenceRow, PlanEvidenceSummary } from "./plan-evidence.ts";
export type {
	PlanExecutionDecision,
	PlanExecutionHandoff,
	PlanModeUserMessageDeliveryOptions,
	PlanReviewAction,
	PlanReviewChoice,
	PlanReviewDisplayMarkdownOptions,
	PlanReviewFileReader,
	PlanReviewMarkdown,
	PlanReviewScrollState,
} from "./plan-review.ts";
export {
	PLAN_REVIEW_ACTIONS,
	PLAN_REVIEW_MIN_BODY_LINES,
	buildPlanExecutionDecision,
	buildPlanExecutionHandoff,
	buildPlanReviewDisplayMarkdown,
	buildPlanReviewFallbackPrompt,
	buildPlanReviewMarkdown,
	buildPlanReviewTitle,
	formatPlanReviewCounts,
	getNextPlanReviewActionIndex,
	getPlanReviewActionChoice,
	getPlanReviewBodyViewportLines,
	getPlanReviewScrollState,
	getPlanReviewVisibleBodyLines,
	mapPlanReviewFallbackChoice,
	buildPlanReviewFallbackOptions,
	resolvePlanReviewFallbackChoice,
	planModeFollowUpDeliveryOptions,
} from "./plan-review.ts";

export type DiscussionQueueItemState = "open" | "answered" | "deferred" | "research_requested" | "plan_revision_requested" | "accepted_risk";

export interface DiscussionQueueOption {
	label: string;
	text: string;
	recommended: boolean;
}

export interface DiscussionQueueItem {
	id: string;
	type: string;
	flags: string[];
	question: string;
	why?: string;
	affects?: string;
	verificationImpact?: string;
	status: DiscussionQueueItemState;
	checked: boolean;
	options: DiscussionQueueOption[];
	order: number;
}

export interface DiscussionQueueSummary {
	items: DiscussionQueueItem[];
	unresolved: DiscussionQueueItem[];
	blocksExecutionReview: boolean;
}

export interface PlanRefinementPromptOptions {
	planPath?: string | undefined;
	userFeedback?: string | undefined;
	context?: string | undefined;
}

export interface PlanExecutionTargetBindingInput {
	intentTarget: PlanExecutionTargetHint;
	currentPlanPath?: string | undefined;
	pendingPlanChoicePath?: string | undefined;
	activePlanPaths: readonly string[];
	chatCandidate?: ChatProposalIdentity | undefined;
}

export type ReviewTarget = { kind: "saved"; planPath: string } | ({ kind: "chat" } & ChatProposalIdentity);
export type PlanExecutionTargetResolution =
	| { status: "resolved"; target: ReviewTarget }
	| { status: "ambiguous"; candidates: ReviewTarget[] }
	| { status: "missing"; missingNamedTarget?: true };

const DISCUSSION_QUEUE_RESOLVED_STATES = new Set<DiscussionQueueItemState>(["answered", "deferred", "accepted_risk"]);
const DISCUSSION_QUEUE_STATE_VALUES = new Set<DiscussionQueueItemState>(["open", "answered", "deferred", "research_requested", "plan_revision_requested", "accepted_risk"]);

function normalizeDiscussionQueueState(value: string | undefined, checked: boolean): DiscussionQueueItemState {
	const normalized = value?.trim().toLowerCase().replace(/[\s-]+/g, "_") as DiscussionQueueItemState | undefined;
	if (normalized && DISCUSSION_QUEUE_STATE_VALUES.has(normalized)) return normalized;
	return checked ? "answered" : "open";
}

function isDiscussionQueueResolved(item: DiscussionQueueItem): boolean {
	// Explicit required deferral remains blocking even if a legacy writer checked it.
	if (item.status === "deferred" && item.flags.includes("blocks-execute-review")) return false;
	return item.checked || DISCUSSION_QUEUE_RESOLVED_STATES.has(item.status);
}

function parseDiscussionQueueOption(line: string): DiscussionQueueOption | undefined {
	const optionMatch = line.match(/^\s*-\s+([A-Za-z0-9]+)\s*[:.)-]\s*(.+)$/);
	if (!optionMatch?.[1] || !optionMatch?.[2]) return undefined;
	const text = optionMatch[2].trim();
	return {
		label: optionMatch[1].trim(),
		text,
		recommended: false,
	};
}

function applyRecommendedOptionLabels(options: DiscussionQueueOption[], labels: ReadonlySet<string>): void {
	for (const option of options) option.recommended = labels.has(option.label.toLowerCase());
}

function parseRecommendedOptionLabels(value: string): Set<string> {
	return new Set(value.split(/[,\s]+/).map((label) => label.trim().toLowerCase()).filter(Boolean));
}

export function extractDiscussionQueueItems(markdown: string): DiscussionQueueItem[] {
	const lines = markdown.split(/\r?\n/);
	const sectionStart = lines.findIndex((line) => /^#{2,6}\s+Discussion Queue\s*$/i.test(line.trim()));
	if (sectionStart < 0) return [];
	const items: DiscussionQueueItem[] = [];
	let current: DiscussionQueueItem | undefined;
	let inOptions = false;
	let explicitStatus: DiscussionQueueItemState | undefined;
	let recommendedOptionLabels = new Set<string>();
	const flush = () => {
		if (!current) return;
		current.status = explicitStatus ?? current.status;
		applyRecommendedOptionLabels(current.options, recommendedOptionLabels);
		items.push(current);
		current = undefined;
		inOptions = false;
		explicitStatus = undefined;
		recommendedOptionLabels = new Set<string>();
	};

	for (let i = sectionStart + 1; i < lines.length; i += 1) {
		const line = lines[i] ?? "";
		if (/^#{1,6}\s+/.test(line.trim())) break;
		const itemMatch = line.match(/^\s*-\s+\[([ xX])]\s+(Q[A-Za-z0-9_-]+)\s+([^:]+):\s*(.+)$/);
		if (itemMatch?.[2] && itemMatch[3] && itemMatch[4]) {
			flush();
			const checked = itemMatch[1]?.toLowerCase() === "x";
			const meta = itemMatch[3].trim().split(/\s+/).filter(Boolean);
			const [type = "discussion", ...flags] = meta;
			recommendedOptionLabels = new Set<string>();
			current = {
				id: itemMatch[2],
				type,
				flags,
				question: itemMatch[4].trim(),
				status: normalizeDiscussionQueueState(undefined, checked),
				checked,
				options: [],
				order: items.length,
			};
			continue;
		}
		if (!current) continue;
		const fieldMatch = line.match(/^\s+-\s+([A-Za-z][A-Za-z\s]+):\s*(.*)$/);
		if (fieldMatch?.[1]) {
			const key = fieldMatch[1].trim().toLowerCase().replace(/\s+/g, "-");
			const value = fieldMatch[2]?.trim() ?? "";
			inOptions = key === "options";
			if (key === "why") current.why = value;
			else if (key === "affects") current.affects = value;
			else if (key === "verification-impact") current.verificationImpact = value;
			else if (key === "status") explicitStatus = normalizeDiscussionQueueState(value, current.checked);
			else if (key === "recommended" || key === "recommended-option") recommendedOptionLabels = parseRecommendedOptionLabels(value);
			continue;
		}
		if (inOptions) {
			const option = parseDiscussionQueueOption(line);
			if (option) current.options.push(option);
		}
	}
	flush();
	return items;
}

export function summarizeDiscussionQueue(markdown: string): DiscussionQueueSummary {
	const items = extractDiscussionQueueItems(markdown);
	const unresolved = items.filter((item) => !isDiscussionQueueResolved(item));
	return { items, unresolved, blocksExecutionReview: unresolved.length > 0 };
}


export function buildPlanReviewRefinePrompt(options: PlanRefinementPromptOptions): string {
	const target = options.planPath ?? "the active plan";
	const feedback = options.userFeedback?.trim() || "Refine the plan based on the user's review choice.";
	const context = options.context?.trim();
	return [
		`Refine ${target} before execution.`,
		context ? `Current plan context:\n${context}` : undefined,
		`User refinement feedback:\n${feedback}`,
		"Update the durable plan markdown and keep Plan Mode active until execution approval.",
	].filter((section): section is string => Boolean(section)).join("\n\n");
}

export function getCurrentPlanReadmePath(path: string): string | undefined {
	const normalized = path.replace(/^@/, "").replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+/g, "/");
	const prefix = `${PLAN_DIRECTORY}/`;
	if (!normalized.startsWith(prefix)) return undefined;
	const match = normalized.slice(prefix.length).match(/^([a-z0-9]+(?:-[a-z0-9]+)*)\/(?:README\.md|[A-Z0-9]+(?:_[A-Z0-9]+)*\.md)$/);
	if (!match?.[1]) return undefined;
	return `${PLAN_DIRECTORY}/${match[1]}/README.md`;
}

export function bindPlanExecutionTarget(input: PlanExecutionTargetBindingInput): PlanExecutionTargetResolution {
	const active = [...new Set(input.activePlanPaths)];
	const { target, planSlug } = input.intentTarget;
	const saved = (planPath: string): ReviewTarget => ({ kind: "saved", planPath });
	const resolved = (target: ReviewTarget): PlanExecutionTargetResolution => ({ status: "resolved", target });
	const missing = { status: "missing" } as const;
	const missingNamed = { ...missing, missingNamedTarget: true } as const;
	if (target === "missing_named") return missingNamed;
	if (target === "named") {
		const matched = active.find(path => path.split("/").at(-2) === planSlug);
		return matched ? resolved(saved(matched)) : missingNamed;
	}
	const chat = input.chatCandidate && { kind: "chat" as const, entryId: input.chatCandidate.entryId, digest: input.chatCandidate.digest };
	const bound = [input.pendingPlanChoicePath, input.currentPlanPath].find(path => path && active.includes(path));
	if (target === "chat_proposal") {
		if (!chat) return missing;
		return bound ? { status: "ambiguous", candidates: [saved(bound), chat] } : resolved(chat);
	}
	if (target !== "ambiguous" && bound) return resolved(saved(bound));
	const candidates = [...(chat ? [chat] : []), ...active.map(saved)];
	if (!candidates.length) return missing;
	return candidates.length === 1 && target !== "ambiguous" ? resolved(candidates[0]!) : { status: "ambiguous", candidates };
}

export function extractPathMentions(text: string): string[] {
	const paths: string[] = [];
	const seen = new Set<string>();
	const re = /(?:^|[\s`"'(:])(@?\.?[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+)(?=$|[\s`"'),.;:])/g;
	let match;
	while ((match = re.exec(text)) !== null) {
		const raw = match[1];
		if (!raw) continue;
		const normalized = raw.replace(/^@/, "").replace(/^\.\//, "").replace(/\/+/g, "/");
		if (normalized.includes("..") || normalized.endsWith("/")) continue;
		if (!/[.][A-Za-z0-9]+$/.test(normalized)) continue;
		if (!seen.has(normalized)) {
			seen.add(normalized);
			paths.push(normalized);
		}
	}
	return paths;
}

function isLikelyImpactTarget(path: string): boolean {
	const normalized = path.replace(/^@/, "").replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+/g, "/");
	if (!normalized || normalized.startsWith(".") || normalized.includes("..")) return false;
	if (isActivePlanPath(normalized) || isArchivePath(normalized)) return false;
	if (normalized.startsWith(".dotdotgod/") || normalized.startsWith("node_modules/") || normalized.startsWith("dist/") || normalized.startsWith("build/") || normalized.startsWith("coverage/")) return false;
	return /[.][A-Za-z0-9]+$/.test(normalized);
}

export function selectPlanImpactPaths(
	cwd: string,
	latestRequest: string | undefined,
	currentPlanPath: string | undefined,
	currentPlanContent: string | undefined,
	touchedPaths: readonly string[],
	pathExists: (cwd: string, path: string) => boolean,
	limit = 3,
): string[] {
	const candidates = [
		...extractPathMentions(latestRequest ?? ""),
		...extractPathMentions(currentPlanContent ?? ""),
		...(currentPlanPath ? [currentPlanPath] : []),
		...touchedPaths,
	];
	const selected: string[] = [];
	const seen = new Set<string>();
	for (const path of candidates) {
		const normalized = path.replace(/^@/, "").replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+/g, "/");
		if (seen.has(normalized) || !isLikelyImpactTarget(normalized) || !pathExists(cwd, normalized)) continue;
		seen.add(normalized);
		selected.push(normalized);
		if (selected.length >= limit) break;
	}
	return selected;
}

export function hasExplicitBracketReferences(text: string | undefined): boolean {
	return /\[\[[^\]\n]+\]\]/.test(text ?? "");
}

export function hasLikelyFuzzyReferences(text: string | undefined): boolean {
	const value = text ?? "";
	if (hasExplicitBracketReferences(value)) return true;
	if (/(?:^|\s)(?:[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+(?:#[A-Za-z0-9 _-]+)?|[A-Z0-9]{3,})(?=$|\s|[.,:;!?])/.test(value)) return true;
	if (/(?:^|\s)(?:\.?\/?(?:docs|packages|src|test|spec|arch|plan|archive)\/)?[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+(?:\.md)?(?:#[A-Za-z0-9 _-]+)?(?=$|\s|[.,:;!?])/.test(value)) return true;
	if (/[`"'][^`"'\n]{4,80}[`"']/.test(value)) return true;
	return false;
}
