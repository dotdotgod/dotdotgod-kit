import assert from "node:assert/strict";
import { linkSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { planWriteTarget } from "../extensions/plan-mode/policy/markdown.ts";

test("only real task documents inside the active plan root are writable", () => {
 const root = realpathSync(mkdtempSync(join(tmpdir(), "plan-path-")));
 try {
  const allowed = "memory/plan/task/README.md";
  const target = (path: string) => planWriteTarget(root, path, "memory/plan");
  mkdirSync(join(root, "memory/plan/task"), { recursive: true });
  writeFileSync(join(root, "spec.md"), "not a plan");
  symlinkSync("../../..", join(root, "memory/plan/task/escape"));
  symlinkSync("../../../spec.md", join(root, "memory/plan/task/ALIAS.md"));
  linkSync(join(root, "spec.md"), join(root, "memory/plan/task/LINK.md"));
  symlinkSync("task", join(root, "memory/plan/alias"));
  for (const spelling of [allowed, `@${allowed}`, join(root, allowed)]) assert.equal(target(spelling), join(root, allowed));
  for (const path of ["memory/plan/README.md", "memory/archive/report/task/README.md", "docs/plan/task/README.md", "spec.md",
   "memory/plan/task/../other/README.md", "memory/plan/task/AGENTS.md", "memory/plan/task/LINK.md", "memory/plan/task/ALIAS.md",
   "memory/plan/task/escape/README.md", "memory/plan/alias/README.md", "memory/plan/task/source.ts", `~/${allowed}`]) {
   assert.equal(target(path), undefined, path);
  }
  symlinkSync("memory", join(root, "alias"));
  assert.equal(planWriteTarget(root, "alias/plan/task/README.md", "alias/plan"), undefined);
 } finally { rmSync(root, { recursive: true, force: true }); }
});
