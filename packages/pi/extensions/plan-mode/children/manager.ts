import { resolve } from "node:path";
import type { HcCommand } from "./hc-command.ts";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { createParentRegistry, type PendingLaunch, type ChildBinding } from "./parent.ts";
import type { Json } from "./channel.ts";
import { PolicyRuntime } from "../policy/runtime.ts";
import { resolveInvocation, type Invocation } from "../policy/invocation.ts";
import { readPlanRoutes } from "../runtime/paths.ts";
import { planWriteTarget } from "../policy/markdown.ts";

interface ManagedChild {terminalId:string;launch:PendingLaunch;generation:number;status:string;root:string;planDirectory:string}
const readTools=new Set(["read","grep","find","ls"]);
export class ChildManager {
 private children=new Map<string,ManagedChild>();
 private registry:ReturnType<typeof createParentRegistry>|undefined;
 private cleanups=new Map<ManagedChild,Promise<void>>();
 private pending=new Set<{controller:AbortController;launch?:PendingLaunch}>();
 private pi:ExtensionAPI;
 private policy:PolicyRuntime;
 constructor(pi:ExtensionAPI,policy:PolicyRuntime){this.pi=pi;this.policy=policy;}
 private async hc(args:string[],cwd:string,signal?:AbortSignal){
  const result=await this.pi.exec("hc",args,{cwd,timeout:180000,...(signal?{signal}:{})});
  if(result.code!==0||result.killed)throw new Error(result.stderr||`hc ${args[0]} failed (${result.code})`);
  return result.stdout;
 }
 private async decide(binding:ChildBinding,operation:Json){
  const child=this.children.get(binding.terminalId);
  this.policy.refresh(binding.root, readPlanRoutes(binding.root).planDirectory);
  if(!child||child.generation!==this.policy.generation||child.launch.signal.aborted)return {allow:false,reasonCode:"Parent policy changed or run revoked"};
  if(!operation||typeof operation!=="object"||Array.isArray(operation))return {allow:false,reasonCode:"Invalid child operation"};
  const op=operation as Record<string,unknown>;
  const input=op.input as Record<string,unknown>|undefined;
  if(typeof op.toolName!=="string"||!input)return {allow:false,reasonCode:"Invalid child operation"};
  if(readTools.has(op.toolName))return {allow:true,reasonCode:"Inherited reader"};
  if(op.toolName==="write"||op.toolName==="edit"){
   if(typeof input.path!=="string")return {allow:false,reasonCode:"Missing path"};
   try { return {allow:!!planWriteTarget(binding.root,input.path,child.planDirectory),reasonCode:"Inherited plan directory"}; }
   catch { return {allow:false,reasonCode:"Plan destination unavailable"}; }
  }
  if(op.toolName!=="bash")return {allow:false,reasonCode:"Unknown inherited tool"};
  try{
   const actual=op.invocation as Invocation;
   if(typeof input.command!=="string"||!actual||typeof actual.environmentFingerprint!=="string")throw new Error("Missing invocation");
   const expected=resolveInvocation({command:input.command},binding.root);
   if(expected.executable!==actual.executable||JSON.stringify(expected.args)!==JSON.stringify(actual.args)||expected.cwd!==actual.cwd||expected.fileIdentity!==actual.fileIdentity)throw new Error("Invocation identity mismatch");
   const decision=this.policy.authorize(expected);
   return {allow:decision.allow,reasonCode:decision.reason??"Inherited read command"};
  }catch(error){return {allow:false,reasonCode:String(error)};}
 }
 async execute(request:HcCommand,ctx:ExtensionContext,signal?:AbortSignal):Promise<string>{
  signal?.throwIfAborted();
  this.policy.refresh(ctx.cwd);
  if(request.kind==="lifecycle"){
   const child=this.children.get(request.id);
   if(!child||child.status==="cleaned")throw new Error("Not a managed child");
   const cwd=child.root;
   if(request.command==="send"&&(child.launch.signal.aborted||child.generation!==this.policy.generation))throw new Error("Managed child unavailable or stale");
   if(request.command==="kill"||request.command==="rm"){
    const status=child.status;
    child.status="revoking";
    try{await child.launch.revoke("Stopped by parent");}finally{child.status=status;}
    const output=await this.hc(request.args,cwd,signal);
    child.status=request.command==="rm"?"cleaned":"killed";
    return output;
   }
   return this.hc(request.args,cwd,request.command==="send"?(signal?AbortSignal.any([signal,child.launch.signal]):child.launch.signal):signal);
  }
  if(!ctx.hasUI||!ctx.model)throw new Error("Interactive launch approval and a resolved model are required");
  if(process.platform==="win32")throw new Error("Managed children currently require local POSIX sockets");
  const task=request.task;
  const generation=this.policy.generation;
  const root=this.policy.root;
  if(request.cwd&&resolve(ctx.cwd,request.cwd)!==root)throw new Error("Managed child cwd must match the policy root");
  const sessionId=ctx.sessionManager.getSessionId();
  const parentModel={provider:ctx.model.provider,id:ctx.model.id};
  const model={provider:request.provider??parentModel.provider,id:request.model??parentModel.id};
  const pending:{controller:AbortController;launch?:PendingLaunch}={controller:new AbortController()};
  this.pending.add(pending);
  const abort=()=>pending.controller.abort(signal?.reason);
  signal?.addEventListener("abort",abort,{once:true});
  if(signal?.aborted)abort();
  const check=()=>{
   this.policy.refresh(ctx.cwd);
   if(pending.controller.signal.aborted||generation!==this.policy.generation||root!==this.policy.root||sessionId!==ctx.sessionManager.getSessionId()||parentModel.provider!==ctx.model?.provider||parentModel.id!==ctx.model?.id)throw new Error("Launch context changed or revoked");
  };
  try{
  const planDirectory=this.policy.planDirectory;
  if(!await ctx.ui.confirm("Launch restricted planning child?",`Task: ${task}\nModel: ${model.provider}/${model.id}\nPlan directory: ${planDirectory}\nAudited plugin loadout; no discovered extensions/MCP or further delegation.\nTrusted tool boundary, not OS isolation. In-flight cancellation is best effort.`))throw new Error("Managed child launch declined");
  check();
  this.registry??=createParentRegistry({parentSessionId:sessionId,authorize:(binding,op)=>this.decide(binding,op),verifyReady:(binding,fingerprint)=>{
   const child=this.children.get(binding.terminalId);
   if(!child||!/^[a-f0-9]{64}$/.test(fingerprint))throw new Error("Invalid child environment fingerprint");
  }});
  const launch=await this.registry.createPendingLaunch({root,policyGeneration:generation,ceiling:{planDirectory}});
  pending.launch=launch;
  const cancel=()=>{void launch.revoke("Parent launch cancelled");};
  pending.controller.signal.addEventListener("abort",cancel,{once:true});
  let child:ManagedChild|undefined;
  try{
   const entry=fileURLToPath(new URL("./entry.ts",import.meta.url));
   check();
   const piExecutable=resolveInvocation({executable:"pi"},root).executable;
   const raw=await this.hc(["run","--bg","--cwd",root,...(request.name?["--name",request.name]:[]),piExecutable,"--no-extensions","--no-tools","--no-mcp","-e",entry,"--dd-plan","--dd-plan-parent",launch.credentialLocator,"--provider",model.provider,"--model",model.id,...(request.thinking?["--thinking",request.thinking]:[])],root,pending.controller.signal);
   const result=JSON.parse(raw) as {address?:string};if(!result.address)throw new Error("hc launch missing terminal identity");
   child={terminalId:result.address,launch,generation,status:"verifying",root,planDirectory};this.children.set(child.terminalId,child);
   check();
   launch.attachTerminal(child.terminalId);
   launch.signal.addEventListener("abort",()=>{if(child&&child.status!=="revoking")void this.cleanup(child,String(launch.signal.reason)).catch(()=>{/* Retained for explicit cleanup retry. */});},{once:true});
   await launch.waitReady();check();
   if(launch.signal.aborted||generation!==this.policy.generation)throw new Error("Launch revoked before task delivery");
   child.status="ready";
   // No initial task is passed to hc; only authenticated restriction readiness releases work.
   if(task!==undefined){await this.hc(["send",child.terminalId,task],root,launch.signal);check();if(launch.signal.aborted)throw new Error("Launch revoked during task send");child.status="working";}
   return JSON.stringify({...JSON.parse(raw),readiness:true,first_message:{sent:task!==undefined}});
  }catch(error){if(child)await this.cleanup(child,String(error));else await launch.close();throw error;}
  finally{pending.controller.signal.removeEventListener("abort",cancel);}
  }finally{this.pending.delete(pending);signal?.removeEventListener("abort",abort);}
 }
 private cleanup(child:ManagedChild,reason:string):Promise<void>{
  const existing=this.cleanups.get(child);if(existing)return existing;
  const promise=Promise.resolve().then(()=>this.performCleanup(child,reason));this.cleanups.set(child,promise);
  void promise.catch(()=>{if(this.cleanups.get(child)===promise)this.cleanups.delete(child);});return promise;
 }
 private async performCleanup(child:ManagedChild,reason:string){
  if(child.status==="cleaned")return;
  await child.launch.revoke(reason);
  if(child.status!=="killed"){await this.hc(["kill",child.terminalId],child.root);child.status="killed";}
  await this.hc(["rm",child.terminalId],child.root);child.status="cleaned";
 }
 async revokeAll(reason:string){
  const registry=this.registry;this.registry=undefined;
  for(const pending of this.pending)pending.controller.abort(new Error(reason));
  await registry?.close();
  await Promise.all([...this.pending].flatMap(p=>p.launch?[p.launch.revoke(reason)]:[]));
  await Promise.all([...this.children.values()].map(c=>this.cleanup(c,reason)));
 }
}
