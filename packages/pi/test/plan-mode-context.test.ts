import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { ContextOrchestrationController } from "../extensions/plan-mode/controllers/context-orchestration.ts";
import { ContextShapingController } from "../extensions/plan-mode/controllers/context-shaping.ts";
import { ModeLifecycleController } from "../extensions/plan-mode/controllers/mode-lifecycle.ts";
import { PlanArtifactController } from "../extensions/plan-mode/controllers/plan-artifact.ts";

test("reference expansion uses one literal argv operand and no language or formatting gate", () => {
	const cwd = mkdtempSync(join(tmpdir(), "plan-mode-refs-"));
	try {
		mkdirSync(join(cwd, "packages/cli/bin"), { recursive: true });
		writeFileSync(join(cwd, "packages/cli/bin/dotdotgod.mjs"), `
import { appendFileSync } from 'node:fs';
appendFileSync('args.jsonl', JSON.stringify(process.argv.slice(2)) + '\\n');
console.log('{}');
`);
		const mode = new ModeLifecycleController();
		mode.enablePlanning(["read"]);
		const artifact = new PlanArtifactController();
		const shaping = new ContextShapingController();
		const controller = new ContextOrchestrationController(mode, artifact, shaping, {
			getFlag: () => false, persistState: () => {},
		});
		const ctx = { cwd } as ExtensionContext;
		const cases = [
			["explain the routing workflow", true],
			["계획을 검토해 주세요", true],
			["設計を説明してください [[workflow]]", true],
			["--include-archive; $(echo literal)\0rest", true],
			["[[workflow|label]] [[docs/spec/ROUTING.md]]", false],
		] as const;
		for (const request of ["  ", ...cases.map(([request]) => request)]) {
			artifact.lastPlanningRequest = request;
			shaping.resetForPlanning();
			controller.refreshPlanningAdvisoryContext(ctx);
			controller.refreshPlanningAdvisoryContext(ctx);
		}
		const calls = readFileSync(join(cwd, "args.jsonl"), "utf8").trim().split("\n").map(line => JSON.parse(line));
		assert.deepEqual(calls, cases.map(([request, fuzzy]) => [
			"expand", cwd, "--json", "--with-impact", ...(fuzzy ? ["--fuzzy"] : []), "--", request.replaceAll("\0", " "),
		]));
	} finally {
		rmSync(cwd, { recursive: true, force: true });
	}
});
