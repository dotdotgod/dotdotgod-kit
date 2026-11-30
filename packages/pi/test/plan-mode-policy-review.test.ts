import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { PlanArtifactController, selectFreshPlanPath } from "../extensions/plan-mode/controllers/plan-artifact.ts";
import { planWriteTarget } from "../extensions/plan-mode/policy/markdown.ts";
import { configureDocumentationPaths } from "../extensions/plan-mode/runtime/paths.ts";

test("fresh review begins without writing, restores each stage, and rechecks the configured root", () => {
 const root = mkdtempSync(join(tmpdir(), "plan-fresh-"));
 try {
  configureDocumentationPaths("knowledge");
  const plans = new PlanArtifactController();
  const restored = new PlanArtifactController();
  const request = "Review the requirements";
  const pending = plans.beginFreshPlan(root, request);
  const path = "knowledge/plan/deployment-rollback/README.md";
  assert.match(pending.requestKey, /^[0-9a-f]{64}$/);
  assert.deepEqual(pending, { requestKey: pending.requestKey, saved: false });
  assert.equal(existsSync(join(root, "knowledge")), false);
  for (const state of [pending, { ...pending, path }, { ...pending, path, saved: true }]) {
   plans.freshPlan = state;
   restored.restore(plans.snapshot());
   assert.deepEqual(restored.beginFreshPlan(root, ` ${request}\n`), state);
   assert.equal(restored.boundPlanPath, state.saved ? path : undefined);
  }
  const next = restored.beginFreshPlan(root, "Review the next project");
  assert.notEqual(next.requestKey, pending.requestKey);
  assert.equal(next.path, undefined);
  restored.resetForFreshPlanning();
  assert.equal(restored.snapshot().freshPlan, undefined);

  mkdirSync(join(root, "knowledge/plan"), { recursive: true });
  symlinkSync(root, join(root, "knowledge/plan/deployment-rollback"));
  assert.throws(() => plans.beginFreshPlan(root, request), /Plan path is not a writable plan destination/);
  rmSync(join(root, "knowledge/plan"), { recursive: true });
  symlinkSync(root, join(root, "knowledge/plan"));
  assert.throws(() => plans.beginFreshPlan(root, request), /Active plan root is not a writable plan destination: knowledge\/plan/);
 } finally {
  configureDocumentationPaths();
  rmSync(root, { recursive: true, force: true });
 }
});

test("only new descriptive READMEs can lock, and collisions leave usable suggestions", () => {
 const root = realpathSync(mkdtempSync(join(tmpdir(), "plan-slug-")));
 try {
  const directory = "knowledge/plan";
  configureDocumentationPaths("knowledge");
  const readme = (slug: string) => `${directory}/${slug}/README.md`;
  const select = (path: string) => selectFreshPlanPath(root, path, planWriteTarget(root, path, directory));
  for (const slug of ["task-slug", "your-task-slug", "example-slug", "review-01234567-89ab-cdef-0123-456789abcdef", "not_ASCII", "a".repeat(65), "nested/child"]) {
   assert.match((select(readme(slug)) as { reason: string }).reason, /descriptive ASCII kebab-case/);
  }
  assert.match((select(`${directory}/rollback/DETAILS.md`) as { reason: string }).reason, /Write only/);

  mkdirSync(join(root, directory, "deployment-rollback"), { recursive: true });
  const first = readme("deployment-rollback-2");
  assert.match((select(readme("deployment-rollback")) as { reason: string }).reason, /Retry write with a new path such as knowledge\/plan\/deployment-rollback-2\/README\.md/);
  assert.deepEqual(select(first), { path: first });
  symlinkSync(root, join(root, directory, "deployment-rollback-2"));
  assert.match((select(first) as { reason: string }).reason, /deployment-rollback-3\/README\.md/);

  const long = "a".repeat(64);
  mkdirSync(join(root, directory, long));
  const suggestion = readme(`${"a".repeat(62)}-2`);
  assert.ok((select(readme(long)) as { reason: string }).reason.endsWith(`${suggestion}.`));
  assert.deepEqual(select(suggestion), { path: suggestion });

  for (let n = 3; n <= 99; n++) mkdirSync(join(root, directory, `deployment-rollback-${n}`));
  assert.match((select(first) as { reason: string }).reason, /Retry write with a more specific slug/);
 } finally {
  configureDocumentationPaths();
  rmSync(root, { recursive: true, force: true });
 }
});
