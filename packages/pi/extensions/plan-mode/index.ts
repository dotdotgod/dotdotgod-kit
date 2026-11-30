/**
 * Customized Plan Mode Extension
 *
 * Planning-only exploration and document management without filesystem-area ACLs.
 */

import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { TextContent } from "@earendil-works/pi-ai";
import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { Key } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { createLocalBashOperations, createBashToolDefinition } from "@earendil-works/pi-coding-agent";
import { stageAdmission } from "./policy/admission.ts";
import { PolicyRuntime } from "./policy/runtime.ts";
import { canonicalPath, planWriteTarget } from "./policy/markdown.ts";
import { authorizeExecution } from "./policy/execution.ts";
import { resolveInvocation, type ExecutionInput } from "./policy/invocation.ts";
import { ChildManager } from "./children/manager.ts";
import { parseHcCommand, type HcCommand } from "./children/hc-command.ts";
import { tokenizeShellCommand } from "./tools.ts";
import { ImpactState, impactReminder } from "@dotdotgod/cli/impact";
// @ts-expect-error The CLI memory/config subpath exports JavaScript without declarations.
import { readMemoryConfig } from "@dotdotgod/cli/memory/config";
import { mcpTool } from "../shared/mcp.ts";
import { buildDecisionWizardFollowUp } from "./decision-wizard.ts";
import { findChatProposalCandidates, resolveChatProposal } from "./chat-proposal.ts";
import { extractTodoItems } from "./todos.ts";
import { classifyPlanExecutionIntent } from "./execution-intent.ts";
import { describePendingPlanDecisions } from "./controllers/decision-wizard.ts";
import { recordContextMetric } from "../context-metrics/utils.js";
import { composeActiveTools } from "../shared/active-tools.js";
import { ContextOrchestrationController } from "./controllers/context-orchestration.js";
import { ContextShapingController, type ContextShapingSnapshot } from "./controllers/context-shaping.js";
import { ExecutionEvidenceController } from "./controllers/execution-evidence.ts";
import { canSendNonUiStatus, ExecutionFlowController } from "./controllers/execution-flow.js";
import { ExecutionProgressController, type ExecutionProgressSnapshot } from "./controllers/execution-progress.js";
import { ModeLifecycleController, type ModeLifecycleSnapshot } from "./controllers/mode-lifecycle.js";
import { PlanArtifactController, findExistingPlanReadme, isValidTouchedPlanPath, planDestinationOccupied, selectFreshPlanPath, validatePlanPath, type PlanArtifactSnapshot } from "./controllers/plan-artifact.ts";
import { extractExecutionSignals, type ExecutionNoticeKind, type ExecutionReplanTrigger } from "./execution-evidence.ts";
import { formatExecutionNotice, formatPlanModeStatus, formatPlanReviewFailureNotice } from "./presentation.ts";
import { loadChatReviewSnapshot, loadReviewSnapshot, ReviewGateController } from "./controllers/review-gates.js";
import { PlanPresentation } from "./controllers/plan-presentation.ts";
import { captureReviewIdentity, matchesReviewIdentity, type ReviewIdentity } from "./controllers/review-snapshot.ts";
import { NORMAL_MODE_TOOLS, PRESENT_PLAN_TOOL } from "./runtime/constants.js";
import { collectGitChangedPaths } from "./runtime/dotdotgod-cli.js";
import {
  getMessageText,
  isAssistantMessage,
  truncateText,
} from "./runtime/messages.js";
import {
  ARCHIVE_DIRECTORY,
  configureDocumentationPaths,
  DOCUMENTATION_ROOT,
  getToolPath,
  normalizeToolPath,
  PLAN_DIRECTORY,
} from "./runtime/paths.ts";
import {
  buildPlanModeRequestFraming,
  selectLatestPlanningRequest,
  type PlanningInputSource,
} from "./context.js";
import {
  normalizeImpactPath,
  shouldTrackImpactPath,
  type PendingImpactItem,
} from "./impact.js";
import {
  bindPlanExecutionTarget,
  extractPathMentions,
  getCurrentPlanReadmePath,
  planModeFollowUpDeliveryOptions,
  type ReviewTarget,
} from "./plans.js";
import {
  buildPlanModeContextPrompt,
  buildPlanExecutionContextPrompt,
  buildPlanReplanHandoffBlock,
  resolvePlanModeTools,
  shouldShapePlanningContextOnAgentStart,
} from "./prompts.js";
import {
  normalizePlanCommandRequest,
} from "./tools.js";

export default function planModeExtension(pi: ExtensionAPI, options: { classifyExecutionIntent?: typeof classifyPlanExecutionIntent } = {}): void {
  let inputGeneration = 0;
  let presentation: PlanPresentation | undefined;
  let lastOffered: ReviewIdentity | undefined;
  type TurnInput = { source: PlanningInputSource; text: string; executionFraming: boolean; freshTurn?: boolean };
  let turnInput: TurnInput | undefined;
  let freshTurnActive = false;
  let freshWriteId: string | undefined;
  const modeLifecycle = new ModeLifecycleController();
  const planArtifact = new PlanArtifactController();
  const contextShaping = new ContextShapingController();
  const impactState = (ctx: ExtensionContext) => new ImpactState(ctx.cwd, ctx.sessionManager.getSessionId());
  const executionProgress = new ExecutionProgressController();
  const executionEvidence = new ExecutionEvidenceController();
  const executionSummary = () => executionEvidence.projectUxSummary(modeLifecycle.mode, planArtifact.currentPlanPath, executionProgress.todos);
  const policy = new PolicyRuntime();
  const children = new ChildManager(pi, policy);
  const pendingAdmissions = new Map<string, ReturnType<typeof stageAdmission>>();
  const pendingHc = new Map<string,{request:HcCommand;generation:number;command:string}>();
  // Pin planning execution to the environment and context checked at admission.
  const bashDefinition=createBashToolDefinition(process.cwd());
  pi.registerTool({...bashDefinition,execute:async(id,args,signal,update,ctx)=>{
    if (executionFlow.hasPendingChatHandoff) throw new Error("Plan Mode is checking the approved chat proposal.");
    const managed=pendingHc.get(id);
    if(managed){
      pendingHc.delete(id);policy.refresh(ctx.cwd);
      if(!modeLifecycle.restrictsMutation||managed.generation!==policy.generation||managed.command!==args.command)throw new Error("Plan mode: hc context changed.");
      const output=await children.execute(managed.request,ctx,signal);
      return {content:[{type:"text" as const,text:output}],details:undefined};
    }
    const admit = pendingAdmissions.get(id);
    pendingAdmissions.delete(id);
    const frozenEnv = admit ? await admit(args.command,ctx.cwd,ctx.sessionManager.getSessionId(),signal) : undefined;
    if (modeLifecycle.restrictsMutation && !admit) throw new Error("Plan mode: missing command admission.");
    const settings=pi.getSettings() as {shellPath?:string;shellCommandPrefix?:string};
    const options=modeLifecycle.restrictsMutation
      ? {exposeSessionEnvironment:false,spawnHook:(value:{command:string;cwd:string;env:NodeJS.ProcessEnv})=>({...value,env:frozenEnv ?? {...process.env}})}
      : {...(settings.shellPath?{shellPath:settings.shellPath}:{}),...(settings.shellCommandPrefix?{commandPrefix:settings.shellCommandPrefix}:{})};
    return createBashToolDefinition(ctx.cwd,options).execute(id,args,signal,update,ctx);
  }});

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

  function refreshPlanModePolicy(cwd: string): void {
    configureDocumentationPaths(readMemoryConfig(cwd).documentation.root);
    policy.refresh(cwd, PLAN_DIRECTORY);
  }
  function resolvePlanningWritePath(cwd: string, path: string): { target: string | undefined; destination: string } {
    const direct = policy.writeTarget(path);
    if (direct) return { target: direct, destination: direct };
    const rawPath = normalizeToolPath(path);
    const fromWorkspace = relative(cwd, resolve(cwd, rawPath));
    const workspaceAlias = cwd !== policy.root && isAbsolute(rawPath)
      && !isAbsolute(fromWorkspace) && fromWorkspace !== ".." && !fromWorkspace.startsWith(`..${sep}`);
    const destination = resolve(policy.root, workspaceAlias ? fromWorkspace : rawPath);
    // Validate the original spelling before the policy walks the mapped canonical destination.
    const mapped = workspaceAlias ? planWriteTarget(cwd, path, policy.planDirectory) : undefined;
    return { target: mapped === destination ? mapped : undefined, destination };
  }

  const contextOrchestration = new ContextOrchestrationController(
    modeLifecycle,
    planArtifact,
    contextShaping,
    {
      getFlag: getContextDebugFlag,
      persistState: () => persistState(),
    },
  );
  const reviewGates = new ReviewGateController();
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
      setNormalTools: () => setOwnedActiveTools(NORMAL_MODE_TOOLS),
      setPlanningTools: () => syncPlanModeTools(),
      sendStatus: (content) => sendExecutionStatus(content),
      updateStatus: (ctx) => updateStatus(ctx),
      persistState: (completed) => persistState(completed),
      escalateToPlanning: async (ctx, trigger) => { await escalateToPlanning(ctx, trigger); },
    },
  );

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

  function updateImpactStatus(ctx: ExtensionContext): void {
    // Clear any legacy display, including after session restoration.
    ctx.ui.setStatus("impact-check", undefined);
    ctx.ui.setWidget("impact-check", undefined);
  }

  function trackPendingImpact(
    ctx: ExtensionContext,
    path: string,
  ): void {
    const normalized = normalizeImpactPath(ctx.cwd, path);
    if (!normalized || !shouldTrackImpactPath(normalized)) return;
    impactState(ctx).mark([path]);
    updateImpactStatus(ctx);
  }

  function buildPendingImpactReminder(ctx: ExtensionContext): string | undefined {
    return impactReminder(impactState(ctx).status());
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

  function clearExecutionAuthority(): void {
    presentation = undefined;
    lastOffered = undefined;
    executionFlow.cancelPendingHandoff();
    pendingAdmissions.clear();
    pendingHc.clear();
    freshTurnActive = false;
    freshWriteId = undefined;
    executionEvidence.clearVolatileRunState();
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

  pi.registerCommand("impact-check", {
    description: "Run dotdotgod graph impact for pending and git-changed files",
    handler: async (_args, ctx) => {
      const paths = [...new Set([...impactState(ctx).snapshot().map(item => item.path), ...collectGitChangedPaths(ctx.cwd)])];
      if (paths.length === 0) {
        ctx.ui.notify(
          "No source/config files need dotdotgod impact checks.",
          "info",
        );
        return;
      }
      pi.sendUserMessage(`Run the project_impact tool from the dotdotgod_context MCP server for these paths in batches of at most 20, inspect success and related evidence, and report any pending paths. Do not clear pending state on failure. Paths: ${JSON.stringify(paths)}`, { deliverAs: "followUp" });
    },
  });

  pi.registerTool({
    name: PRESENT_PLAN_TOOL, label: "Present plan", exposure: "model-only", defaultActive: false,
    description: "Offer a finished saved plan, this turn's final chat proposal, or the previous exact offer for review. Does not approve execution. Call once, after all other work.",
    parameters: Type.Object({
      source: Type.Union([Type.Literal("saved"), Type.Literal("chat"), Type.Literal("previous")]),
      planPath: Type.Optional(Type.String({ description: "Exact active README path, only for source saved." })),
    }, { additionalProperties: false }),
    async execute(id, params, signal, _update, ctx) {
      if (!presentation || freshTurnActive || modeLifecycle.mode !== "planning" || signal?.aborted) throw new Error("Plan presentation requires an active planning turn.");
      const { source, planPath } = params;
      if (source !== "saved" && planPath !== undefined) throw new Error("planPath is only accepted with source saved.");
      let identity: ReviewIdentity | "chat";
      if (source === "chat") identity = "chat";
      else if (source === "previous") {
        if (!lastOffered) throw new Error("No previous plan offer is available. Present a new finished plan instead.");
        const snapshot = loadTargetSnapshot(ctx, lastOffered);
        if (!snapshot.ok || !matchesReviewIdentity(snapshot, lastOffered)) {
          throw new Error("The previous plan offer is no longer current. Present a new finished plan instead.");
        }
        identity = lastOffered;
      } else {
        const path = validatePlanPath(ctx.cwd, planPath);
        if (!path || !planArtifact.listActivePlanReadmes(ctx.cwd).includes(path)) throw new Error("Use the exact path to an active plan README.");
        const snapshot = loadReviewSnapshot(ctx.cwd, path);
        if (!snapshot.ok) throw new Error(formatPlanReviewFailureNotice(snapshot.reason).message);
        identity = captureReviewIdentity(snapshot);
      }
      presentation.stage(ctx, id, identity);
      return { content: [{ type: "text", text: "Presentation recorded. Finish your reply; execution still requires the user's Execute choice." }], details: {} };
    },
  });

  pi.registerCommand("dd:plan", {
    description:
      "Toggle Plan Mode, send a planning request, or review an exact active plan README path",
    handler: async (args, ctx) => {
      const request = normalizePlanCommandRequest(args);
      if (!request) {
        await setPlanModeEnabled(ctx, !modeLifecycle.active);
        return;
      }

      refreshPlanModePolicy(ctx.cwd);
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
        const escalation = escalateToPlanning(ctx);
        const generation = modeLifecycle.currentGeneration;
        const revoked = await escalation;
        if (generation !== modeLifecycle.currentGeneration || (pathLike && !revoked)) return;
      } else if (modeLifecycle.reviewing) {
        modeLifecycle.returnToPlanning();
      } else if (!modeLifecycle.planningEnabled && !await setPlanModeEnabled(ctx, true)) return;

      inputGeneration += 1;
      presentation = undefined;
      if (pathLike) {
        const planPath = planArtifact.loadExistingPlanPath(ctx.cwd, pathForm, executionEvidence.attemptId !== undefined);
        if (!planPath) {
          if (ctx.hasUI) ctx.ui.notify("The named active plan could not be found. No other plan was selected.", "warning");
          return;
        }
        if (lastOffered?.kind !== "saved" || lastOffered.planPath !== planPath) lastOffered = undefined;
        planArtifact.pendingInlinePlanningRequest = undefined;
        planArtifact.lastPlanningRequest = `Use existing plan ${planPath}`;
        persistState();
        if (pathForm === planPath) await offerReview(ctx, { kind: "saved", planPath }, captureReviewRequest(ctx, inputGeneration).fresh);
        else if (ctx.hasUI) ctx.ui.notify(`Loaded existing plan ${planPath}.`, "info");
        return;
      }

      const normalizedRequest = truncateText(request);
      planArtifact.resetForPlanningRequest(normalizedRequest);

      pi.sendUserMessage(request, planModeFollowUpDeliveryOptions());
      if (!ctx.isIdle()) {
        ctx.ui.notify("Plan request queued for the next turn.", "info");
      }
      persistState();
    },
  });

  pi.registerShortcut(Key.ctrlAlt("p"), {
    description: "Toggle plan mode",
    handler: async (ctx) => { await setPlanModeEnabled(ctx, !modeLifecycle.active); },
  });

  pi.on("tool_call", async (event, ctx) => {
    if (hasLostChatSource(ctx)) {
      await recoverChatExecution(ctx);
      return { block: true, reason: chatSourceUnavailable };
    }
    if (executionFlow.hasPendingChatHandoff) return { block: true, reason: "Plan Mode is checking the approved chat proposal." };
    if (event.toolName === PRESENT_PLAN_TOOL) {
      if (freshTurnActive) return { block: true, reason: "Save and report the new plan in this turn; request execution review in a later turn." };
      return modeLifecycle.mode === "planning" ? undefined : { block: true, reason: "Plan presentation is only available during planning." };
    }
    if (!modeLifecycle.restrictsMutation) return;
    policy.refresh(ctx.cwd);

    if (event.toolName === "bash" || event.toolName === mcpTool("execute")) {
      const batch = event.input as {commands?: ExecutionInput[];cwd?: string};
      const entries = event.toolName === "bash" ? [event.input as ExecutionInput] : batch.commands ?? [];
      const approvalBatch = policy.batch();
      const hostRoot=ctx.cwd, hostSession=ctx.sessionManager.getSessionId(), hostTrust=ctx.isProjectTrusted();
      approvalBatch.checks.push(()=>ctx.cwd===hostRoot && ctx.sessionManager.getSessionId()===hostSession && ctx.isProjectTrusted()===hostTrust);
      const updates: Array<() => void> = [];
      const generation = policy.generation;
      const approved: Array<{input:ExecutionInput;key:string;source:"native"|"mcp"}> = [];
      try {
        for (const entry of entries) {
          const input = {...entry, ...(entry.cwd ?? batch.cwd ? {cwd:entry.cwd ?? batch.cwd} : {})};
          const tokens=input.executable?[input.executable,...(input.args??[])]:tokenizeShellCommand(input.command??"");
          const managed=tokens?parseHcCommand(tokens):undefined;
          if(managed){
            if(event.toolName!=="bash")return {block:true,reason:"Plan mode: stateful hc operations require native bash so restriction readiness is preserved."};
            const requested=resolveInvocation(input,ctx.cwd);
            const actual=resolveInvocation({executable:"hc",args:tokens!.slice(1)},ctx.cwd);
            if(requested.executable!==actual.executable)return {block:true,reason:"Plan mode: managed hc must resolve to the active hc executable."};
            pendingHc.set(event.toolCallId,{request:managed,generation:policy.generation,command:input.command!});
            return;
          }
          const result = authorizeExecution(policy, input, event.toolName === "bash" ? "native" : "mcp");
          if (!result.decision.allow) return {block:true,reason:result.decision.reason ?? "Plan mode: command blocked."};
          approved.push({input,key:JSON.stringify(result.invocation),source:event.toolName==="bash"?"native":"mcp"});
          if(event.toolName === "bash") updates.push(() => {event.input.command=result.executed.command;});
          else updates.push(() => {
            entry.executable=result.executed.executable;entry.args=result.executed.args;entry.shell=false;
          });
        }
        policy.refresh(ctx.cwd);
        if(generation!==policy.generation || approved.some(a=>JSON.stringify(resolveInvocation(a.input,ctx.cwd,a.source))!==a.key))return {block:true,reason:"Plan policy or execution context changed during admission."};
        approvalBatch.checks.push(()=>approved.every(a=>{try{return JSON.stringify(resolveInvocation(a.input,ctx.cwd,a.source))===a.key;}catch{return false;}}));
        for(const update of updates)update();
        if (event.toolName === "bash") pendingAdmissions.set(event.toolCallId,stageAdmission(policy,approvalBatch,event.input.command as string,ctx.cwd,ctx.sessionManager.getSessionId(),()=>modeLifecycle.restrictsMutation,()=>({cwd:ctx.cwd,session:ctx.sessionManager.getSessionId(),trusted:ctx.isProjectTrusted()})));
        else { const finalized = policy.finalize(approvalBatch); if (!finalized.allow) return {block:true,reason:finalized.reason ?? "Plan mode: command denied."}; }
      } catch(error) {return {block:true,reason:`Plan mode: ${String(error)}`};}
      return;
    }

    if (!["read","grep","find","ls","write","edit",mcpTool("index"),mcpTool("search"),mcpTool("fetch_and_index"),mcpTool("stats"),mcpTool("doctor"),mcpTool("session_resume"),mcpTool("ingestion_job_start"),mcpTool("ingestion_job_status"),mcpTool("project_load"),mcpTool("project_impact"),mcpTool("impact_status"),mcpTool("embedding_status"),"project_memory_load","codemode","questionnaire","web_search","code_search","fetch_content","get_search_content"].includes(event.toolName)) return {block:true,reason:"Plan mode: unclassified tool is unavailable until execution mode."};

    if (event.toolName === "write" || event.toolName === "edit") {
      const path = getToolPath(event.input);
      try {
        const { target, destination } = resolvePlanningWritePath(ctx.cwd, path ?? "");
        const fresh = planArtifact.freshPlan;
        if (freshTurnActive) {
          if (!fresh) return { block: true, reason: "No fresh plan request is active." };
          const locked = fresh.path && resolve(policy.root, fresh.path);
          if (locked && destination !== locked) return { block: true, reason: `Save this request only to ${fresh.path}.` };
          if (fresh.saved) {
            if (!locked || target !== locked) return { block: true, reason: `Save this request only to ${fresh.path}.` };
            if (event.toolName === "write") return { block: true, reason: `Revise the existing ${fresh.path} with edit, not write.` };
            return;
          }
          if (event.toolName !== "write" || freshWriteId !== undefined) return { block: true, reason: `Create ${fresh.path ?? `${PLAN_DIRECTORY}/<task-slug>/README.md`} once with write.` };
          // shortcut: host write is not exclusive against another process racing this preflight.
          if (locked) {
            if (planDestinationOccupied(locked)) return { block: true, reason: `Could not create ${fresh.path}: destination already exists. It was not overwritten.` };
            if (target !== locked) return { block: true, reason: `Save this request only to ${fresh.path}.` };
          } else {
            const selected = selectFreshPlanPath(policy.root, destination, target);
            if ("reason" in selected) return { block: true, reason: selected.reason };
            fresh.path = selected.path;
            persistState();
          }
          freshWriteId = event.toolCallId;
          return;
        }
        if (!target) return { block: true, reason: `Plan mode: only plan documents under ${PLAN_DIRECTORY}/<task>/ can be changed.` };
        if (fresh?.saved && fresh.path && planArtifact.boundPlanPath === fresh.path
          && !target.startsWith(`${dirname(resolve(policy.root, fresh.path))}${sep}`)) {
          return { block: true, reason: `Follow-up plan edits belong to ${fresh.path}.` };
        }
      } catch (error) { return { block: true, reason: `Plan mode: ${String(error)}` }; }
    }
  });

  pi.on("tool_execution_start", (event) => {
    if (modeLifecycle.executing) executionEvidence.recordToolStart(event.toolCallId, modeLifecycle.currentGeneration);
  });

  pi.on("tool_result", (event, ctx) => {
    pendingHc.delete(event.toolCallId);
    const freshWrite = freshWriteId !== undefined && freshWriteId === event.toolCallId;
    if (freshWrite) freshWriteId = undefined;
    if (event.toolName === "edit" || event.toolName === "write") {
      const path = getToolPath(event.input);
      if (event.isError || !path) {
        if (freshWrite) persistState();
        return;
      }
      const fresh = planArtifact.freshPlan;
      let target: string | undefined;
      if (modeLifecycle.mode === "planning") {
        try {
          if (canonicalPath(ctx.cwd, ".") === policy.root) {
            const authorized = resolvePlanningWritePath(ctx.cwd, path).target;
            if (authorized) target = relative(policy.root, authorized).split(sep).join("/");
          }
        } catch { /* An unresolved destination cannot be bound to the plan. */ }
      }
      if (freshTurnActive && (!fresh?.path || fresh.path !== target
        || !(freshWrite && event.toolName === "write" || fresh.saved && event.toolName === "edit"))) {
        if (freshWrite) persistState();
        return;
      }
      if (target) {
        const candidate = getCurrentPlanReadmePath(target);
        planArtifact.markTouched(target);
        const previousBound = planArtifact.pendingReviewPath ?? planArtifact.currentPlanPath;
        if (candidate && planArtifact.listActivePlanReadmes(ctx.cwd).includes(candidate)) {
          if (freshWrite && fresh?.path === candidate) fresh.saved = true;
          if (lastOffered && (lastOffered.kind === "saved" ? lastOffered.planPath !== candidate : previousBound !== candidate)) lastOffered = undefined;
          planArtifact.setActivePlan(candidate, executionEvidence.attemptId !== undefined);
          if (canSendNonUiStatus(ctx)) presentation?.noteSavedUpdate(candidate);
        }
      }
      trackPendingImpact(ctx, path);
      if (modeLifecycle.executing && executionEvidence.recordObservedEdit(ctx.cwd, path)) updateStatus(ctx);
      persistState();
      if (freshWrite && fresh?.saved) {
        const message = `Created plan: ${fresh.path}`;
        if (ctx.hasUI) ctx.ui.notify(message, "info");
        return { content: [...event.content, { type: "text" as const, text: message }] };
      }
    } else if (modeLifecycle.executing && (event.toolName === "bash" || event.toolName === mcpTool("execute"))) {
      const start = executionEvidence.consumeToolStart(event.toolCallId);
      if (start && start.generation === modeLifecycle.currentGeneration && executionEvidence.recordObservedCommands(ctx.cwd, event, start)) {
        updateStatus(ctx);
        persistState();
      }
    }
  });

  pi.on("context", async (event, ctx) => {
    const identity = modeLifecycle.executing ? executionEvidence.chatProposal : undefined;
    const proposal = identity && resolveChatProposal(ctx.sessionManager.getBranch(), identity);
    if (identity && !proposal) await recoverChatExecution(ctx);
    const planning = modeLifecycle.planningEnabled && !modeLifecycle.executing;
    const activeAttemptId = executionEvidence.attemptId;
    const activeRunId = executionEvidence.activeRunId;
    const messages = event.messages.filter((message) => {
      const msg = message as AgentMessage & { customType?: string; details?: { attemptId?: unknown; runId?: unknown } };
      if (msg.customType === "plan-mode-execution-status") return false;
      if (msg.customType === "plan-mode-context") return planning;
      if (msg.customType === "plan-execution-context" || msg.customType === "plan-execution-continue") {
        return modeLifecycle.executing && typeof activeAttemptId === "string" && msg.details?.attemptId === activeAttemptId
          && (msg.customType !== "plan-execution-continue" || (activeRunId > 0 && msg.details?.runId === activeRunId));
      }
      if (planning || msg.role !== "user") return true;
      const content = msg.content;
      return typeof content === "string" ? !content.includes("[PLAN MODE ACTIVE]")
        : !Array.isArray(content) || !content.some(c => c.type === "text" && c.text.includes("[PLAN MODE ACTIVE]"));
    });
    if (proposal) messages.push({
      role: "custom", customType: "plan-execution-context", display: false, timestamp: Date.now(),
      content: buildPlanExecutionContextPrompt(executionSummary(), executionProgress.todos, {
        planDirectory: PLAN_DIRECTORY, archiveDirectory: ARCHIVE_DIRECTORY,
        impactReminder: buildPendingImpactReminder(ctx), chatProposal: proposal.markdown,
      }),
    });
    return { messages };
  });

  pi.on("input", async (event, ctx) => {
    const input: TurnInput = { source: event.source, text: event.text, executionFraming: false };
    turnInput = input;
    const id = ++inputGeneration;
    const proceed = { action: "continue" } as const;
    const handled = { action: "handled" } as const;
    const inline = event.source === "extension" && event.text === planArtifact.pendingInlinePlanningRequest;
    if (modeLifecycle.mode !== "planning" || (event.source === "extension" && !inline) || event.streamingBehavior !== undefined
      || !ctx.isIdle() || !event.text.trim() || event.text.trimStart().startsWith("/")) return proceed;
    const plans = planArtifact.listActivePlanReadmes(ctx.cwd);
    const branch = ctx.sessionManager.getBranch();
    const retained = lastOffered;
    const candidate = retained?.kind === "chat" ? resolveChatProposal(branch, retained) : undefined;
    const { lastAssistantTurn } = findChatProposalCandidates(branch);
    const slug = (path: string) => path.split("/").at(-2)!;
    const boundPath = planArtifact.boundPlanPath;
    const current = captureReviewRequest(ctx, id);
    const verdict = await (options.classifyExecutionIntent ?? classifyPlanExecutionIntent)(ctx, {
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
      reportPlanAuthoringIssue(ctx, "The named active plan could not be found. No other plan was selected.");
      turnInput = undefined;
      return handled;
    }
    if (resolution.status !== "resolved") {
      try {
        planArtifact.beginFreshPlan(ctx.cwd, event.text);
        input.freshTurn = true;
        lastOffered = undefined;
        persistState();
        return proceed;
      } catch (error) {
        reportPlanAuthoringIssue(ctx, `Could not start a new plan: ${String(error)}`);
        turnInput = undefined;
        return handled;
      }
    }
    if (!ctx.hasUI || ctx.mode === "print") {
      if (resolution.target.kind !== "saved") {
        input.executionFraming = true;
        return proceed;
      }
      sendPendingDecisionNotice(ctx, resolution.target.planPath);
      turnInput = undefined;
      return handled;
    }
    const target = resolution.target;
    turnInput = undefined;
    await offerReview(ctx, target, current.fresh, retainedForTarget(target, retained));
    return handled;
  });

  pi.on("before_agent_start", async (event, ctx) => {
    const inline = !!planArtifact.pendingInlinePlanningRequest && event.prompt === planArtifact.pendingInlinePlanningRequest;
    const input = turnInput && (turnInput.text === event.prompt || turnInput.text.startsWith("/")) ? turnInput : undefined;
    if (input) turnInput = undefined;
    // Starting a turn invalidates any other input still waiting on a verdict.
    inputGeneration += 1;
    presentation = undefined;
    freshTurnActive = input?.freshTurn === true;
    freshWriteId = undefined;
    if (hasLostChatSource(ctx)) await recoverChatExecution(ctx);
    else if (executionFlow.hasPendingChatHandoff) await escalateToPlanning(ctx);
    if (modeLifecycle.planningEnabled && !modeLifecycle.executing) {
      const selection = selectLatestPlanningRequest({
        currentRequest: planArtifact.lastPlanningRequest,
        latestUserText: truncateText(input?.text ?? (!turnInput && typeof event.prompt === "string" ? event.prompt : "")),
        source: input?.source,
        pendingInlineRequest: planArtifact.pendingInlinePlanningRequest,
      });
      if (selection.changed) {
        planArtifact.lastPlanningRequest = selection.request;
        planArtifact.pendingInlinePlanningRequest = selection.pendingInlineRequest;
        persistState();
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
      persistState();
    }

    const impactReminder = buildPendingImpactReminder(ctx);

    if (modeLifecycle.injectsPlanningPrompt) {
      if (!freshTurnActive && modeLifecycle.mode === "planning" && (event as typeof event & { messageType?: string }).messageType !== "custom") {
        const id = inputGeneration;
        const generation = modeLifecycle.currentGeneration;
        const sessionId = ctx.sessionManager.getSessionId();
        const cwd = ctx.cwd;
        presentation = new PlanPresentation(current => inputGeneration === id && modeLifecycle.currentGeneration === generation
          && modeLifecycle.mode === "planning" && !current.signal?.aborted && current.cwd === cwd && current.sessionManager.getSessionId() === sessionId, inline);
      }
      if (modeLifecycle.activeTools.length === 0)
        modeLifecycle.activeTools = getPlanModeTools();
      const baseContent = buildPlanModeContextPrompt(
        contextShaping.fullPromptInjected,
        modeLifecycle.activeTools,
        DOCUMENTATION_ROOT,
      );
      const lockedPath = planArtifact.freshPlan?.path;
      const requestFraming = freshTurnActive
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
      persistState();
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
  });

  pi.on("agent_start", () => {
    // Retries and continuations start another low-level run without before_agent_start.
    if (presentation && !presentation.start()) presentation = undefined;
  });

  pi.on("message_start", event => {
    if (presentation && event.message.role === "user" && !presentation.acceptUser()) presentation = undefined;
  });

  pi.on("turn_start", () => {
    if (!modeLifecycle.executing) return;
    executionEvidence.pendingCompletion = undefined;
    executionEvidence.pendingNonUiStatusNotice = undefined;
    executionEvidence.lastBeforeSettleOutcome = undefined;
  });

  pi.on("turn_end", async (event, ctx) => {
    if (presentation && !presentation.finishTurn(ctx, event)) presentation = undefined;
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
    persistState();
  });

  pi.on("agent_before_settle", (event, ctx) => {
    presentation?.prepareSettlement(event.outcome === "completed" && !event.continue && !event.context.pendingMessages.length);
    return executionFlow.handleBeforeSettle(event, ctx);
  });

  pi.on("agent_settled", async (event, ctx) => {
    const finished = presentation;
    const authoring = freshTurnActive;
    presentation = undefined;
    freshTurnActive = false;
    freshWriteId = undefined;
    executionFlow.handleSettled(event, ctx);
    if (authoring && !planArtifact.freshPlan?.saved) {
      reportPlanAuthoringIssue(ctx, `Plan was not saved: ${planArtifact.freshPlan?.path ?? "no new plan path was written"}.`);
    }
    if ((event as typeof event & { aborted?: boolean }).aborted !== false) return;
    const offer = finished?.settle(ctx);
    if (!offer) return;
    if (typeof offer === "string") {
      if (ctx.hasUI && ctx.mode !== "print") notifyReviewFailure(ctx, offer);
      return;
    }
    if ("noticePath" in offer) {
      sendPendingDecisionNotice(ctx, offer.noticePath);
      return;
    }
    const current = captureReviewRequest(ctx, inputGeneration);
    if (current.planning()) await offerReview(ctx, offer.identity, current.fresh, offer.identity);
  });

  pi.on("user_bash", async (event, ctx) => {
    if (hasLostChatSource(ctx)) {
      await recoverChatExecution(ctx);
      return { result: { output: chatSourceUnavailable, exitCode: 1, cancelled: false, truncated: false } };
    }
    if (executionFlow.hasPendingChatHandoff) return { result: { output: "Plan Mode is checking the approved chat proposal.", exitCode: 1, cancelled: false, truncated: false } };
    if(!modeLifecycle.restrictsMutation)return;
    policy.refresh(ctx.cwd);
    try {
      const tokens=tokenizeShellCommand(event.command);
      const managed=tokens?parseHcCommand(tokens):undefined;
      if(managed){
        const requested=resolveInvocation({command:event.command,cwd:event.cwd},ctx.cwd);
        const actual=resolveInvocation({executable:"hc",args:tokens!.slice(1)},ctx.cwd);
        if(requested.executable!==actual.executable)throw new Error("Plan mode: managed hc must resolve to the active hc executable.");
        const output=await children.execute(managed,ctx);
        return {result:{output,exitCode:0,cancelled:false,truncated:false}};
      }
      const batch = policy.batch();
      const hostRoot=ctx.cwd, hostSession=ctx.sessionManager.getSessionId(), hostTrust=ctx.isProjectTrusted();
      batch.checks.push(()=>ctx.cwd===hostRoot && ctx.sessionManager.getSessionId()===hostSession && ctx.isProjectTrusted()===hostTrust);
      const {decision,executed,invocation}=authorizeExecution(policy,{command:event.command,cwd:event.cwd},"native");
      const invocationKey=JSON.stringify(invocation), requestedCommand=event.command, requestedCwd=event.cwd;
      batch.checks.push(()=>{try{return JSON.stringify(resolveInvocation({command:requestedCommand,cwd:requestedCwd},hostRoot))===invocationKey;}catch{return false;}});
      const admit = stageAdmission(policy,batch,event.command,event.cwd,ctx.sessionManager.getSessionId(),()=>modeLifecycle.restrictsMutation,()=>({cwd:ctx.cwd,session:ctx.sessionManager.getSessionId(),trusted:ctx.isProjectTrusted()}));
      if(decision.allow)return {operations:{exec: async (command,cwd,options)=> {
        const env = await admit(command,cwd,ctx.sessionManager.getSessionId(),options.signal);
        return createLocalBashOperations().exec(executed.command,executed.cwd,{...options,env});
      }}};
      return {result:{output:decision.reason??"Plan mode: command denied.",exitCode:1,cancelled:false,truncated:false}};
    } catch(error){return {result:{output:String(error),exitCode:1,cancelled:false,truncated:false}};}
  });

  pi.on("tool_execution_end", event => {
    pendingHc.delete(event.toolCallId);
    pendingAdmissions.delete(event.toolCallId);
    if (freshWriteId === event.toolCallId) freshWriteId = undefined;
    executionEvidence.cleanupToolCall(event.toolCallId);
  });

  pi.on("session_shutdown", async (_event, ctx) => {
    modeLifecycle.enablePlanning(getPlanModeTools());
    modeLifecycle.activeTools = setOwnedActiveTools(modeLifecycle.activeTools);
    clearExecutionAuthority();
    policy.clear();
    await revokeChildren(ctx, "Parent session ended");
  });

  function captureReviewRequest(ctx: ExtensionContext, id: number) {
    const generation = modeLifecycle.currentGeneration;
    const leaf = ctx.sessionManager.getLeafId?.();
    const fresh = () => inputGeneration === id && !ctx.signal?.aborted && ctx.sessionManager.getLeafId?.() === leaf;
    return { fresh, planning: () => fresh() && modeLifecycle.mode === "planning" && modeLifecycle.currentGeneration === generation };
  }

  function reportPlanAuthoringIssue(ctx: ExtensionContext, message: string): void {
    if (ctx.hasUI) ctx.ui.notify(message, "warning");
    else pi.sendMessage({ customType: "plan-mode-review-notice", content: message, display: true });
  }

  function notifyReviewFailure(ctx: ExtensionContext, reason: Parameters<typeof formatPlanReviewFailureNotice>[0]): void {
    const notice = formatPlanReviewFailureNotice(reason);
    ctx.ui.notify(notice.message, notice.level);
  }

  const chatSourceUnavailable = "The approved chat proposal is unavailable. Plan Mode requires fresh review.";

  function hasLostChatSource(ctx: ExtensionContext): boolean {
    const identity = modeLifecycle.executing ? executionEvidence.chatProposal : undefined;
    return !!identity && !resolveChatProposal(ctx.sessionManager.getBranch(), identity);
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

  function loadTargetSnapshot(ctx: ExtensionContext, target: ReviewTarget) {
    return target.kind === "chat" ? loadChatReviewSnapshot(ctx, target) : loadReviewSnapshot(ctx.cwd, target.planPath);
  }

  function retainedForTarget(target: ReviewTarget, retained: ReviewIdentity | undefined): ReviewIdentity | undefined {
    if (target.kind === "saved" && retained?.kind === "saved" && target.planPath === retained.planPath) return retained;
    if (target.kind === "chat" && retained?.kind === "chat" && target.entryId === retained.entryId && target.digest === retained.digest) return retained;
  }

  function sendPendingDecisionNotice(ctx: ExtensionContext, path: string): void {
    if (canSendNonUiStatus(ctx)) pi.sendMessage({
      customType: "plan-decisions-pending", content: describePendingPlanDecisions(ctx.cwd, path), display: true,
    }, { triggerTurn: false });
  }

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
      if (inferredPlanPath) sendPendingDecisionNotice(ctx, inferredPlanPath);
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
    const inputId = inputGeneration;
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
        if (isCurrentReview()) lastOffered = captureReviewIdentity(snapshot);
      });
      if (!isCurrentReview()) return abandonStaleReview();

      await executionFlow.handleReviewChoice(ctx, choice, snapshot, reviewGeneration, () => inputGeneration === inputId && !ctx.signal?.aborted);
      if (modeLifecycle.executing) lastOffered = undefined;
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

  async function restoreBranchState(ctx: ExtensionContext, source: "start" | "tree"): Promise<void> {
    turnInput = undefined;
    inputGeneration += 1;
    modeLifecycle.enablePlanning(getPlanModeTools());
    modeLifecycle.activeTools = setOwnedActiveTools(modeLifecycle.activeTools);
    clearExecutionAuthority();
    planArtifact.restore({ touchedPlanPaths: [] });
    contextShaping.restore({ shapePending: false, fullPromptInjected: false, advisoryContextStatus: "pending" });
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
      gates?: { pendingImpactItems?: PendingImpactItem[] };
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
        const validExecution = evidenceRestored && validTodos && !invalidActivePath && validChatTodos;
        const headlessChat = chat && (!ctx.hasUI || (ctx as ExtensionContext & { mode?: string }).mode === "print");
        if (!validExecution || headlessChat) {
          const legacy = data.executionEvidence === undefined && !invalidActivePath && (validTodos || data.execution === undefined);
          if (legacy) executionProgress.replayCompletedFromSessionEntries(entries);
          modeLifecycle.enablePlanning(getPlanModeTools());
          executionEvidence.beginRecovery(currentPlanPath, validExecution ? chat : undefined);
          if (!legacy && !currentPlanPath) executionProgress.clear();
          planArtifact.pendingReviewPath = undefined;
          contextShaping.fullPromptInjected = false;
          notice = legacy ? "legacy_executing_recovery" : "corrupted_evidence_recovery";
        } else {
          executionProgress.replayCompletedFromSessionEntries(entries, executionEvidence.attemptId);
          if (source === "tree") notice = "branch_switch_executing";
        }
      } else if (!modeLifecycle.active) executionEvidence.clear();
      else if (scrubChatTodos && executionEvidence.attemptId === "recovery") executionProgress.clear();

      // Startup migration is independent of execution evidence; /tree never imports it.
      const legacyPending = data.gates?.pendingImpactItems;
      if (source === "start" && Array.isArray(legacyPending) && legacyPending.length
        && !entries.some(entry => entry.type === "custom" && entry.customType === "impact-mcp-migrated")) {
        impactState(ctx).mark(legacyPending.flatMap(item => typeof item?.path === "string" ? [item.path] : []));
        pi.appendEntry("impact-mcp-migrated", { version: 1 });
      }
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

  pi.on("session_start", (_event, ctx) => restoreBranchState(ctx, "start"));
  pi.on("session_tree", (_event, ctx) => restoreBranchState(ctx, "tree"));
  pi.on("session_compact", async (_event, ctx) => {
    if (hasLostChatSource(ctx)) await recoverChatExecution(ctx);
  });
}
