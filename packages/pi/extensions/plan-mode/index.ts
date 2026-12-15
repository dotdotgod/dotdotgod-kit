/**
 * Customized Plan Mode Extension
 *
 * Planning-only exploration and document management without filesystem-area ACLs.
 */
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { ChildManager } from "./children/manager.ts";
import { ContextOrchestrationController } from "./controllers/context-orchestration.ts";
import { ContextShapingController } from "./controllers/context-shaping.ts";
import { ExecutionEvidenceController } from "./controllers/execution-evidence.ts";
import { canSendNonUiStatus, ExecutionFlowController } from "./controllers/execution-flow.ts";
import { ExecutionProgressController } from "./controllers/execution-progress.ts";
import { ModeLifecycleController } from "./controllers/mode-lifecycle.ts";
import { PlanArtifactController } from "./controllers/plan-artifact.ts";
import type { ExecutionNoticeKind } from "./execution-evidence.ts";
import { classifyPlanExecutionIntent } from "./execution-intent.ts";
import { registerPlanCommands } from "./handlers/commands.ts";
import { registerImpactCommand, trackPendingImpact } from "./handlers/impact.ts";
import { createInputHandler, PlanningTurn } from "./handlers/input.ts";
import { createReviewFlow, registerPresentationTool } from "./handlers/review.ts";
import { createSessionHandlers } from "./handlers/session.ts";
import { createToolHandlers } from "./handlers/tool.ts";
import { createTurnHandlers } from "./handlers/turn.ts";
import { PolicyRuntime } from "./policy/runtime.ts";
import { formatExecutionNotice, formatPlanModeStatus } from "./presentation.ts";
import { NORMAL_MODE_TOOLS } from "./runtime/constants.ts";

export default function planModeExtension(pi: ExtensionAPI, options: { classifyExecutionIntent?: typeof classifyPlanExecutionIntent } = {}): void {
  const turn = new PlanningTurn();
  const modeLifecycle = new ModeLifecycleController();
  const planArtifact = new PlanArtifactController();
  const contextShaping = new ContextShapingController();
  const executionProgress = new ExecutionProgressController();
  const executionEvidence = new ExecutionEvidenceController();
  const executionSummary = () => executionEvidence.projectUxSummary(modeLifecycle.mode, planArtifact.currentPlanPath, executionProgress.todos);
  const policy = new PolicyRuntime();
  const children = new ChildManager(pi, policy);

  function getContextDebugFlag(name: string): string | boolean | undefined {
    const value = pi.getFlag(name);
    if (value !== undefined) return value;
    if (name !== "dd-context-debug" && name !== "dd-context-debug-output") return undefined;

    // load-project owns these flags; Pi scopes getFlag to the registering extension.
    const booleanFlag = name === "dd-context-debug";
    const option = `--${name}`;
    const prefix = `${option}=`;
    const argv = process.argv.slice(2);
    let fallback: string | boolean | undefined;
    for (const [i, arg] of argv.entries()) {
      if (arg === "--") break;
      if (arg.startsWith(prefix)) {
        const inlineValue = arg.slice(prefix.length);
        fallback = booleanFlag ? inlineValue === "true" : inlineValue;
      } else if (arg === option) {
        const next = argv[i + 1];
        if (booleanFlag) fallback = next !== "false";
        else fallback = next !== undefined && !next.startsWith("-") ? next : undefined;
      }
    }
    return fallback;
  }

  const session = createSessionHandlers(pi, turn, modeLifecycle, planArtifact, contextShaping, executionProgress, executionEvidence,
    policy, children, clearExecutionAuthority, getContextDebugFlag, updateStatus, showExecutionNotice);
  const contextOrchestration = new ContextOrchestrationController(
    modeLifecycle,
    planArtifact,
    contextShaping,
    {
      getFlag: getContextDebugFlag,
      persistState: session.persistState,
    },
  );
  const executionFlow = new ExecutionFlowController(
    modeLifecycle,
    planArtifact,
    contextShaping,
    executionProgress,
    executionEvidence,
    {
      getFlag: getContextDebugFlag,
      appendEntry: (customType, data) => pi.appendEntry(customType, data),
      sendUserMessage: (message, options) => pi.sendUserMessage(message, options),
      setNormalTools: () => session.setOwnedActiveTools(NORMAL_MODE_TOOLS),
      setPlanningTools: session.syncPlanModeTools,
      sendStatus: sendExecutionStatus,
      updateStatus,
      persistState: session.persistState,
      escalateToPlanning: async (ctx, trigger) => { await session.escalateToPlanning(ctx, trigger); },
    },
  );

  const review = createReviewFlow(pi, turn, modeLifecycle, planArtifact, executionFlow, session.persistState, updateStatus, session.syncPlanModeTools);
  const tools = createToolHandlers(pi, modeLifecycle, policy, children, executionEvidence, executionFlow,
    turn, planArtifact, review, session.refreshPlanModePolicy, session.recoverChatExecution,
    session.persistState, updateStatus, trackPendingImpact);
  const agent = createTurnHandlers(pi, turn, modeLifecycle, planArtifact, contextShaping, contextOrchestration,
    executionProgress, executionEvidence, executionFlow, review, session, executionSummary, getContextDebugFlag, updateStatus);

  tools.registerBashTool();
  pi.registerFlag("dd-plan", {
    description: "Start in plan mode (safe exploration plus configured documentation-plan updates)",
    type: "boolean",
    default: false,
  });
  pi.registerFlag("plan-extra-tools", {
    description:
      "Comma-separated extra tool names to allow in Plan Mode when those tools are installed",
    type: "string",
    default: "",
  });
  registerImpactCommand(pi);
  registerPresentationTool(pi, turn, modeLifecycle, planArtifact, review);
  registerPlanCommands(pi, turn, modeLifecycle, planArtifact, executionEvidence, review, session);

  pi.on("tool_call", tools.call);
  pi.on("tool_execution_start", tools.started);
  pi.on("tool_result", tools.result);
  pi.on("context", agent.context);
  pi.on("input", createInputHandler(pi, turn, modeLifecycle, planArtifact, review, session.persistState,
    options.classifyExecutionIntent ?? classifyPlanExecutionIntent));
  pi.on("before_agent_start", agent.beforeStart);
  pi.on("agent_start", agent.start);
  pi.on("message_start", agent.messageStart);
  pi.on("turn_start", agent.turnStart);
  pi.on("turn_end", agent.turnEnd);
  pi.on("agent_before_settle", agent.beforeSettle);
  pi.on("agent_settled", agent.settled);
  pi.on("user_bash", tools.userBash);
  pi.on("tool_execution_end", tools.ended);
  pi.on("session_shutdown", session.shutdown);
  pi.on("session_start", session.start);
  pi.on("session_tree", session.tree);
  pi.on("session_compact", session.compact);

  function clearExecutionAuthority(): void {
    turn.presentation = undefined;
    review.lastOffered = undefined;
    executionFlow.cancelPendingHandoff();
    tools.clearAdmissions();
    turn.fresh = false;
    turn.freshWriteId = undefined;
    executionEvidence.clearVolatileRunState();
  }

  function updateStatus(ctx: ExtensionContext): void {
    const status = formatPlanModeStatus(executionSummary());
    ctx.ui.setStatus("plan-mode", status && (ctx.hasUI ? ctx.ui.theme.fg(status.color, status.text) : status.text));
  }

  function sendExecutionStatus(content: string): void {
    pi.sendMessage({ customType: "plan-mode-execution-status", content, display: true }, { triggerTurn: false });
  }

  function showExecutionNotice(ctx: ExtensionContext, kind: ExecutionNoticeKind): void {
    const notice = formatExecutionNotice(kind, executionSummary());
    if (ctx.hasUI) ctx.ui.notify(notice.message, notice.level);
    else if (canSendNonUiStatus(ctx)) sendExecutionStatus(notice.message);
  }
}
