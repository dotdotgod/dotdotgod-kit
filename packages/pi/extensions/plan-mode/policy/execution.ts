import { quoteArguments, resolveInvocation, type ExecutionInput, type Invocation } from "./invocation.ts";
import type { PolicyRuntime, Decision } from "./runtime.ts";
import { basename } from "node:path";

export function guardGit(value: Invocation): Invocation {
 const program=basename(value.executable);
 if(program==="rg")return {...value,args:["--no-config",...value.args],command:quoteArguments([value.executable,"--no-config",...value.args])};
 if(program!=="git")return value;
 const args=["--no-pager","-c","core.fsmonitor=false","-c","core.pager=cat","--no-optional-locks",value.args[0]!,...(["diff","show","log"].includes(value.args[0]??"")?["--no-ext-diff","--no-textconv"]:[]),...value.args.slice(1)];
 return {...value,args,command:quoteArguments([value.executable,...args])};
}
export function authorizeExecution(runtime: PolicyRuntime, input: ExecutionInput, source: "native" | "mcp"): {decision: Decision; invocation: Invocation; executed: Invocation} {
 if (input.env && Object.keys(input.env).length) throw new Error("Execution with environment overrides is not a verified read.");
 const invocation = resolveInvocation(input, runtime.root, source);
 return { decision: runtime.authorize(invocation), invocation, executed: guardGit(invocation) };
}
