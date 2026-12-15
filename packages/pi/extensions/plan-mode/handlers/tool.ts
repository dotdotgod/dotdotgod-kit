import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { createBashToolDefinition, createLocalBashOperations, type ExtensionAPI, type ExtensionContext, type ExtensionHandler, type ToolCallEvent, type ToolCallEventResult, type ToolExecutionEndEvent, type ToolExecutionStartEvent, type ToolResultEvent, type ToolResultEventResult, type UserBashEvent, type UserBashEventResult } from "@earendil-works/pi-coding-agent";
import { mcpTool } from "../../shared/mcp.ts";
import { parseHcCommand, type HcCommand } from "../children/hc-command.ts";
import type { ChildManager } from "../children/manager.ts";
import type { ExecutionEvidenceController } from "../controllers/execution-evidence.ts";
import { canSendNonUiStatus, type ExecutionFlowController } from "../controllers/execution-flow.ts";
import type { ModeLifecycleController } from "../controllers/mode-lifecycle.ts";
import { planDestinationOccupied, selectFreshPlanPath, type PlanArtifactController } from "../controllers/plan-artifact.ts";
import type { ReviewIdentity } from "../controllers/review-snapshot.ts";
import { stageAdmission } from "../policy/admission.ts";
import { authorizeExecution } from "../policy/execution.ts";
import { resolveInvocation, type ExecutionInput } from "../policy/invocation.ts";
import { canonicalPath, planWriteTarget, preparePlanWrite } from "../policy/markdown.ts";
import type { PolicyRuntime } from "../policy/runtime.ts";
import { getCurrentPlanReadmePath } from "../plans.ts";
import { PRESENT_PLAN_TOOL } from "../runtime/constants.ts";
import { getToolPath, normalizeToolPath, PLAN_DIRECTORY } from "../runtime/paths.ts";
import { tokenizeShellCommand } from "../tools.ts";
import type { PlanningTurn } from "./input.ts";
import { chatSourceUnavailable, hasLostChatSource } from "./session.ts";

export function createToolHandlers(
  pi: ExtensionAPI, modeLifecycle: ModeLifecycleController, policy: PolicyRuntime, children: ChildManager,
  executionEvidence: ExecutionEvidenceController, executionFlow: Pick<ExecutionFlowController, "hasPendingChatHandoff">,
  turn: PlanningTurn, planArtifact: PlanArtifactController, review: { lastOffered: ReviewIdentity | undefined },
  refreshPlanModePolicy: (cwd: string) => void, recoverChatExecution: (ctx: ExtensionContext) => Promise<void>,
  persistState: () => void, updateStatus: (ctx: ExtensionContext) => void,
  trackPendingImpact: (ctx: ExtensionContext, path: string) => void,
) {
  const pendingAdmissions = new Map<string, ReturnType<typeof stageAdmission>>();
  const pendingHc = new Map<string,{request:HcCommand;generation:number;command:string}>();

  function registerBashTool(): void {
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
  }

  const call: ExtensionHandler<ToolCallEvent, ToolCallEventResult> = async (event, ctx) => {
    if (hasLostChatSource(ctx, modeLifecycle, executionEvidence)) {
      await recoverChatExecution(ctx);
      return { block: true, reason: chatSourceUnavailable };
    }
    if (executionFlow.hasPendingChatHandoff) return { block: true, reason: "Plan Mode is checking the approved chat proposal." };
    if (event.toolName === PRESENT_PLAN_TOOL) {
      if (turn.fresh) return { block: true, reason: "Save and report the new plan in this turn; request execution review in a later turn." };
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
      const path = getToolPath(event.input) ?? "";
      try {
        refreshPlanModePolicy(ctx.cwd);
        let admitted;
        try { admitted = preparePlanWrite(ctx.cwd, path, PLAN_DIRECTORY); }
        catch { /* Unsafe destinations cannot be admitted. Retain fresh-plan collision guidance. */ }
        const target = admitted?.realTarget;
        const raw = normalizeToolPath(path);
        const fromCwd = relative(ctx.cwd, resolve(ctx.cwd, raw));
        const destination = target ?? resolve(policy.root, isAbsolute(raw) && !isAbsolute(fromCwd) && !fromCwd.startsWith(`..${sep}`) && fromCwd !== ".." ? fromCwd : raw);
        if (!PLAN_DIRECTORY) return { block: true, reason: "Plan mode: no safe plan directory is configured." };
        const fresh = planArtifact.freshPlan;
        if (turn.fresh) {
          if (!fresh) return { block: true, reason: "No fresh plan request is active." };
          const locked = fresh.path && resolve(policy.root, fresh.path);
          if (locked && destination !== locked) return { block: true, reason: `Save this request only to ${fresh.path}.` };
          if (fresh.saved) {
            if (!locked || target !== locked) return { block: true, reason: `Save this request only to ${fresh.path}.` };
            if (event.toolName === "write") return { block: true, reason: `Revise the existing ${fresh.path} with edit, not write.` };
            return;
          }
          if (event.toolName !== "write" || turn.freshWriteId !== undefined) return { block: true, reason: `Create ${fresh.path ?? `${PLAN_DIRECTORY}/<task-slug>/README.md`} once with write.` };
          if (locked) {
            if (planDestinationOccupied(locked)) return { block: true, reason: `Could not create ${fresh.path}: destination already exists. It was not overwritten.` };
            if (target !== locked) return { block: true, reason: `Save this request only to ${fresh.path}.` };
          } else {
            const selected = selectFreshPlanPath(policy.root, destination, target);
            if ("reason" in selected) return { block: true, reason: selected.reason };
            fresh.path = selected.path;
            persistState();
          }
          turn.freshWriteId = event.toolCallId;
          return;
        }
        if (!target) return { block: true, reason: `Plan mode: only plan documents under ${PLAN_DIRECTORY}/<task>/ can be changed.` };
        if (fresh?.saved && fresh.path && planArtifact.boundPlanPath === fresh.path
          && !target.startsWith(`${dirname(resolve(policy.root, fresh.path))}${sep}`)) {
          return { block: true, reason: `Follow-up plan edits belong to ${fresh.path}.` };
        }
        // Native file tools run after this check; it is not atomic with their filesystem operations.
      } catch (error) { return { block: true, reason: `Plan mode: ${String(error)}` }; }
    }
  };

  const started: ExtensionHandler<ToolExecutionStartEvent> = (event) => {
    if (modeLifecycle.executing) executionEvidence.recordToolStart(event.toolCallId, modeLifecycle.currentGeneration);
  };

  const result: ExtensionHandler<ToolResultEvent, ToolResultEventResult> = (event, ctx) => {
    pendingHc.delete(event.toolCallId);
    const freshWrite = turn.freshWriteId !== undefined && turn.freshWriteId === event.toolCallId;
    if (freshWrite) turn.freshWriteId = undefined;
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
            const authorized = planWriteTarget(ctx.cwd, path, PLAN_DIRECTORY);
            if (authorized) target = relative(policy.root, authorized).split(sep).join("/");
          }
        } catch { /* An unresolved destination cannot be bound to the plan. */ }
      }
      if (turn.fresh && (!fresh?.path || fresh.path !== target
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
          if (review.lastOffered && (review.lastOffered.kind === "saved" ? review.lastOffered.planPath !== candidate : previousBound !== candidate)) review.lastOffered = undefined;
          planArtifact.setActivePlan(candidate, executionEvidence.attemptId !== undefined);
          if (canSendNonUiStatus(ctx)) turn.presentation?.noteSavedUpdate(candidate);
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
  };

  const userBash: ExtensionHandler<UserBashEvent, UserBashEventResult> = async (event, ctx) => {
    if (hasLostChatSource(ctx, modeLifecycle, executionEvidence)) {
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
  };

  const ended: ExtensionHandler<ToolExecutionEndEvent> = event => {
    pendingHc.delete(event.toolCallId);
    pendingAdmissions.delete(event.toolCallId);
    if (turn.freshWriteId === event.toolCallId) turn.freshWriteId = undefined;
    executionEvidence.cleanupToolCall(event.toolCallId);
  };

  function clearAdmissions(): void {
    pendingAdmissions.clear();
    pendingHc.clear();
  }

  return { registerBashTool, call, started, result, userBash, ended, clearAdmissions };
}
