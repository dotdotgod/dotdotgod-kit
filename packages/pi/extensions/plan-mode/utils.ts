/**
 * Pure utility functions for plan mode.
 * Extracted for testability.
 */

export type { TodoItem } from "./todos.ts";
export { extractTodoItems, markCompletedSteps } from "./todos.ts";

export {
	EMPTY_CONTRACT_HASH, classifyEditTrackingPath, classifyGenericVerification, computeExecutionProgressFingerprint,
	evaluateExecutionSettleGate, extractExecutionSignals,
	extractObservedCommandOutcomes, extractPlanVerificationContract, matchVerificationCommand,
	normalizeRelativeCwd, parseVerificationShellChain,
} from "./execution-evidence.ts";
export type {
	AllowlistedRunnerId, CompiledCommandUnit, CompiledVerificationCheck, EditPathClassification,
	ExecutionCompleteMetricPayload, ExecutionNoticeKind, ExecutionPauseState, ExecutionReplanTrigger,
	ExecutionSettleGateInput, ExecutionSignal, ObservedCommandOutcome, PendingCompletion, PendingNonUiStatusNotice,
	PersistedExecutionEvidenceSnapshot, PersistedLastCheckState, PlanReviewFailureReason, PlanVerificationContract,
	ReviewSnapshotResult, SafeCheckRef, SafeExecutionUxSummary, SettleGateDecision, SettleGateReason, VerificationCheckOutcome,
} from "./execution-evidence.ts";
export { validatePlanPath } from "./controllers/plan-artifact.ts";

export {
	normalizePlanCommandRequest,
	tokenizeShellCommand,
	isSafeCommand,
	getDotdotgodCliArgs,
	isDotdotgodCliCommand,
	isAutoAllowedDotdotgodPlanModeCommand,
	shouldAllowPlanModeBashCommand,
} from './tools.ts';

export type { PendingImpactItem } from "./impact.ts";
export {
	formatReferenceExpansionSummary,
	formatCompactImpactSummary,
	normalizeImpactPath,
	shouldTrackImpactPath,
} from "./impact.ts";

export type { PlanChoiceTriggerState, PlanningContextShapeTriggerState } from "./prompts.ts";
export {
	parsePlanModeExtraTools,
	resolvePlanModeTools,
	buildPlanModeContextPrompt,
	shouldShapePlanningContextOnAgentStart,
	shouldPromptForPlanChoice,
} from "./prompts.ts";

export type { LatestPlanningRequestSelection, LatestPlanningRequestSelectionInput, PlanModeRequestKind } from "./context.ts";
export {
	buildPlanModeRequestFraming,
	isPlanModeRuntimeRequest,
	selectLatestPlanningRequest,
} from "./context.ts";

export { parsePlanExecutionIntentResponse, buildPlanExecutionIntentMessages } from "./execution-intent.ts";

export type { DiscussionQueueItem, DiscussionQueueItemState, DiscussionQueueOption, DiscussionQueueSummary, PlanExecutionDecision, PlanExecutionTargetBindingInput, PlanExecutionTargetResolution, PlanModeUserMessageDeliveryOptions, PlanRefinementPromptOptions, PlanReviewAction, PlanReviewChoice, PlanReviewDisplayMarkdownOptions, PlanReviewFileReader, PlanReviewMarkdown, PlanReviewScrollState } from "./plans.ts";
export {
	PLAN_REVIEW_ACTIONS,
	PLAN_REVIEW_MIN_BODY_LINES,
	planModeFollowUpDeliveryOptions,
	buildPlanExecutionDecision,
	buildPlanExecutionHandoff,
	buildPlanReviewDisplayMarkdown,
	buildPlanReviewMarkdown,
	buildPlanReviewTitle,
	buildPlanReviewRefinePrompt,
	extractDiscussionQueueItems,
	mapPlanReviewFallbackChoice,
	buildPlanReviewFallbackOptions,
	resolvePlanReviewFallbackChoice,
	getNextPlanReviewActionIndex,
	getPlanReviewActionChoice,
	getPlanReviewBodyViewportLines,
	getPlanReviewScrollState,
	getPlanReviewVisibleBodyLines,
	summarizeDiscussionQueue,
	getCurrentPlanReadmePath,
	bindPlanExecutionTarget,
	extractPathMentions,
	selectPlanImpactPaths,
	hasExplicitBracketReferences,
	hasLikelyFuzzyReferences,
} from "./plans.ts";
