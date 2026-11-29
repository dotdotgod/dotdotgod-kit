import { basename, isAbsolute, relative, sep } from "node:path";
import { classifyPlanCommand } from "../tools.ts";
import { planWriteTarget, canonicalPath } from "./markdown.ts";
import { environmentFingerprint, quoteArguments, resolveInvocation, type Invocation } from "./invocation.ts";

export interface CommandAdmissionBatch { checks: Array<() => boolean> }
export interface Decision { allow: boolean; reason?: string }

export function readCommandDecision(invocation: Invocation, root: string): Decision {
 const program = invocation.requestedProgram ?? invocation.executable;
 const requested = classifyPlanCommand(quoteArguments([program, ...invocation.args]));
 const resolved = classifyPlanCommand(invocation.command);
 const rel = relative(root, invocation.executable);
 const fromProject = !isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`);
 if (requested.kind === "safe" && resolved.kind === "safe" && !fromProject) {
  // An explicit path cannot turn an arbitrary project or external file into a trusted reader by name alone.
  if (program === basename(program) || invocation.executable === process.execPath) return { allow: true };
  try {
   if (resolveInvocation({ executable: basename(program) }, root).executable === invocation.executable) return { allow: true };
  } catch { /* Not an installed reader on the host PATH. */ }
 }
 return { allow: false, reason: `Plan mode: ${requested.reason ?? resolved.reason ?? "Only verified read-only commands are available."}` };
}

export class PolicyRuntime {
 generation = 0;
 root = "";
 planDirectory = "docs/plan";
 private environment = "";

 clear(): void { this.generation++; }
 refresh(cwd: string, planDirectory = this.planDirectory): void {
  const root = canonicalPath(cwd, ".");
  const environment = environmentFingerprint(process.env);
  if (root !== this.root || this.planDirectory !== planDirectory || this.environment !== environment) this.clear();
  this.root = root;
  this.planDirectory = planDirectory;
  this.environment = environment;
 }
 batch(): CommandAdmissionBatch { return { checks: [] }; }
 finalize(batch: CommandAdmissionBatch): Decision {
  try {
   this.refresh(this.root);
   if (batch.checks.every(check => check())) return { allow: true };
  } catch { /* A changed or inaccessible execution context is not admitted. */ }
  return { allow: false, reason: "Plan mode: command context changed." };
 }
 authorize(invocation: Invocation): Decision { return readCommandDecision(invocation, this.root); }
 writeTarget(path: string): string | undefined { return planWriteTarget(this.root, path, this.planDirectory); }
}
