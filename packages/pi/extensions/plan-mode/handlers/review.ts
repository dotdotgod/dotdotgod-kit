import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { buildDecisionWizardFollowUp } from "../decision-wizard.ts";
import { describePendingPlanDecisions } from "../controllers/decision-wizard.ts";
import { canSendNonUiStatus, type ExecutionFlowController } from "../controllers/execution-flow.ts";
import type { ModeLifecycleController } from "../controllers/mode-lifecycle.ts";
import { validatePlanPath, type PlanArtifactController } from "../controllers/plan-artifact.ts";
import { ReviewGateController } from "../controllers/review-gates.ts";
import { captureReviewIdentity, matchesReviewIdentity, loadChatReviewSnapshot, loadReviewSnapshot, type ReviewIdentity } from "../controllers/review-snapshot.ts";
import { formatPlanReviewFailureNotice } from "../presentation.ts";
import { planModeFollowUpDeliveryOptions, type ReviewTarget } from "../plans.ts";
import { PRESENT_PLAN_TOOL } from "../runtime/constants.ts";
import type { PlanningTurn } from "./input.ts";

export function reportPlanAuthoringIssue(pi: ExtensionAPI, ctx: ExtensionContext, message: string): void {
  if (ctx.hasUI) ctx.ui.notify(message, "warning");
  else pi.sendMessage({ customType: "plan-mode-review-notice", content: message, display: true });
}

export function notifyReviewFailure(ctx: ExtensionContext, reason: Parameters<typeof formatPlanReviewFailureNotice>[0]): void {
  const notice = formatPlanReviewFailureNotice(reason);
  ctx.ui.notify(notice.message, notice.level);
}

function loadTargetSnapshot(ctx: ExtensionContext, target: ReviewTarget) {
  return target.kind === "chat" ? loadChatReviewSnapshot(ctx, target) : loadReviewSnapshot(ctx.cwd, target.planPath);
}

export function sendPendingDecisionNotice(pi: ExtensionAPI, ctx: ExtensionContext, path: string): void {
  if (canSendNonUiStatus(ctx)) pi.sendMessage({
    customType: "plan-decisions-pending", content: describePendingPlanDecisions(ctx.cwd, path), display: true,
  }, { triggerTurn: false });
}

export function createReviewFlow(
  pi: ExtensionAPI, turn: PlanningTurn, modeLifecycle: ModeLifecycleController, planArtifact: PlanArtifactController,
  executionFlow: ExecutionFlowController, persistState: () => void, updateStatus: (ctx: ExtensionContext) => void,
  syncPlanModeTools: () => void,
) {
  const reviewGates = new ReviewGateController();
  const review = { lastOffered: undefined as ReviewIdentity | undefined, offer: offerReview };

  async function offerReview(ctx: ExtensionContext, target: ReviewTarget, isCurrentInput: () => boolean, expected?: ReviewIdentity): Promise<void> {
    if (!isCurrentInput() || modeLifecycle.mode !== "planning") return;
    const interactive = ctx.hasUI && ctx.mode !== "print";
    const inferredPlanPath = target.kind === "saved" ? target.planPath : undefined;
    const snapshot = loadTargetSnapshot(ctx, target);
    if (expected?.kind === "saved" && (!snapshot.ok || !matchesReviewIdentity(snapshot, expected))) {
      if (interactive) notifyReviewFailure(ctx, "changed_during_review");
      return;
    }
    if (!interactive) {
      if (inferredPlanPath) sendPendingDecisionNotice(pi, ctx, inferredPlanPath);
      return;
    }
    if (!snapshot.ok) {
      notifyReviewFailure(ctx, snapshot.reason);
      if (inferredPlanPath && inferredPlanPath === planArtifact.pendingReviewPath) {
        planArtifact.pendingReviewPath = undefined;
        persistState();
      }
      return;
    }

    const reviewGeneration = modeLifecycle.beginReview();
    if (reviewGeneration === undefined) return;
    if (inferredPlanPath) planArtifact.pendingReviewPath = inferredPlanPath;
    const inputId = turn.generation;
    const boundPlanPath = planArtifact.inferPlanPath();
    updateStatus(ctx);
    const isCurrentReview = () => isCurrentInput() && modeLifecycle.isCurrentReview(reviewGeneration)
      && (target.kind === "saved" ? planArtifact.inferPlanPath() === target.planPath
        : snapshot.chatProposal?.entryId === target.entryId && snapshot.chatProposal.digest === target.digest
          && planArtifact.inferPlanPath() === boundPlanPath);
    const abandonStaleReview = () => {
      if (!modeLifecycle.isCurrentReview(reviewGeneration)) return;
      modeLifecycle.returnToPlanning();
      if (planArtifact.pendingReviewPath === inferredPlanPath) planArtifact.pendingReviewPath = undefined;
      updateStatus(ctx);
      persistState();
    };
    try {
      const queueResult = await reviewGates.promptForDiscussionQueue(ctx, snapshot, isCurrentReview);
      if (!isCurrentReview()) return abandonStaleReview();
      if (queueResult) {
        modeLifecycle.returnToPlanning();
        updateStatus(ctx);
        planArtifact.pendingReviewPath = undefined;
        const prompt = buildDecisionWizardFollowUp(
          inferredPlanPath,
          queueResult,
        );
        if (prompt)
          pi.sendUserMessage(prompt, planModeFollowUpDeliveryOptions());
        persistState();
        return;
      }

      const choice = await reviewGates.promptForPlanReviewChoice(ctx, snapshot, isCurrentReview, () => {
        if (isCurrentReview()) review.lastOffered = captureReviewIdentity(snapshot);
      });
      if (!isCurrentReview()) return abandonStaleReview();

      await executionFlow.handleReviewChoice(ctx, choice, snapshot, reviewGeneration, () => turn.generation === inputId && !ctx.signal?.aborted);
      if (modeLifecycle.executing) review.lastOffered = undefined;
    } catch {
      if (modeLifecycle.isCurrentReview(reviewGeneration)) {
        modeLifecycle.returnToPlanning();
        planArtifact.pendingReviewPath = undefined;
        syncPlanModeTools();
        updateStatus(ctx);
      }
      ctx.ui.notify("Plan review failed safely; execution was not started.", "warning");
    }
  }
  return review;
}

export function registerPresentationTool(
  pi: ExtensionAPI, turn: PlanningTurn, modeLifecycle: ModeLifecycleController, planArtifact: PlanArtifactController,
  review: Pick<ReturnType<typeof createReviewFlow>, "lastOffered">,
): void {
  pi.registerTool({
    name: PRESENT_PLAN_TOOL, label: "Present plan", exposure: "model-only", defaultActive: false,
    description: "Offer a finished saved plan, this turn's final chat proposal, or the previous exact offer for review. Does not approve execution. Call once, after all other work.",
    parameters: Type.Object({
      source: Type.Union([Type.Literal("saved"), Type.Literal("chat"), Type.Literal("previous")]),
      planPath: Type.Optional(Type.String({ description: "Exact active README path, only for source saved." })),
    }, { additionalProperties: false }),
    async execute(id, params, signal, _update, ctx) {
      if (!turn.presentation || turn.fresh || modeLifecycle.mode !== "planning" || signal?.aborted) throw new Error("Plan presentation requires an active planning turn.");
      const { source, planPath } = params;
      if (source !== "saved" && planPath !== undefined) throw new Error("planPath is only accepted with source saved.");
      let identity: ReviewIdentity | "chat";
      if (source === "chat") identity = "chat";
      else if (source === "previous") {
        if (!review.lastOffered) throw new Error("No previous plan offer is available. Present a new finished plan instead.");
        const snapshot = loadTargetSnapshot(ctx, review.lastOffered);
        if (!snapshot.ok || !matchesReviewIdentity(snapshot, review.lastOffered)) {
          throw new Error("The previous plan offer is no longer current. Present a new finished plan instead.");
        }
        identity = review.lastOffered;
      } else {
        const path = validatePlanPath(ctx.cwd, planPath);
        if (!path || !planArtifact.listActivePlanReadmes(ctx.cwd).includes(path)) throw new Error("Use the exact path to an active plan README.");
        const snapshot = loadReviewSnapshot(ctx.cwd, path);
        if (!snapshot.ok) throw new Error(formatPlanReviewFailureNotice(snapshot.reason).message);
        identity = captureReviewIdentity(snapshot);
      }
      turn.presentation.stage(ctx, id, identity);
      return { content: [{ type: "text", text: "Presentation recorded. Finish your reply; execution still requires the user's Execute choice." }], details: {} };
    },
  });
}
