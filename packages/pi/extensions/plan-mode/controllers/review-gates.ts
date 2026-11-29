import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { PlanReviewComponent } from "../components/plan-mode-components.js";
import { PLAN_REVIEW_ACTIONS } from "../plan-review.ts";
import { buildPlanReviewDisplayMarkdown, buildPlanReviewFallbackPrompt, buildPlanReviewFallbackOptions, resolvePlanReviewFallbackChoice, type PlanReviewChoice, type ReviewTarget } from "../plans.ts";
import { promptForDecisionWizard } from "./decision-wizard.ts";
import { selectWizardPage } from "./decision-wizard-pages.ts";
import { savedReviewSources, type ReviewSnapshot } from "./review-snapshot.ts";

export { canonicalPath } from "../policy/markdown.ts";
export { validatePlanPath } from "./plan-artifact.ts";
export { loadChatReviewSnapshot, loadReviewSnapshot } from "./review-snapshot.ts";

export class ReviewGateController {
	async selectReviewTarget(ctx: ExtensionContext, targets: readonly ReviewTarget[], preErrorEntryId?: string): Promise<ReviewTarget | undefined> {
		const offered = new Map(targets.map(target => [
			target.kind === "saved" ? `Saved plan: ${target.planPath}`
				: target.entryId === preErrorEntryId ? "Chat proposal: reply before intent error" : "Chat proposal: latest reply", target,
		]));
		const selected = await ctx.ui.select("Which target should be reviewed?", [...offered.keys(), "Cancel"]);
		return selected === undefined ? undefined : offered.get(selected);
	}

	promptForDiscussionQueue(ctx: ExtensionContext, snapshot: ReviewSnapshot, isCurrent: () => boolean) {
		if (!snapshot.planPath) return;
		return promptForDecisionWizard(ctx, snapshot.planPath, isCurrent, {
			bytes: savedReviewSources.get(snapshot)!.bytes, queue: snapshot.discussionQueue,
		});
	}

	async promptForPlanReviewChoice(ctx: ExtensionContext, snapshot: ReviewSnapshot, isCurrent: () => boolean): Promise<PlanReviewChoice | undefined> {
		if (!ctx.hasUI) return "cancel";
		const { planPath, todos, verificationCount, evidence, chatProposal } = snapshot;
		if (snapshot.discussionQueue.blocksExecutionReview) {
			ctx.ui.notify("Unanswered decisions remain. Review the plan's decision wizard before execution.", "warning");
			return "cancel";
		}
		const fallback = async () => {
			if (chatProposal) {
				const actions = PLAN_REVIEW_ACTIONS.filter(action => action.choice !== "cancel");
				const choice = await selectWizardPage(ctx, `Full chat proposal preview\n\n${snapshot.markdown}`, actions, isCurrent, action => action.label);
				return choice?.choice ?? "cancel";
			}
			if (!planPath) return "cancel";
			const options = buildPlanReviewFallbackOptions(todos.length);
			const selected = await ctx.ui.select(buildPlanReviewFallbackPrompt(planPath, todos.length, verificationCount, evidence), options.map(option => option.label));
			return resolvePlanReviewFallbackChoice(selected, options);
		};
		const mode = (ctx as ExtensionContext & { mode?: string }).mode;
		let choice: PlanReviewChoice | undefined;
		if (mode !== undefined && mode !== "tui") choice = await fallback();
		else {
			const markdown = buildPlanReviewDisplayMarkdown({
				planPath, todoCount: todos.length, verificationCount, evidence, review: { source: chatProposal ? "chat" : "file", markdown: snapshot.markdown },
			});
			try {
				choice = await ctx.ui.custom<PlanReviewChoice | undefined>(
					(_tui, theme, _keybindings, done) => new PlanReviewComponent(markdown, todos.length, theme, done, verificationCount, { evidence, omitEmptySteps: !!chatProposal }),
					{ overlay: true, overlayOptions: { width: "100%", maxHeight: "100%", margin: 0, anchor: "center" } },
				);
			} catch {
				ctx.ui.notify("Plan review UI unavailable; using fallback selector.", "warning");
				choice = await fallback();
			}
		}
		return choice;
	}
}
