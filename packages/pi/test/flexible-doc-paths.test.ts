import assert from "node:assert/strict";
import { linkSync, mkdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import type { ExtensionAPI, ToolDefinition } from "@earendil-works/pi-coding-agent";
// @ts-expect-error The frozen cross-adapter fixture is JavaScript without declarations.
import { cases, createFixture } from "../../cli/test/fixtures/flexible-paths/workspace.mjs";
import { buildLoadPrompt, extractDocsPathMentions, formatDocumentationTree } from "../extensions/load-project/prompt.ts";
import { collectSnapshot } from "../extensions/load-project/snapshot.ts";
import { runSharedDocumentationMap } from "../extensions/load-project/map.ts";
import { buildPlanModeContextPrompt } from "../extensions/plan-mode/prompts.ts";
import { readPlanRoutes } from "../extensions/plan-mode/runtime/paths.ts";
import { planWriteTarget, preparePlanWrite } from "../extensions/plan-mode/policy/markdown.ts";
import projectMemory from "../extensions/project-memory/index.ts";

function put(root: string, path: string, content = "# Fixture\n") {
	const file = join(root, path);
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, content);
}

const planRole = (path: string) => ({ id: "active", paths: [path], scope: "local", freshness: "fresh", role: "active-task-intent" });
const archiveRole = (path: string) => ({ id: "history", paths: [path], scope: "local", freshness: "stale", role: "historical-memory-map" });
function configure(root: string, documentation: string, areas: object[] = []) {
	put(root, "dotdotgod.config.json", JSON.stringify({ documentation: { root: documentation }, load: { documentationSummary: { exclude: [] } }, memory: { areas } }));
}

for (const name of ["M1", "M2", "M3", "M4"]) {
	test(`${name}: Pi routes, snapshot and shared map match the frozen fixture`, t => {
		const { root } = createFixture(t, name);
		const oracle = cases.matrix[name];
		assert.deepEqual(readPlanRoutes(root), { documentationRoot: oracle.documentationRoot, planDirectory: oracle.planDirectory, archiveDirectory: oracle.archiveDirectory });
		const snapshot = collectSnapshot(root);
		assert.deepEqual(snapshot.documentationPaths, oracle.sharedDocumentation);
		const map = runSharedDocumentationMap(root, 5);
		assert.deepEqual(map.data?.paths, oracle.sharedDocumentation);
		assert.equal(formatDocumentationTree(snapshot, 5), map.data?.tree);
		assert.equal(snapshot.present.filter(path => path === "README.md").length, 1);
		assert.doesNotMatch(buildLoadPrompt(root, "", snapshot, undefined, { documentationMap: map }), /\.\/README\.md|task\/README\.md|OUTPUT\.md|PRIVATE\.md/);
	});
}

test("normalized root and raw explicit routes agree with planning prompts and write authority", t => {
	const { root } = createFixture(t, "filesystem");
	configure(root, "docs/..", [planRole("a/../custom/plans/**"), archiveRole("./history/README.md")]);
	const routes = readPlanRoutes(root);
	assert.deepEqual(routes, { documentationRoot: ".", planDirectory: "custom/plans", archiveDirectory: "history" });
	for (const compact of [false, true]) {
		const prompt = buildPlanModeContextPrompt(compact, undefined, routes.documentationRoot, routes.planDirectory);
		assert.match(prompt, /custom\/plans\/<task-slug>\/README.md/);
		assert.doesNotMatch(prompt, /\.\/plan\//);
	}
	assert.ok(planWriteTarget(root, "custom/plans/task/README.md", routes.planDirectory));
	for (const path of ["README.md", "DESIGN.md", "plan/task/README.md", "history/plan/task/README.md", "custom/plans/README.md", "custom/plans/task/AGENTS.md", "custom/plans/task/CLAUDE.md", "custom/plans/task/CODEX.md"]) {
		assert.equal(planWriteTarget(root, path, routes.planDirectory), undefined, path);
	}
	for (const route of ["", ".", "./plan", "../plan"]) assert.equal(planWriteTarget(root, "plan/task/README.md", route), undefined);
});

test("unsafe raw roots or plan/archive routes disable saved writes without fallback", t => {
	const { root } = createFixture(t, "filesystem");
	for (const [docs, plan, archive] of [
		["../outside", "plan/**", "archive/README.md"], ["a/link_out/..", "plan/**", "archive/README.md"],
		[".", ".", "archive/README.md"], [".", "a/dangling/../plan/**", "archive/README.md"],
		[".", "a/link_in/../plan/**", "archive/README.md"], [".", "plan/**", "a/link_out/../README.md"],
	] as const) {
		configure(root, docs, [planRole(plan), archiveRole(archive)]);
		const routes = readPlanRoutes(root);
		assert.equal(routes.planDirectory, "", plan);
		assert.equal(routes.archiveDirectory, "", archive);
		assert.match(buildPlanModeContextPrompt(false, undefined, routes.documentationRoot, routes.planDirectory), /Do not edit or write/);
	}
});

test("shared Pi map and prompt serve external areas when the primary root is missing", t => {
	const { root } = createFixture(t, "M3");
	rmSync(join(root, "handbook"), { recursive: true });
	const snapshot = collectSnapshot(root);
	const map = runSharedDocumentationMap(root, 3);
	assert.deepEqual(snapshot.documentationPaths, ["DESIGN.md", "book/ch1.md", "packages/app/NOTES.md"]);
	assert.equal(formatDocumentationTree(snapshot, 3), map.data?.tree);
	assert.match(map.data!.tree, /^- handbook\/: missing\n- DESIGN\.md/);
	assert.deepEqual(extractDocsPathMentions("See ./README.md, README.md, spec/FEATURE.md and src/app.ts.", "."), ["README.md", "spec/FEATURE.md"]);
	assert.deepEqual(extractDocsPathMentions("See DESIGN.md and ./book/ch1.md.", "a/../handbook", map.data!.paths), ["DESIGN.md", "book/ch1.md"]);
});

test("Pi shared map omits local data while project_memory_load respects configured opt-in", async t => {
	const { root } = createFixture(t, "M4");
	configure(root, ".", [planRole("plan/**"), archiveRole("archive/README.md"), { id: "private", paths: ["private/**"], scope: "local", freshness: "fresh" }]);
	put(root, "private/LOCAL_ONLY.md");
	symlinkSync("private/LOCAL_ONLY.md", join(root, "LEAK.md"));
	symlinkSync("README.md", join(root, "ALIAS.md"));
	let tool: ToolDefinition | undefined;
	const appendEntry = t.mock.fn();
	projectMemory({ registerTool: (value: ToolDefinition) => { tool = value; }, on() {}, appendEntry, getFlag() {}, getActiveTools: () => [] } as unknown as ExtensionAPI);
	const signal = new AbortController().signal;
	const executeTool = t.mock.fn(async (name: string, args: unknown, options: { signal: AbortSignal }) => {
		assert.equal(name, "mcp__dotdotgod_context__project_load");
		assert.deepEqual(args, { focus: "" });
		assert.equal(options.signal, signal);
		return { isError: false, result: { details: { ok: true, documentationTree: ["./", "  - private/", "    - LOCAL_ONLY.md"] } } };
	});
	const result = await tool!.execute("memory", { focus: "" }, signal, undefined, { cwd: root, executeTool, sessionManager: { getBranch: () => [] } } as never);
	assert.equal(executeTool.mock.callCount(), 1);
	assert.equal(result.isError, undefined);
	assert.match(JSON.stringify(result.content), /compact mode.*LOCAL_ONLY\.md/);
	assert.deepEqual(result.details, result.structuredContent);
	assert.equal(appendEntry.mock.calls.filter(call => call.arguments[0] === "project-memory-load").length, 1);
	const snapshot = collectSnapshot(root);
	const map = runSharedDocumentationMap(root, 5);
	const prompt = buildLoadPrompt(root, "", snapshot, undefined, { documentationMap: map });
	assert.match(prompt, /Documentation map[^\n]*\n\.\//);
	assert.match(prompt, /GOOD_SPEC\.md/);
	assert.doesNotMatch(prompt, /LOCAL_ONLY|LEAK\.md|ALIAS\.md|CACHE\.md|PRIVATE\.md/);
	assert.equal(snapshot.documentationPaths?.filter(path => path === "README.md").length, 1);
	assert.ok(snapshot.missing.includes("plan/README.md"));
	assert.ok(snapshot.missing.includes("archive/README.md"));
	assert.doesNotMatch(prompt, /(?:plan|archive)\/README\.md/);
});

test("Pi write preflight checks current symlink and hardlink boundaries", t => {
	const { root } = createFixture(t, "M4");
	const path = "plan/new-task/README.md";
	assert.ok(preparePlanWrite(root, path, "plan"));
	put(root, path);
	assert.ok(planWriteTarget(root, path, "plan"));
	linkSync(join(root, path), join(root, "protected.md"));
	assert.equal(planWriteTarget(root, path, "plan"), undefined);
	rmSync(join(root, "protected.md"));
	renameSync(join(root, "plan/new-task"), join(root, "moved"));
	symlinkSync("../moved", join(root, "plan/new-task"));
	assert.equal(planWriteTarget(root, path, "plan"), undefined);
});
