import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { PlanArtifactController } from "../extensions/plan-mode/controllers/plan-artifact.ts";
import { configureDocumentationPaths } from "../extensions/plan-mode/runtime/paths.ts";

test("fresh review reserves one absent path per request, survives restore, and rejects escaped roots", () => {
 const root = mkdtempSync(join(tmpdir(), "plan-fresh-"));
 try {
  configureDocumentationPaths("knowledge");
  const plans = new PlanArtifactController();
  const first = plans.reserveFreshPlan(root, "Review the requirements");
  assert.match(first.path, /^knowledge\/plan\/review-[a-f0-9-]+\/README\.md$/);
  assert.equal(existsSync(join(root, "knowledge")), false, "reservation does not write around host tools");
  assert.equal(plans.reserveFreshPlan(root, "Review the requirements").path, first.path);
  const restored = new PlanArtifactController();
  restored.restore(plans.snapshot());
  assert.equal(restored.reserveFreshPlan(root, "Review the requirements").path, first.path);
  const second = restored.reserveFreshPlan(root, "Review the next project");
  assert.notEqual(second.path, first.path);
  mkdirSync(join(root, "knowledge"));
  symlinkSync(root, join(root, "knowledge/plan"));
  assert.throws(() => restored.reserveFreshPlan(root, "Review the policy"), /not a writable plan destination/);
 } finally {
  configureDocumentationPaths();
  rmSync(root, { recursive: true, force: true });
 }
});
