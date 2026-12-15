import type { AgentStartEvent, AgentBeforeSettleEvent, AgentBeforeSettleEventResult, AgentSettledEvent, BeforeAgentStartEvent, BeforeAgentStartEventResult, ContextEvent, ContextEventResult, ExtensionAPI, ExtensionContext, ExtensionHandler, MessageStartEvent, TurnEndEvent, TurnEndEventResult, TurnStartEvent } from "@earendil-works/pi-coding-agent";
import { recordContextMetric } from "../../context-metrics/utils.ts";
import { buildPlanModeRequestFraming, projectPlanModeContext } from "../context.ts";
import type { ContextOrchestrationController } from "../controllers/context-orchestration.ts";
import type { ContextShapingController } from "../controllers/context-shaping.ts";
import type { ExecutionEvidenceController } from "../controllers/execution-evidence.ts";
import type { ExecutionFlowController } from "../controllers/execution-flow.ts";
import type { ExecutionProgressController } from "../controllers/execution-progress.ts";
import type { ModeLifecycleController } from "../controllers/mode-lifecycle.ts";
import type { PlanArtifactController } from "../controllers/plan-artifact.ts";
import { PlanPresentation } from "../controllers/plan-presentation.ts";
import { extractExecutionSignals, type SafeExecutionUxSummary } from "../execution-evidence.ts";
import { buildPlanExecutionContextPrompt, buildPlanModeContextPrompt, buildPlanReplanHandoffBlock, shouldShapePlanningContextOnAgentStart } from "../prompts.ts";
import { getMessageText, isAssistantMessage, truncateText } from "../runtime/messages.ts";
import { ARCHIVE_DIRECTORY, DOCUMENTATION_ROOT, PLAN_DIRECTORY } from "../runtime/paths.ts";
import type { PlanningTurn } from "./input.ts";
import { buildPendingImpactReminder } from "./impact.ts";
import { notifyReviewFailure, reportPlanAuthoringIssue, sendPendingDecisionNotice, type createReviewFlow } from "./review.ts";
import { hasLostChatSource, type createSessionHandlers } from "./session.ts";

export function createTurnHandlers(
  pi: ExtensionAPI, turn: PlanningTurn, modeLifecycle: ModeLifecycleController, planArtifact: PlanArtifactController,
  contextShaping: ContextShapingController, contextOrchestration: ContextOrchestrationController,
  executionProgress: ExecutionProgressController, executionEvidence: ExecutionEvidenceController, executionFlow: ExecutionFlowController,
  review: Pick<ReturnType<typeof createReviewFlow>, "offer">,
  session: Pick<ReturnType<typeof createSessionHandlers>, "recoverChatExecution" | "escalateToPlanning" | "getPlanModeTools" | "refreshPlanModePolicy" | "persistState">,
  executionSummary: () => SafeExecutionUxSummary, getContextDebugFlag: (name: string) => unknown,
  updateStatus: (ctx: ExtensionContext) => void,
) {
  const context: ExtensionHandler<ContextEvent, ContextEventResult> = (event, ctx) => projectPlanModeContext(event.messages, ctx, {
    mode: modeLifecycle,
    evidence: executionEvidence,
    recover: () => session.recoverChatExecution(ctx),
    buildChatPrompt: chatProposal => buildPlanExecutionContextPrompt(executionSummary(), executionProgress.todos, {
      planDirectory: PLAN_DIRECTORY, archiveDirectory: ARCHIVE_DIRECTORY,
      impactReminder: buildPendingImpactReminder(ctx), chatProposal,
    }),
  });

  const beforeStart: ExtensionHandler<BeforeAgentStartEvent, BeforeAgentStartEventResult> = async (event, ctx) => {
    // Pi 1.0 has no messageType; newer hosts distinguish custom turn triggers.
    const custom = (event as typeof event & { messageType?: string }).messageType === "custom";
    const input = !custom && turn.input?.text === event.prompt ? turn.input : undefined;
    if (!custom) turn.input = undefined;
    const inline = input?.source === "extension" && truncateText(input.text) === planArtifact.pendingInlinePlanningRequest;
    // Starting a turn invalidates any other input still waiting on a verdict.
    turn.generation += 1;
    turn.presentation = undefined;
    turn.fresh = input?.freshTurn === true;
    turn.freshWriteId = undefined;
    if (hasLostChatSource(ctx, modeLifecycle, executionEvidence)) await session.recoverChatExecution(ctx);
    else if (executionFlow.hasPendingChatHandoff) await session.escalateToPlanning(ctx);
    if (modeLifecycle.planningEnabled && !custom) {
      const request = input?.source === "extension" ? "" : truncateText(event.prompt ?? "");
      if (inline || (request && (request !== planArtifact.lastPlanningRequest || planArtifact.pendingInlinePlanningRequest))) {
        if (request) planArtifact.lastPlanningRequest = request;
        planArtifact.pendingInlinePlanningRequest = undefined;
        session.persistState();
      }
    }

    if (
      shouldShapePlanningContextOnAgentStart({
        mode: modeLifecycle.mode,
        planningContextShapePending: contextShaping.shapePending,
      })
    ) {
      contextShaping.shapePending = false;
      recordContextMetric(
        ctx,
        getContextDebugFlag,
        "plan-mode:initial-context-shape",
        { entryCount: ctx.sessionManager.getEntries().length },
      );
      if (modeLifecycle.planningEnabled && !modeLifecycle.executing) {
        contextOrchestration.refreshPlanningAdvisoryContext(ctx);
      }
      session.persistState();
    }

    const impactReminder = buildPendingImpactReminder(ctx);

    if (modeLifecycle.injectsPlanningPrompt) {
      if (!turn.fresh && modeLifecycle.mode === "planning" && !custom) {
        const id = turn.generation;
        const generation = modeLifecycle.currentGeneration;
        const sessionId = ctx.sessionManager.getSessionId();
        const cwd = ctx.cwd;
        turn.presentation = new PlanPresentation(current => turn.generation === id && modeLifecycle.currentGeneration === generation
          && modeLifecycle.mode === "planning" && !current.signal?.aborted && current.cwd === cwd && current.sessionManager.getSessionId() === sessionId, inline);
      }
      if (modeLifecycle.activeTools.length === 0)
        modeLifecycle.activeTools = session.getPlanModeTools();
      session.refreshPlanModePolicy(ctx.cwd);
      const baseContent = buildPlanModeContextPrompt(
        contextShaping.fullPromptInjected,
        modeLifecycle.activeTools,
        DOCUMENTATION_ROOT,
        PLAN_DIRECTORY,
      );
      const lockedPath = planArtifact.freshPlan?.path;
      const requestFraming = !PLAN_DIRECTORY ? undefined : turn.fresh
        ? [
          "The user requested plan review but did not identify a plan.",
          lockedPath
            ? `Author this plan only at ${lockedPath}. If you already saved it on an earlier attempt, read and edit that same file instead.`
            : `Pick a concise, descriptive ASCII kebab-case slug (at most 64 characters) from this request's topic and write ${PLAN_DIRECTORY}/<task-slug>/README.md (for example, deployment-rollback-checks). Use an unused slug or retry with a short suffix such as -2 on collision.`,
          "Do not pick, list, or change existing plans. Report the path after a successful save, or the actual save failure. Do not call present_plan or implement in this turn.",
        ].join(" ")
        : buildPlanModeRequestFraming(planArtifact.lastPlanningRequest, input?.executionFraming ? "explicit_execution" : "advisory", planArtifact.boundPlanPath);
      const content = [
        baseContent,
        requestFraming,
        contextShaping.advisorySummary,
        buildPlanReplanHandoffBlock(executionSummary()),
        impactReminder,
      ]
        .filter(Boolean)
        .join("\n\n");
      contextShaping.fullPromptInjected = true;
      session.persistState();
      return {
        message: {
          customType: "plan-mode-context",
          content,
          display: false,
        },
      };
    }

    if (modeLifecycle.injectsExecutionPrompt) {
      executionEvidence.beginRun();
      updateStatus(ctx);
      // The chat scope is injected by the transient context hook, not a persisted custom message.
      if (executionEvidence.chatProposal) return;
      return {
        message: {
          customType: "plan-execution-context",
          content: buildPlanExecutionContextPrompt(executionSummary(), executionProgress.todos, {
            planDirectory: PLAN_DIRECTORY, archiveDirectory: ARCHIVE_DIRECTORY, impactReminder,
          }),
          display: false,
          details: { attemptId: executionEvidence.attemptId },
        },
      };
    }

    if (impactReminder) {
      return {
        message: {
          customType: "impact-check-context",
          content: impactReminder,
          display: false,
        },
      };
    }
  };

  const start: ExtensionHandler<AgentStartEvent> = () => {
    // Retries and continuations start another low-level run without before_agent_start.
    if (turn.presentation && !turn.presentation.start()) turn.presentation = undefined;
  };

  const messageStart: ExtensionHandler<MessageStartEvent> = event => {
    if (turn.presentation && event.message.role === "user" && !turn.presentation.acceptUser()) turn.presentation = undefined;
  };

  const turnStart: ExtensionHandler<TurnStartEvent> = () => {
    if (!modeLifecycle.executing) return;
    executionEvidence.pendingCompletion = undefined;
    executionEvidence.pendingNonUiStatusNotice = undefined;
    executionEvidence.lastBeforeSettleOutcome = undefined;
  };

  const turnEnd: ExtensionHandler<TurnEndEvent, TurnEndEventResult> = async (event, ctx) => {
    if (turn.presentation && !turn.presentation.finishTurn(ctx, event)) turn.presentation = undefined;
    if (modeLifecycle.planningEnabled && !modeLifecycle.executing) {
      recordContextMetric(
        ctx,
        getContextDebugFlag,
        "plan-mode:turn-end",
        { entryCount: ctx.sessionManager.getEntries().length },
      );
    }

    if (!modeLifecycle.executing || !isAssistantMessage(event.message)
      || event.message.stopReason === "aborted" || event.message.stopReason === "error") return;
    const text = getMessageText(event.message);
    executionEvidence.markObservedExecutionTurn();
    executionProgress.markCompletedFromText(text);
    executionEvidence.recordExecutionSignal(extractExecutionSignals(text));
    updateStatus(ctx);
    session.persistState();
  };

  const beforeSettle: ExtensionHandler<AgentBeforeSettleEvent, AgentBeforeSettleEventResult> = (event, ctx) => {
    turn.presentation?.prepareSettlement(event.outcome === "completed" && !event.continue && !event.context.pendingMessages.length);
    return executionFlow.handleBeforeSettle(event, ctx);
  };

  const settled: ExtensionHandler<AgentSettledEvent> = async (event, ctx) => {
    const finished = turn.presentation;
    const authoring = turn.fresh;
    turn.presentation = undefined;
    turn.fresh = false;
    turn.freshWriteId = undefined;
    executionFlow.handleSettled(event, ctx);
    if (authoring && !planArtifact.freshPlan?.saved) {
      reportPlanAuthoringIssue(pi, ctx, `Plan was not saved: ${planArtifact.freshPlan?.path ?? "no new plan path was written"}.`);
    }
    if ((event as typeof event & { aborted?: boolean }).aborted !== false) return;
    const offer = finished?.settle(ctx);
    if (!offer) return;
    if (typeof offer === "string") {
      if (ctx.hasUI && ctx.mode !== "print") notifyReviewFailure(ctx, offer);
      return;
    }
    if ("noticePath" in offer) {
      sendPendingDecisionNotice(pi, ctx, offer.noticePath);
      return;
    }
    const current = turn.captureReviewRequest(ctx, modeLifecycle);
    if (current.planning()) await review.offer(ctx, offer.identity, current.fresh, offer.identity);
  };

  return { context, beforeStart, start, messageStart, turnStart, turnEnd, beforeSettle, settled };
}
