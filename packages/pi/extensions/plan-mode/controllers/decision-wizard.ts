import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { readFileSync } from "node:fs";
import { DecisionWizardComponent, type WizardScreenResult } from "../components/decision-wizard.ts";
import { DecisionWizardState, type DecisionWizardResult } from "../decision-wizard.ts";
import { summarizeDiscussionQueue } from "../plans.ts";
import { selectWizardPage } from "./decision-wizard-pages.ts";
import { resolveValidatedPlanPath } from "./plan-artifact.ts";

const unreadablePlan = "Plan Mode remains active. Cannot read the saved plan; restore it before review.";
const changedPlan = "Plan or review changed. Draft answers discarded; review the current plan again.";

type WizardFallbackAction = (
	{ kind: "edit" | "option"; index: number } |
	{ kind: "confirm" | "back" | "cancel" | "custom" | "next" }
) & { label: string };

const actionLabel = (action: WizardFallbackAction) => action.label;

async function fallbackScreen(ctx: ExtensionContext, state: DecisionWizardState, isCurrent: () => boolean): Promise<WizardScreenResult | undefined> {
	if (state.summary) {
		const summary = state.items.map((item, index) => `${item.id}: ${item.question}\nAnswer: ${state.answer(index)?.value ?? "Not answered"}`).join("\n\n");
		const edits = state.items.map((item, index) => ({ kind: "edit" as const, index, label: `Edit ${item.id}` }));
		const choice = await selectWizardPage<WizardFallbackAction>(ctx, `Review answers — not execution approval\n\n${summary}`, [
			...edits, { kind: "confirm", label: "Confirm answers" }, { kind: "back", label: "Back" }, { kind: "cancel", label: "Cancel" },
		], isCurrent, actionLabel);
		switch (choice?.kind) {
			case undefined:
			case "cancel": return { action: "cancel" };
			case "confirm": return state.confirm();
			case "back": state.back(); break;
			case "edit": state.edit(choice.index); break;
		}
		return undefined;
	}
	const item = state.current!;
	const options = item.options.map((option, index) => ({ kind: "option" as const, index, label: `${index + 1}. ${option.label}: ${option.text}` }));
	const title = [`Question ${state.index + 1}/${state.items.length}: ${item.question}`, item.why && `Why: ${item.why}`, item.affects && `Affects: ${item.affects}`, item.verificationImpact && `Verification: ${item.verificationImpact}`, `Answer: ${state.answer()?.value ?? "Not answered"}`, ...options.map(actionLabel)].filter(Boolean).join("\n");
	const choice = await selectWizardPage<WizardFallbackAction>(ctx, title, [
		...options, { kind: "custom", label: "Other / custom answer" }, { kind: "back", label: "Back" },
		{ kind: "next", label: "Next" }, { kind: "cancel", label: "Cancel" },
	], isCurrent, actionLabel);
	switch (choice?.kind) {
		case undefined:
		case "cancel": return { action: "cancel" };
		case "custom": return { action: "custom" };
		case "back": state.back(); break;
		case "next":
			if (!state.next()) ctx.ui.notify("Choose an answer before Next.", "warning");
			break;
		case "option": state.choose(choice.index); state.next(); break;
	}
	return undefined;
}

export function describePendingPlanDecisions(cwd: string, planPath: string): string {
	const file = resolveValidatedPlanPath(cwd, planPath);
	if (!file) return unreadablePlan;
	try {
		const markdown = readFileSync(file.target, "utf8");
		const queue = summarizeDiscussionQueue(markdown);
		const questions = queue.unresolved.map((item) => `${item.id}: ${item.question}`).join("\n");
		return `Plan Mode remains active. Interactive execution approval is required for ${file.planPath}.${questions ? `\nUnanswered decisions:\n${questions}` : ""}`;
	} catch {
		return unreadablePlan;
	}
}

export async function promptForDecisionWizard(
	ctx: ExtensionContext,
	planPath: string | undefined,
	isCurrent: () => boolean,
	review?: { bytes: Buffer; queue: ReturnType<typeof summarizeDiscussionQueue> },
): Promise<DecisionWizardResult | undefined> {
	if (!planPath) return undefined;
	const file = resolveValidatedPlanPath(ctx.cwd, planPath);
	if (!file) {
		ctx.ui.notify(unreadablePlan, "warning");
		return { action: "cancel" };
	}
	// A missing/unreadable saved plan must never look like a cleared queue.
	const snapshot = review?.bytes ?? readFileSync(file.target);
	const queue = review?.queue ?? summarizeDiscussionQueue(snapshot.toString("utf8"));
	if (!queue.blocksExecutionReview) return undefined;
	if (!ctx.hasUI) {
		ctx.ui.notify(`Unanswered plan decisions: ${queue.unresolved.map((item) => `${item.id}: ${item.question}`).join("; ")}. Remain in Plan Mode.`, "warning");
		return { action: "cancel" };
	}
	const state = new DecisionWizardState(queue.unresolved);
	// Older supported Pi hosts omit mode; their RPC custom() returns undefined.
	const mode = (ctx as ExtensionContext & { mode?: string }).mode;
	let fallback = mode !== undefined && mode !== "tui";
	const current = () => {
		if (!isCurrent()) return false;
		const fresh = resolveValidatedPlanPath(ctx.cwd, file.planPath);
		try {
			return fresh !== undefined && snapshot.equals(readFileSync(fresh.target));
		} catch {
			return false;
		}
	};
	while (current()) {
		let result: WizardScreenResult | undefined;
		if (fallback) result = await fallbackScreen(ctx, state, current);
		else {
			try {
				result = await ctx.ui.custom<WizardScreenResult>((tui, theme, _keybindings, done) =>
					new DecisionWizardComponent(state, theme, done, () => tui.requestRender(), () => tui.terminal.rows),
				{ overlay: true, overlayOptions: { width: "100%", maxHeight: "100%", margin: 0, anchor: "bottom-center" } });
				// Undefined custom results represent dismissal, never queue clearance.
				if (!result) {
					if (mode === "tui") return { action: "cancel" };
					fallback = true;
					continue;
				}
			} catch {
				if (!current()) break;
				ctx.ui.notify("Decision wizard unavailable; using sequential selectors.", "warning");
				fallback = true;
				continue;
			}
		}
		if (!current()) break;
		if (result?.action === "custom") {
			const draft = state.answer();
			const answer = await ctx.ui.editor(`Answer question ${state.index + 1}/${state.items.length}`, draft?.optionLabel ? "" : draft?.value ?? "");
			if (!current()) break;
			if (answer !== undefined) {
				if (state.custom(answer)) state.next();
				else ctx.ui.notify("Enter a non-empty answer or cancel to choose an option.", "warning");
			}
		} else if (result) return result;
	}
	ctx.ui.notify(changedPlan, "warning");
	return { action: "cancel" };
}
