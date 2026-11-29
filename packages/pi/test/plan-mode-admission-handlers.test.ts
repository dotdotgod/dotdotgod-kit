import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
const require=createRequire(import.meta.resolve("@earendil-works/pi-coding-agent"));
const jiti=require("jiti").createJiti(import.meta.url);
const install=await jiti.import(new URL("../extensions/plan-mode/index.ts",import.meta.url).pathname,{default:true}) as (pi:ExtensionAPI)=>void;

for(const route of ["native","user"]){
 for(const change of ["none","command","cwd","session","trust","cancel"]){
  test(`${route} execution admission: ${change}`,async()=>{
   const root=realpathSync(mkdtempSync(join(tmpdir(),"plan-admit-")));
   const program="pwd";
   const handlers=new Map<string,Function>(),tools=new Map<string,any>();let session="session",trusted=false;
   const pi={on:(n:string,h:Function)=>handlers.set(n,h),registerTool:(t:any)=>tools.set(t.name,t),registerCommand(){},registerFlag(){},registerShortcut(){},getFlag:(n:string)=>n==="dd-plan",getSettings:()=>({}),getActiveTools:()=>[],getAllTools:()=>[{name:"bash"}],setActiveTools(){},appendEntry(){},sendUserMessage(){},sendMessage(){},exec:async()=>({stdout:"{}",stderr:"",code:0,killed:false})};
   const ctx={cwd:root,hasUI:true,mode:"tui",model:{provider:"openai",id:"fixture"},isProjectTrusted:()=>trusted,sessionManager:{getSessionId:()=>session,getEntries:()=>[],getBranch:()=>[]},ui:{theme:{fg:(_c:string,t:string)=>t},setStatus(){},setWidget(){},notify(){},select:async()=>{throw new Error("Unexpected read approval prompt");}}};
   try{
    install(pi as unknown as ExtensionAPI);await handlers.get("session_start")!({},ctx);
    const event={toolName:"bash",toolCallId:"approved",input:{command:program}};
    let operations:any;
    if(route==="native") { assert.equal(await handlers.get("tool_call")!(event,ctx),undefined); }
    else operations=(await handlers.get("user_bash")!({command:program,cwd:root},ctx)).operations;
    if(change==="cwd")ctx.cwd=tmpdir();if(change==="session")session="other";if(change==="trust")trusted=true;
    const controller=new AbortController();if(change==="cancel")controller.abort();
    const run=()=>route==="native"?tools.get("bash").execute("approved",{...event.input,...(change==="command"?{command:"echo changed"}:{})},controller.signal,()=>{},ctx):operations.exec(change==="command"?"echo changed":program,root,{signal:controller.signal,onData(){},timeout:1000});
    if(change==="none") await run(); else await assert.rejects(run());
   }finally{await handlers.get("session_shutdown")!({},ctx);rmSync(root,{recursive:true,force:true});}
  });
 }
}
