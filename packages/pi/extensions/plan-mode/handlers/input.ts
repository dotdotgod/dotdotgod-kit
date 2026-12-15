import type { ExtensionAPI, ExtensionContext, ExtensionHandler, InputEvent, InputEventResult } from "@earendil-works/pi-coding-agent";
import { findChatProposalCandidates, resolveChatProposal } from "../chat-proposal.ts";
import type { ModeLifecycleController } from "../controllers/mode-lifecycle.ts";
import type { PlanArtifactController } from "../controllers/plan-artifact.ts";
import type { ReviewIdentity } from "../controllers/review-snapshot.ts";
import { classifyPlanExecutionIntent } from "../execution-intent.ts";
import { bindPlanExecutionTarget, extractPathMentions, type ReviewTarget } from "../plans.ts";
import { truncateText } from "../runtime/messages.ts";
import { PLAN_DIRECTORY } from "../runtime/paths.ts";
import type { PlanPresentation } from "../controllers/plan-presentation.ts";
import { reportPlanAuthoringIssue, sendPendingDecisionNotice } from "./review.ts";

type TurnInput = { source: InputEvent["source"]; text: string; executionFraming: boolean; freshTurn?: boolean };

export class PlanningTurn {
  generation = 0;
  input: TurnInput | undefined;
  presentation: PlanPresentation | undefined;
  fresh = false;
  freshWriteId: string | undefined;

  captureReviewRequest(ctx: ExtensionContext, modeLifecycle: ModeLifecycleController, id = this.generation) {
    const generation = modeLifecycle.currentGeneration;
    const leaf = ctx.sessionManager.getLeafId?.();
    const fresh = () => this.generation === id && !ctx.signal?.aborted && ctx.sessionManager.getLeafId?.() === leaf;
    return { fresh, planning: () => fresh() && modeLifecycle.mode === "planning" && modeLifecycle.currentGeneration === generation };
  }
}

type OfferReview = (ctx: ExtensionContext, target: ReviewTarget, isCurrentInput: () => boolean, expected?: ReviewIdentity) => Promise<void>;

export function createInputHandler(
  pi: ExtensionAPI, turn: PlanningTurn, modeLifecycle: ModeLifecycleController, planArtifact: PlanArtifactController,
  review: { lastOffered: ReviewIdentity | undefined; offer: OfferReview }, persistState: () => void,
  classify: typeof classifyPlanExecutionIntent,
): ExtensionHandler<InputEvent, InputEventResult> {
  return async (event, ctx) => {
    const input: TurnInput = { source: event.source, text: event.text, executionFraming: false };
    turn.input = input;
    const id = ++turn.generation;
    const proceed = { action: "continue" } as const;
    const handled = { action: "handled" } as const;
    const inline = event.source === "extension" && truncateText(event.text) === planArtifact.pendingInlinePlanningRequest;
    if (modeLifecycle.mode !== "planning" || (event.source === "extension" && !inline) || event.streamingBehavior !== undefined
      || !ctx.isIdle() || !event.text.trim() || event.text.trimStart().startsWith("/")) return proceed;
    const plans = planArtifact.listActivePlanReadmes(ctx.cwd);
    const branch = ctx.sessionManager.getBranch();
    const retained = review.lastOffered;
    const candidate = retained?.kind === "chat" ? resolveChatProposal(branch, retained) : undefined;
    const { lastAssistantTurn } = findChatProposalCandidates(branch);
    const slug = (path: string) => path.split("/").at(-2)!;
    const boundPath = planArtifact.boundPlanPath;
    const current = turn.captureReviewRequest(ctx, modeLifecycle, id);
    const verdict = await classify(ctx, {
      userMessage: event.text,
      lastAssistantTurn,
      hasChatProposal: !!candidate,
      currentPlanSlug: boundPath && plans.includes(boundPath) ? slug(boundPath) : undefined,
      activePlanSlugs: plans.map(slug),
    });
    if (!current.planning()) return proceed;
    if (verdict.errorCode) {
      if (ctx.hasUI) ctx.ui.notify(`Plan intent check failed (${verdict.errorCode}); continuing in Plan Mode.`, "warning");
      pi.appendEntry("plan-mode-intent-error", { errorCode: verdict.errorCode, source: verdict.source });
      return proceed;
    }
    if (verdict.intent !== "request_review") return proceed;

    const activePlanPaths = planArtifact.listActivePlanReadmes(ctx.cwd);
    const bound = [planArtifact.boundPlanPath, planArtifact.currentPlanPath].find(path => path && activePlanPaths.includes(path));
    const retargetChat = retained?.kind === "chat" && !bound && (verdict.target === "unspecified" || verdict.target === "current");
    const reuseSaved = retained?.kind === "saved" && (verdict.target === "unspecified" || verdict.target === "current")
      && (!bound || bound === retained.planPath);
    const mentioned = extractPathMentions(event.text).filter(path => path.startsWith(`${PLAN_DIRECTORY}/`) && path.endsWith("/README.md"));
    const exact = verdict.target === "unspecified" && mentioned.length === 1 ? mentioned[0] : undefined;
    const resolution = exact ? (activePlanPaths.includes(exact)
      ? { status: "resolved" as const, target: { kind: "saved" as const, planPath: exact } }
      : { status: "missing" as const, missingNamedTarget: true })
      : reuseSaved ? { status: "resolved" as const, target: retained } : bindPlanExecutionTarget({
      intentTarget: retargetChat ? { ...verdict, target: "chat_proposal" } : verdict,
      currentPlanPath: planArtifact.currentPlanPath, pendingPlanChoicePath: bound,
      activePlanPaths, chatCandidate: retained?.kind === "chat" ? retained : undefined,
    });
    if (resolution.status === "missing" && resolution.missingNamedTarget) {
      reportPlanAuthoringIssue(pi, ctx, "The named active plan could not be found. No other plan was selected.");
      turn.input = undefined;
      return handled;
    }
    if (resolution.status !== "resolved") {
      try {
        planArtifact.beginFreshPlan(ctx.cwd, event.text);
        input.freshTurn = true;
        review.lastOffered = undefined;
        persistState();
        return proceed;
      } catch (error) {
        reportPlanAuthoringIssue(pi, ctx, `Could not start a new plan: ${String(error)}`);
        turn.input = undefined;
        return handled;
      }
    }
    if (!ctx.hasUI || ctx.mode === "print") {
      if (resolution.target.kind !== "saved") {
        input.executionFraming = true;
        return proceed;
      }
      sendPendingDecisionNotice(pi, ctx, resolution.target.planPath);
      turn.input = undefined;
      return handled;
    }
    const target = resolution.target;
    turn.input = undefined;
    await review.offer(ctx, target, current.fresh, retainedForTarget(target, retained));
    return handled;
  };
}

function retainedForTarget(target: ReviewTarget, retained: ReviewIdentity | undefined): ReviewIdentity | undefined {
  if (target.kind === "saved" && retained?.kind === "saved" && target.planPath === retained.planPath) return retained;
  if (target.kind === "chat" && retained?.kind === "chat" && target.entryId === retained.entryId && target.digest === retained.digest) return retained;
}
