import assert from "node:assert/strict";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { authorizeExecution } from "../extensions/plan-mode/policy/execution.ts";
import { resolveInvocation } from "../extensions/plan-mode/policy/invocation.ts";
import { PolicyRuntime } from "../extensions/plan-mode/policy/runtime.ts";

test("only verified resolved readers run; legacy config cannot grant or interrupt", () => {
 const root = mkdtempSync(join(tmpdir(), "plan-policy-"));
 try {
  const runtime = new PolicyRuntime();
  const pwd = resolveInvocation({ command: "pwd", cwd: tmpdir() }, root);
  const rule = { executable: pwd.executable, args: pwd.args, cwd: pwd.cwd };
  const projectCommand = join(root, "cat");
  writeFileSync(projectCommand, "#!/bin/sh\nprintf not-a-reader\n", { mode: 0o700 });
  symlinkSync(pwd.executable, join(root, "rm"));
  writeFileSync(join(root, "dotdotgod.config.json"), JSON.stringify({ planMode: {
   commands: [{ ...rule, effect: "deny" }, { executable: projectCommand, args: [], cwd: root, effect: "allow" }],
   markdown: { allow: ["notes.md"], deny: ["docs/plan/**"] },
  } }));
  runtime.refresh(root);
  assert.equal(runtime.authorize(pwd).allow, true);
  for (const executable of [projectCommand, join(root, "rm")]) {
   assert.equal(runtime.authorize(resolveInvocation({ executable }, root)).allow, false);
  }
  assert.equal(runtime.writeTarget("notes.md"), undefined);
  assert.ok(runtime.writeTarget("docs/plan/task/README.md"));
  assert.throws(() => authorizeExecution(runtime, { command: "pwd", env: { ANY: "value" } }, "mcp"), /environment overrides/);
 } finally { rmSync(root, { recursive: true, force: true }); }
});
