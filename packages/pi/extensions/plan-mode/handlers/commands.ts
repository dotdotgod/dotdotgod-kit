import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Key } from "@earendil-works/pi-tui";
import type { ExecutionEvidenceController } from "../controllers/execution-evidence.ts";
import type { ModeLifecycleController } from "../controllers/mode-lifecycle.ts";
import { findExistingPlanReadme, type PlanArtifactController } from "../controllers/plan-artifact.ts";
import { planModeFollowUpDeliveryOptions } from "../plans.ts";
import { truncateText } from "../runtime/messages.ts";
import { PLAN_DIRECTORY } from "../runtime/paths.ts";
import { normalizePlanCommandRequest } from "../tools.ts";
import type { PlanningTurn } from "./input.ts";
import type { createReviewFlow } from "./review.ts";
import type { createSessionHandlers } from "./session.ts";

export function registerPlanCommands(
  pi: ExtensionAPI, turn: PlanningTurn, modeLifecycle: ModeLifecycleController, planArtifact: PlanArtifactController,
  executionEvidence: ExecutionEvidenceController, review: ReturnType<typeof createReviewFlow>,
  session: Pick<ReturnType<typeof createSessionHandlers>, "setPlanModeEnabled" | "refreshPlanModePolicy" | "escalateToPlanning" | "persistState">,
): void {
  pi.registerCommand("dd:plan", {
    description:
      "Toggle Plan Mode, send a planning request, or review an exact active plan README path",
    handler: async (args, ctx) => {
      const request = normalizePlanCommandRequest(args);
      if (!request) {
        await session.setPlanModeEnabled(ctx, !modeLifecycle.active);
        return;
      }

      session.refreshPlanModePolicy(ctx.cwd);
      const pathForm = request.replace(/^@/, "").replaceAll("\\", "/").replace(/^\.\//, "");
      const pathLike = !/\s/.test(pathForm) && (pathForm === PLAN_DIRECTORY || pathForm.startsWith(`${PLAN_DIRECTORY}/`)
        || pathForm.endsWith(`/${PLAN_DIRECTORY}`) || pathForm.includes(`/${PLAN_DIRECTORY}/`));
      if (pathLike && !ctx.isIdle()) {
        if (ctx.hasUI) ctx.ui.notify("Wait for the current turn to finish before reviewing a saved plan.", "warning");
        return;
      }
      if (pathLike && !findExistingPlanReadme(ctx.cwd, pathForm)) {
        if (ctx.hasUI) ctx.ui.notify("The named active plan could not be found. No other plan was selected.", "warning");
        return;
      }

      if (modeLifecycle.executing) {
        const escalation = session.escalateToPlanning(ctx);
        const generation = modeLifecycle.currentGeneration;
        const revoked = await escalation;
        if (generation !== modeLifecycle.currentGeneration || (pathLike && !revoked)) return;
      } else if (modeLifecycle.reviewing) {
        modeLifecycle.returnToPlanning();
      } else if (!modeLifecycle.planningEnabled && !await session.setPlanModeEnabled(ctx, true)) return;

      turn.generation += 1;
      turn.presentation = undefined;
      if (pathLike) {
        const planPath = planArtifact.loadExistingPlanPath(ctx.cwd, pathForm, executionEvidence.attemptId !== undefined);
        if (!planPath) {
          if (ctx.hasUI) ctx.ui.notify("The named active plan could not be found. No other plan was selected.", "warning");
          return;
        }
        if (review.lastOffered?.kind !== "saved" || review.lastOffered.planPath !== planPath) review.lastOffered = undefined;
        planArtifact.pendingInlinePlanningRequest = undefined;
        planArtifact.lastPlanningRequest = `Use existing plan ${planPath}`;
        session.persistState();
        if (pathForm === planPath) await review.offer(ctx, { kind: "saved", planPath }, turn.captureReviewRequest(ctx, modeLifecycle).fresh);
        else if (ctx.hasUI) ctx.ui.notify(`Loaded existing plan ${planPath}.`, "info");
        return;
      }

      const normalizedRequest = truncateText(request);
      planArtifact.resetForPlanningRequest(normalizedRequest);

      pi.sendUserMessage(request, planModeFollowUpDeliveryOptions());
      if (!ctx.isIdle()) {
        ctx.ui.notify("Plan request queued for the next turn.", "info");
      }
      session.persistState();
    },
  });

  pi.registerShortcut(Key.ctrlAlt("p"), {
    description: "Toggle plan mode",
    handler: async (ctx) => { await session.setPlanModeEnabled(ctx, !modeLifecycle.active); },
  });
}
