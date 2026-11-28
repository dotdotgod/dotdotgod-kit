import { PLAN_DIRECTORY } from "./runtime/paths.ts";

export type PlanModeRequestKind = "advisory" | "explicit_execution";

export type PlanningInputSource = "interactive" | "rpc" | "extension";

export interface LatestPlanningRequestSelectionInput {
	source?: PlanningInputSource | undefined;
	currentRequest?: string | undefined;
	latestUserText?: string | undefined;
	pendingInlineRequest?: string | undefined;
}

export interface LatestPlanningRequestSelection {
	request?: string | undefined;
	pendingInlineRequest?: string | undefined;
	changed: boolean;
}

export function isPlanModeRuntimeRequest(text: string | undefined, source?: PlanningInputSource): boolean {
	const normalized = (text ?? "").trim();
	if (source !== undefined) return !normalized || source === "extension";
	return (
		!normalized ||
		normalized.includes("[PLAN MODE ACTIVE]") ||
		normalized.startsWith("Continue the latest Plan Mode request after planning-focused compaction.") ||
		normalized.startsWith("Continue the following Plan Mode request after planning-focused compaction.")
	);
}

export function selectLatestPlanningRequest(input: LatestPlanningRequestSelectionInput): LatestPlanningRequestSelection {
	const currentRequest = input.currentRequest;
	const latestUserText = input.latestUserText?.trim();
	const pendingInlineRequest = input.pendingInlineRequest?.trim();

	if (pendingInlineRequest) {
		if (latestUserText === pendingInlineRequest) {
			if (input.source === "extension") return { request: currentRequest, changed: true };
			if (isPlanModeRuntimeRequest(latestUserText, input.source)) return { request: currentRequest, pendingInlineRequest, changed: false };
			return {
				request: latestUserText,
				pendingInlineRequest: undefined,
				changed: currentRequest !== latestUserText || input.pendingInlineRequest !== undefined,
			};
		}
		return { request: currentRequest, pendingInlineRequest, changed: false };
	}

	if (!isPlanModeRuntimeRequest(latestUserText, input.source)) {
		return {
			request: latestUserText,
			pendingInlineRequest: undefined,
			changed: currentRequest !== latestUserText,
		};
	}

	return { request: currentRequest, pendingInlineRequest: undefined, changed: false };
}

export function buildPlanModeRequestFraming(_latestRequest: string | undefined, kind: PlanModeRequestKind = "advisory"): string {
	if (kind === "explicit_execution") {
		return `Plan Mode request framing: the latest user request requests execution review of a saved plan, not execution approval. Confirm the target ${PLAN_DIRECTORY}/<task-slug>/README.md through the existing Plan Mode execution path before making source/code/config changes.`;
	}
	return `Plan Mode request framing: treat the latest user request as advisory or planning work. Answer without source/code/config changes. Create or update a ${PLAN_DIRECTORY}/<task-slug>/README.md file only when durable implementation steps are needed.`;
}

