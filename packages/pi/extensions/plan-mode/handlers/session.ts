import type { ExtensionAPI, ExtensionContext, ExtensionHandler, SessionCompactEvent, SessionShutdownEvent, SessionStartEvent, SessionTreeEvent } from "@earendil-works/pi-coding-agent";
import { recordContextMetric } from "../../context-metrics/utils.ts";
import { resolveChatProposal } from "../chat-proposal.ts";
import type { ContextShapingController, ContextShapingSnapshot } from "../controllers/context-shaping.ts";
import type { ExecutionEvidenceController } from "../controllers/execution-evidence.ts";
import type { ExecutionProgressController, ExecutionProgressSnapshot } from "../controllers/execution-progress.ts";
import type { ModeLifecycleController, ModeLifecycleSnapshot } from "../controllers/mode-lifecycle.ts";
import { isValidTouchedPlanPath, validatePlanPath, type PlanArtifactController, type PlanArtifactSnapshot } from "../controllers/plan-artifact.ts";
import type { ExecutionNoticeKind, ExecutionReplanTrigger } from "../execution-evidence.ts";
import type { ChildManager } from "../children/manager.ts";
import { composeActiveTools } from "../../shared/active-tools.ts";
import { resolvePlanModeTools } from "../prompts.ts";
import { configureDocumentationPaths, PLAN_DIRECTORY, readPlanRoutes } from "../runtime/paths.ts";
import { updateImpactStatus } from "./impact.ts";
import type { PolicyRuntime } from "../policy/runtime.ts";
import { NORMAL_MODE_TOOLS } from "../runtime/constants.ts";
import { extractTodoItems } from "../todos.ts";
import type { PlanningTurn } from "./input.ts";

export const chatSourceUnavailable = "The approved chat proposal is unavailable. Plan Mode requires fresh review.";

export function hasLostChatSource(ctx: ExtensionContext, modeLifecycle: ModeLifecycleController, executionEvidence: ExecutionEvidenceController): boolean {
  const identity = modeLifecycle.executing ? executionEvidence.chatProposal : undefined;
  return !!identity && !resolveChatProposal(ctx.sessionManager.getBranch(), identity);
}

export function createSessionHandlers(
  pi: ExtensionAPI, turn: PlanningTurn, modeLifecycle: ModeLifecycleController, planArtifact: PlanArtifactController,
  contextShaping: ContextShapingController, executionProgress: ExecutionProgressController, executionEvidence: ExecutionEvidenceController,
  policy: PolicyRuntime, children: ChildManager, clearExecutionAuthority: () => void,
  getContextDebugFlag: (name: string) => unknown, updateStatus: (ctx: ExtensionContext) => void,
  showExecutionNotice: (ctx: ExtensionContext, kind: ExecutionNoticeKind) => void,
) {
  function refreshPlanModePolicy(cwd: string): void {
    const { documentationRoot, planDirectory, archiveDirectory } = readPlanRoutes(cwd);
    configureDocumentationPaths(documentationRoot, planDirectory, archiveDirectory);
    policy.refresh(cwd, PLAN_DIRECTORY);
  }

  function getPlanModeOwnedTools(): string[] {
    const availableTools = pi.getAllTools().map((tool) => tool.name);
    return [...new Set([...NORMAL_MODE_TOOLS, ...resolvePlanModeTools(undefined, availableTools)])];
  }

  function setOwnedActiveTools(desiredOwned: readonly string[]): string[] {
    const activeTools = composeActiveTools(
      pi.getActiveTools(),
      getPlanModeOwnedTools(),
      desiredOwned,
    );
    pi.setActiveTools(activeTools);
    return pi.getActiveTools();
  }

  async function revokeChildren(ctx: ExtensionContext, reason: string): Promise<boolean> {
    try {
      await children.revokeAll(reason);
      return true;
    } catch {
      if (ctx.hasUI) ctx.ui.notify("Could not revoke all managed children. Plan Mode remains restricted.", "warning");
      return false;
    }
  }

  async function escalateToPlanning(ctx: ExtensionContext, trigger?: ExecutionReplanTrigger): Promise<boolean> {
    modeLifecycle.escalateToPlanning(getPlanModeTools());
    modeLifecycle.activeTools = setOwnedActiveTools(modeLifecycle.activeTools);
    clearExecutionAuthority();
    planArtifact.pendingReviewPath = undefined;
    contextShaping.fullPromptInjected = false;
    executionEvidence.replanTrigger = trigger;
    policy.clear();
    refreshPlanModePolicy(ctx.cwd);
    policy.refresh(ctx.cwd);
    updateStatus(ctx);
    // Revoke even if the planning checkpoint could not be written.
    let revoked = false;
    try { persistState(); }
    finally { revoked = await revokeChildren(ctx, "Parent returned to planning"); }
    return revoked;
  }

  async function setPlanModeEnabled(ctx: ExtensionContext, enabled: boolean): Promise<boolean> {
    modeLifecycle.enablePlanning(getPlanModeTools());
    modeLifecycle.activeTools = setOwnedActiveTools(modeLifecycle.activeTools);
    clearExecutionAuthority();
    policy.clear();
    const generation = modeLifecycle.currentGeneration;
    const revoked = await revokeChildren(ctx, "Parent mode changed");
    if (modeLifecycle.currentGeneration !== generation) return false;
    if (!revoked) {
      updateStatus(ctx);
      persistState();
      return false;
    }
    executionProgress.clear();
    executionEvidence.clear();
    planArtifact.resetForFreshPlanning();
    if (enabled) {
      refreshPlanModePolicy(ctx.cwd);
      policy.refresh(ctx.cwd);
      contextShaping.resetForPlanning();
      recordContextMetric(ctx, getContextDebugFlag, "plan-mode:enabled", {
        entryCount: ctx.sessionManager.getBranch().length,
        tools: modeLifecycle.activeTools,
      });
    } else {
      modeLifecycle.disable();
      contextShaping.clearQueuedWork();
      setOwnedActiveTools(NORMAL_MODE_TOOLS);
    }
    updateStatus(ctx);
    persistState();
    ctx.ui.notify(enabled
      ? `Plan mode enabled. Tools: ${modeLifecycle.activeTools.join(", ")}`
      : "Plan mode disabled. Full access restored.");
    return true;
  }

  function getPlanModeTools(): string[] {
    const availableTools = pi.getAllTools().map((tool) => tool.name);
    return resolvePlanModeTools(pi.getFlag("plan-extra-tools"), availableTools);
  }

  function syncPlanModeTools(): void {
    if (!modeLifecycle.planningEnabled || modeLifecycle.executing) return;
    modeLifecycle.activeTools = setOwnedActiveTools(getPlanModeTools());
  }

  function persistState(completed?: true): void {
    const evidence = completed ? undefined : executionEvidence.snapshot();
    pi.appendEntry("plan-mode", {
      version: 2,
      mode: modeLifecycle.snapshot(),
      artifact: planArtifact.snapshot(),
      context: contextShaping.snapshot(),
      execution: completed ? { todos: [] } : executionProgress.snapshot(),
      ...(evidence && { executionEvidence: evidence }),
    });
  }

  async function recoverChatExecution(ctx: ExtensionContext): Promise<void> {
    executionProgress.clear();
    executionEvidence.beginRecovery();
    try {
      await escalateToPlanning(ctx);
    } catch {
      if (ctx.hasUI) ctx.ui.notify("Could not save restricted Plan Mode recovery.", "warning");
      return;
    }
    showExecutionNotice(ctx, "corrupted_evidence_recovery");
  }

  const shutdown: ExtensionHandler<SessionShutdownEvent> = async (_event, ctx) => {
    modeLifecycle.enablePlanning(getPlanModeTools());
    modeLifecycle.activeTools = setOwnedActiveTools(modeLifecycle.activeTools);
    clearExecutionAuthority();
    policy.clear();
    await revokeChildren(ctx, "Parent session ended");
  };

  async function restoreBranchState(ctx: ExtensionContext, source: "start" | "tree"): Promise<void> {
    turn.input = undefined;
    turn.generation += 1;
    modeLifecycle.enablePlanning(getPlanModeTools());
    modeLifecycle.activeTools = setOwnedActiveTools(modeLifecycle.activeTools);
    clearExecutionAuthority();
    planArtifact.restore({ touchedPlanPaths: [] });
    contextShaping.restore();
    executionProgress.clear();
    executionEvidence.clear();
    policy.clear();
    refreshPlanModePolicy(ctx.cwd);
    policy.refresh(ctx.cwd);
    const generation = modeLifecycle.currentGeneration;
    const revoked = await revokeChildren(ctx, source === "start" ? "Parent session changed" : "Parent branch changed");
    if (modeLifecycle.currentGeneration !== generation) return;
    if (!revoked) {
      updateStatus(ctx);
      return;
    }

    const entries = ctx.sessionManager.getBranch();
    const latest = entries.filter(entry => entry.type === "custom" && entry.customType === "plan-mode").pop();
    const data = (latest?.type === "custom" ? latest.data : undefined) as {
      version?: number;
      mode?: ModeLifecycleSnapshot;
      artifact?: Partial<PlanArtifactSnapshot>;
      context?: ContextShapingSnapshot;
      execution?: ExecutionProgressSnapshot;
      executionEvidence?: unknown;
    } | undefined;
    let notice: ExecutionNoticeKind | undefined;
    if (data?.version === 2 && data.mode
      && ["off", "planning", "reviewing", "executing"].includes(data.mode.mode)) {
      const savedMode = data.mode.mode;
      modeLifecycle.restore({ mode: savedMode });
      modeLifecycle.returnToPlanning();

      const artifact = data.artifact;
      const active = (path: unknown) => typeof path === "string" ? validatePlanPath(ctx.cwd, path) : undefined;
      let currentPlanPath = active(artifact?.currentPlanPath);
      let pendingReviewPath = active(artifact?.pendingReviewPath);
      const invalidActivePath = (artifact?.currentPlanPath !== undefined && currentPlanPath !== artifact.currentPlanPath)
        || (artifact?.pendingReviewPath !== undefined && pendingReviewPath !== artifact.pendingReviewPath);
      if (savedMode === "executing" && invalidActivePath) currentPlanPath = undefined;
      if (savedMode === "reviewing" || invalidActivePath) pendingReviewPath = undefined;
      const fresh = artifact?.freshPlan;
      planArtifact.restore({
        ...(fresh && typeof fresh.requestKey === "string" && /^[a-f0-9]{64}$/.test(fresh.requestKey) && typeof fresh.saved === "boolean"
          && (fresh.path === undefined ? !fresh.saved : typeof fresh.path === "string" && active(fresh.path) === fresh.path) && { freshPlan: fresh }),
        ...(currentPlanPath && { currentPlanPath }),
        ...(pendingReviewPath && { pendingReviewPath }),
        ...(typeof artifact?.lastPlanningRequest === "string" && { lastPlanningRequest: artifact.lastPlanningRequest }),
        ...(typeof artifact?.pendingInlinePlanningRequest === "string" && { pendingInlinePlanningRequest: artifact.pendingInlinePlanningRequest }),
        touchedPlanPaths: Array.isArray(artifact?.touchedPlanPaths)
          ? artifact.touchedPlanPaths.filter(path => typeof path === "string" && isValidTouchedPlanPath(ctx.cwd, path)).slice(-12)
          : [],
      });
      contextShaping.restore(data.context);

      const todos = data.execution?.todos;
      const validTodos = Array.isArray(todos)
        && todos.every(todo => todo && Number.isSafeInteger(todo.step) && todo.step > 0
          && typeof todo.text === "string" && typeof todo.completed === "boolean")
        && new Set(todos.map(todo => todo.step)).size === todos.length;
      const rawEvidence = data.executionEvidence;
      const scrubChatTodos = !modeLifecycle.executing && rawEvidence !== null && typeof rawEvidence === "object" && "chatProposal" in rawEvidence;
      if (validTodos) executionProgress.setTodos(todos.map(({ step, text, completed }) => ({ step, text: scrubChatTodos ? "" : text, completed })));
      const evidenceRestored = executionEvidence.restore(data.executionEvidence, {
        cwd: ctx.cwd, mode: modeLifecycle.mode, currentPlanPath, entries,
      });

      if (modeLifecycle.executing) {
        const chat = executionEvidence.chatProposal;
        const proposal = chat && resolveChatProposal(entries, chat);
        const steps = proposal && extractTodoItems(proposal.markdown);
        const validChatTodos = !chat || (!!steps && validTodos && steps.length === todos.length
          && steps.every((step, i) => step.step === todos[i]?.step && todos[i]?.text === ""));
        const attemptId = executionEvidence.attemptId;
        const validExecution = evidenceRestored && attemptId && validTodos && !invalidActivePath && validChatTodos;
        const headlessChat = chat && (!ctx.hasUI || (ctx as ExtensionContext & { mode?: string }).mode === "print");
        if (!validExecution || headlessChat) {
          modeLifecycle.enablePlanning(getPlanModeTools());
          executionEvidence.beginRecovery(currentPlanPath, validExecution ? chat : undefined);
          executionProgress.clear();
          planArtifact.pendingReviewPath = undefined;
          contextShaping.fullPromptInjected = false;
          notice = "corrupted_evidence_recovery";
        } else {
          executionProgress.replayCompletedFromSessionEntries(entries, attemptId);
          if (source === "tree") notice = "branch_switch_executing";
        }
      } else if (!modeLifecycle.active) executionEvidence.clear();
      else if (scrubChatTodos && executionEvidence.attemptId === "recovery") executionProgress.clear();
    } else modeLifecycle.disable();

    if (source === "start" && pi.getFlag("dd-plan") === true) {
      modeLifecycle.enablePlanning(getPlanModeTools());
      planArtifact.pendingReviewPath = undefined;
      contextShaping.resetForPlanning();
      executionEvidence.clearVolatileRunState();
    }

    if (modeLifecycle.restrictsMutation) {
      syncPlanModeTools();
      if (source === "start") recordContextMetric(ctx, getContextDebugFlag, "plan-mode:session-start-enabled", {
        entryCount: entries.length,
        tools: modeLifecycle.activeTools,
      });
    } else setOwnedActiveTools(NORMAL_MODE_TOOLS);
    updateStatus(ctx);
    updateImpactStatus(ctx);
    if (notice) {
      if (notice !== "branch_switch_executing") persistState();
      showExecutionNotice(ctx, notice);
    }
  }

  const start: ExtensionHandler<SessionStartEvent> = (_event, ctx) => restoreBranchState(ctx, "start");
  const tree: ExtensionHandler<SessionTreeEvent> = (_event, ctx) => restoreBranchState(ctx, "tree");
  const compact: ExtensionHandler<SessionCompactEvent> = async (_event, ctx) => {
    if (hasLostChatSource(ctx, modeLifecycle, executionEvidence)) await recoverChatExecution(ctx);
  };

  return { shutdown, start, tree, compact, persistState, getPlanModeTools, setOwnedActiveTools, syncPlanModeTools, setPlanModeEnabled, escalateToPlanning, refreshPlanModePolicy, recoverChatExecution };
}
