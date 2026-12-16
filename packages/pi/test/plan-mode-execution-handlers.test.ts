import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { stripVTControlCharacters } from "node:util";
import { setTimeout as tick } from "node:timers/promises";
import { initTheme, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { ImpactState } from "@dotdotgod/cli/impact";

const jiti = createRequire(import.meta.resolve("@earendil-works/pi-coding-agent"))("jiti").createJiti(import.meta.url, { interopDefault: false });
const modulePath = (file: string) => new URL(`../extensions/plan-mode/${file}`, import.meta.url).pathname;
import { classifyPlanExecutionIntent, type PlanExecutionIntentVerdict } from "../extensions/plan-mode/execution-intent.ts";

type Install = typeof import("../extensions/plan-mode/index.ts").default;
const install = await jiti.import(modulePath("index.ts"), { default: true }) as Install;
const { loadReviewSnapshot } = await jiti.import(modulePath("controllers/review-gates.ts")) as typeof import("../extensions/plan-mode/controllers/review-gates.ts");
const { describePendingPlanDecisions } = await jiti.import(modulePath("controllers/decision-wizard.ts")) as typeof import("../extensions/plan-mode/controllers/decision-wizard.ts");
const { ChildManager } = await jiti.import(modulePath("children/manager.ts")) as typeof import("../extensions/plan-mode/children/manager.ts");
const { ExecutionEvidenceController } = await jiti.import(modulePath("controllers/execution-evidence.ts")) as typeof import("../extensions/plan-mode/controllers/execution-evidence.ts");
const plan = "docs/plan/task/README.md";
const other = "docs/plan/other/README.md";
const markdown = "# Task\n## Plan:\n1. Implement it\n2. Verify behavior\n";
const checks = "## Verification\n```sh\npnpm test\ngit status --short\n```\n";
const queue = "## Discussion Queue\n- [ ] Q1 scope blocks-execute-review: Pick storage?\n  - Options:\n    - A: Markdown\n  - Status: open\n";
const ordinaryEvidence = "## Evidence\n- E1 [Unverified] Caller scope | gap: inspect callers | affects: step 1\n";
const legacyEvidence = ordinaryEvidence.replace("[Unverified]", "[Unverified blocking]");
const mcp = "mcp__dotdotgod_context__execute";
const canary = "SECRET_CANARY_TOKEN_XYZ";
const assistant = (text: string, stopReason = "stop") => ({ role: "assistant", stopReason, content: [{ type: "text", text }] });
const boundary = (outcome = "completed") => ({ outcome, entries: [], continue: false, context: { canContinue: false, pendingMessages: [] } });
const passed = { ok: true, code: 0, timedOut: false, aborted: false, captureLimitExceeded: false };
const failed = { ok: false, code: 1 };
const journal = (customType: string, data: unknown) => ({ type: "custom", customType, data });
const chatEntry = (text: string, id = "reply", stopReason?: string) => ({ type: "message", id, message: assistant(text, stopReason) });

function fixture(root: string) {
	const cwd = join(root, "project");
	mkdirSync(cwd);
	const handlers = new Map<string, Function>();
	const commands = new Map<string, Function>();
	const tools = new Map<string, { execute: Function }>();
	let shortcut: Function;
	const branches = new Map<string, any[]>([["main", []], ["sibling", [journal("plan-mode", { version: 2, mode: { mode: "executing" } })]]]);
	let branch = "main";
	let activeTools: string[] = [];
	const registeredFlags = new Set<string>();
	const metricsPath = join(root, "metrics.jsonl");
	const flags = new Map<string, unknown>([["dd-context-debug-output", metricsPath]]);
	const calls: { kind: string; value: any }[] = [];
	const log = (kind: string, value: unknown) => calls.push({ kind, value });
	const read = (kind: string) => calls.filter(call => call.kind === kind).map(call => call.value);
	const active = () => branches.get(branch)!;
	const write = (text: string, path = plan) => {
		const file = join(cwd, path);
		mkdirSync(dirname(file), { recursive: true });
		writeFileSync(file, text);
	};
	write(markdown);
	write("# Other\n## Plan:\n1. New work\n", other);
	const hooks = {
		classify: (async () => ({ intent: "advisory", target: "unspecified", source: "skipped" })) as typeof classifyPlanExecutionIntent,
		append: (_type: string, _value: any) => {},
		select: async (_title: string, choices: string[]) => choices[0],
		custom: async (_factory: Function) => undefined as string | undefined,
		editor: async () => undefined as string | undefined,
	};
	install({
		on: (name: string, callback: Function) => handlers.set(name, callback),
		registerCommand: (name: string, command: { handler: Function }) => commands.set(name, command.handler),
		registerShortcut: (_key: unknown, config: { handler: Function }) => { shortcut = config.handler; },
		registerFlag: (name: string) => { registeredFlags.add(name); },
		registerTool: (tool: { name: string; execute: Function }) => tools.set(tool.name, tool),
		getFlag: (name: string) => flags.get(name),
		getAllTools: () => [...new Set(["read", "write", "edit", "bash", "grep", "web_search", "questionnaire", "my_tool", mcp, ...tools.keys()])].map(name => ({ name })),
		getActiveTools: () => activeTools,
		setActiveTools: (names: string[]) => { activeTools = names; log("tools", names); },
		appendEntry: (type: string, value: unknown) => {
			hooks.append(type, value);
			const entry = journal(type, structuredClone(value));
			active().push(entry);
			log("entry", entry);
		},
		sendUserMessage: (content: string, options: unknown) => log("follow-up", { content, options }),
		sendMessage: (message: unknown, options: unknown) => log("send", { message, options }),
	} as unknown as ExtensionAPI, { classifyExecutionIntent: (...args) => hooks.classify(...args) });
	const ctx = {
		cwd, hasUI: true, mode: "rpc" as string | undefined, getContextUsage: () => undefined,
		isIdle: () => true, isProjectTrusted: () => false,
		sessionManager: {
			getSessionId: () => "execution-fixture", getBranch: () => [...active()],
			getLeafId: () => active().at(-1)?.id ?? `${branch}:${active().length}`,
			getEntries: () => [...active(), ...branches.get("sibling")!],
		},
		ui: {
			theme: { fg: (color: string, text: string) => `${color}:${text}`, bold: (text: string) => text },
			setStatus: (key: string, value: unknown) => log("status", { key, value }),
			setWidget: (key: string, value: unknown) => log("widget", { key, value }),
			notify: (message: string, level: string) => log("notify", { message, level }),
			select: (title: string, choices: string[]) => { log("select", { title, choices }); return hooks.select(title, choices); },
			custom: (factory: Function) => { log("custom", true); return hooks.custom(factory); },
			editor: () => { log("editor", true); return hooks.editor(); },
		},
	};
	const emit = async (name: string, event: unknown = {}) => handlers.get(name)?.(event, ctx);
	const command = async (args = "") => commands.get("dd:plan")!(args, ctx);
	const bind = async (path: string) => {
		const { hasUI, mode } = ctx;
		ctx.hasUI = false;
		ctx.mode = "print";
		try { await command(path); }
		finally { Object.assign(ctx, { hasUI, mode }); }
	};
	const fileFree = () => { for (const path of [plan, other]) unlinkSync(join(cwd, path)); };
	const chooseChat = (choice: string) => { hooks.select = async (_title, labels) =>
		labels.find(label => label === choice)
			?? labels.find(label => label === "Read more" || label === "Continue"); };
	const choose = (prefix: string) => { hooks.select = async (_title, choices) => choices.find(choice => choice.startsWith(prefix)); };
	const review = async (prefix = "Execute") => {
		choose(prefix);
		await command(phase()?.artifact.pendingReviewPath ?? plan);
	};
	const approve = async (path = plan) => { choose("Execute"); await command(path); };
	const phase = () => active().filter(e => e.customType === "plan-mode").at(-1)?.data;
	const status = () => read("status").filter(update => update.key === "plan-mode").at(-1)?.value;
	const start = async (event = { prompt: "Proceed" }) => {
		const result = await emit("before_agent_start", event);
		if (result?.message) log("prompt", result.message);
		return result?.message;
	};
	const turn = async (text = "Continuing", stopReason = "stop") => emit("turn_end", { message: assistant(text, stopReason) });
	const settled = async (value: { aborted?: boolean } = { aborted: false }) => emit("agent_settled", value);
	const before = async (event: unknown = boundary()) => emit("agent_before_settle", event);
	let presentationId = 0;
	const beginPresentation = async (prompt = "Present the plan") => {
		await start({ prompt });
		await emit("agent_start");
		await emit("message_start", { message: { role: "user" } });
		active().push({ type: "message", id: `user-${++presentationId}`, message: { role: "user", content: prompt } });
	};
	const signalPresentation = async (source: "saved" | "chat" | "previous", path?: string, isError = false) => {
		const toolCallId = `present-${presentationId}`;
		const args = { source, ...(path === undefined ? {} : { planPath: path }) };
		assert.equal(await emit("tool_call", { toolName: "present_plan", toolCallId, input: args }), undefined);
		const result = await tools.get("present_plan")!.execute(toolCallId, args, undefined, undefined, ctx);
		const toolMessage = chatEntry("Presenting", `tool-${presentationId}`, "toolUse");
		const receipt = { role: "toolResult", toolName: "present_plan", toolCallId, isError, ...result };
		active().push(toolMessage, { type: "message", id: `result-${presentationId}`, message: receipt });
		await emit("turn_end", { ...boundary(), messageEntryId: toolMessage.id, message: toolMessage.message, toolResults: [receipt] });
		return result;
	};
	const finalPresentation = async (final = chatEntry("The plan is ready.", `final-${presentationId}`)) => {
		active().push(final);
		await emit("turn_end", { ...boundary(), messageEntryId: final.id, message: final.message, toolResults: [] });
		await emit("agent_end", { messages: [] });
	};
	const present = async (source: "saved" | "chat" | "previous", path?: string, final?: ReturnType<typeof chatEntry>) => {
		await beginPresentation();
		await signalPresentation(source, path);
		await finalPresentation(final);
		await before();
		await settled();
	};
	const offerChat = async () => {
		const finalEntry = [...active()].reverse().find(entry => entry.type === "message" && entry.message.role === "assistant");
		const index = active().lastIndexOf(finalEntry);
		assert.notEqual(index, -1);
		const [final] = active().splice(index, 1);
		await present("chat", undefined, final);
	};
	const tool = async (event: any) => {
		await emit("tool_execution_start", event);
		await emit("tool_result", event);
		await emit("tool_execution_end", event);
	};
	const edit = async (path = "src/unit.ts", isError = false) => tool({ toolName: "edit", toolCallId: `edit-${calls.length}`, isError, input: { path } });
	const metrics = () => readFileSync(metricsPath, "utf8").trim().split("\n").map(line => JSON.parse(line));
	const fork = async (name: string, entries: any[], event = "session_tree") => { branches.set(name, entries); branch = name; await emit(event); };
	return { cwd, ctx, hooks, calls, read, emit, command, bind, commands, present, beginPresentation, signalPresentation, finalPresentation, offerChat, fileFree, chooseChat, choose, review, approve, phase, status, start, turn, settled, before, tool, tools, edit, metrics, fork, write, flags, registeredFlags, active, activeTools: () => activeTools, shortcut: () => shortcut(ctx) };
}

function scenario(name: string, run: (h: ReturnType<typeof fixture>, root: string) => Promise<void>) {
	test(name, async () => {
		const root = mkdtempSync(join(tmpdir(), "plan-mode-exec-"));
		try { await run(fixture(root), root); }
		finally { rmSync(root, { recursive: true, force: true }); }
	});
}

const reviewIntent = { intent: "request_review", target: "unspecified", source: "host_fallback" } as const;
const input = (text: string, source = "interactive") => ({ text, source });

scenario("idle intent opens queue-first review for multilingual and contextual replies", async h => {
	await h.bind(plan);
	h.active().push({ type: "message", message: assistant("Saved the plan. Shall we execute it?") });
	h.hooks.classify = async (_ctx, payload) => {
		assert.match(payload.lastAssistantTurn ?? "", /Shall we execute/);
		assert.deepEqual(new Set(payload.activePlanSlugs), new Set(["task", "other"]));
		return reviewIntent;
	};
	h.choose("Keep chatting");
	for (const text of ["실행하자", "run this plan", "응", "dmd"]) {
		assert.deepEqual(await h.emit("input", input(text)), { action: "handled" });
		assert.equal(h.phase().mode.mode, "planning");
	}
	assert.equal(h.read("select").length, 4);
	h.write(markdown + queue);
	h.choose("Cancel");
	await h.command(plan);
	assert.match(h.read("select").at(-1).title, /Question 1\/1/);
	assert.equal(h.phase().mode.mode, "planning");
	assert.equal(h.read("follow-up").length, 0);
});

scenario("current intent opens review immediately for hyphenated prose", async h => {
	await h.bind(plan);
	h.hooks.classify = async () => ({ ...reviewIntent, target: "current" });
	h.choose("Keep chatting");
	assert.deepEqual(await h.emit("input", input("plan-mode로 실행하자")), { action: "handled" });
	assert.equal(h.read("select").length, 1);
	assert.match(h.read("select")[0].title, /docs\/plan\/task\/README\.md/);
	assert.equal(h.phase().mode.mode, "planning");
	assert.equal(h.read("follow-up").length, 0);
});

scenario("negative verdicts preserve pending review and extension inputs preserve latest planning request", async h => {
	await h.bind(plan);
	let calls = 0;
	h.hooks.classify = async () => { calls++; return { ...reviewIntent, intent: "advisory" }; };
	for (const text of ["run tests", "테스트 돌려봐", "Execute the plan in docs/plan/task/README.md — 이렇게 치면 돼?", "실행하지 마", "응"]) {
		assert.deepEqual(await h.emit("input", input(text)), { action: "continue" });
		assert.equal(h.phase().artifact.pendingReviewPath, plan);
	}
	assert.deepEqual(await h.emit("input", input("extension payload", "extension")), { action: "continue" });
	await h.start({ prompt: "extension payload" });
	assert.equal(h.phase().artifact.lastPlanningRequest, `Use existing plan ${plan}`);
	assert.equal(calls, 5);
	assert.equal(h.read("select").length, 0);
});

scenario("planning requests preserve marker and continuation prose without assuming input provenance", async h => {
	await h.command();
	for (const [prompt, source] of [
		['Explain "[PLAN MODE ACTIVE]" in this transcript.', "interactive"],
		["Continue the latest Plan Mode request after planning-focused compaction.", "rpc"],
		["Continue the following Plan Mode request after planning-focused compaction.", undefined],
	] as const) {
		if (source) await h.emit("input", input(prompt, source));
		await h.start({ prompt });
		assert.equal(h.phase().artifact.lastPlanningRequest, prompt);
	}
	const prior = h.phase().artifact.lastPlanningRequest;
	await h.start({ messageType: "custom", prompt: "Not a user request" } as never);
	assert.equal(h.phase().artifact.lastPlanningRequest, prior);
});

scenario("an unattributed turn is not discarded while an inline request is pending", async h => {
	await h.command("Draft a plan first");
	const prompt = "Explain [PLAN MODE ACTIVE] instead";
	await h.start({ prompt });
	assert.equal(h.phase().artifact.lastPlanningRequest, prompt);
	assert.equal(h.phase().artifact.pendingInlinePlanningRequest, undefined);
});

for (const hasUI of [true, false]) scenario(`ambiguous review saves one bound plan (UI=${hasUI})`, async h => {
	h.ctx.hasUI = hasUI;
	h.ctx.mode = hasUI ? "rpc" : "print";
	await h.command();
	h.hooks.classify = async () => ({ ...reviewIntent, target: "ambiguous" });
	const prompt = "Review the deployment plan";
	const fresh = "docs/plan/deployment-rollback-checks/README.md";
	const existing = [plan, other].map(path => readFileSync(join(h.cwd, path), "utf8"));
	const author = async () => {
		assert.deepEqual(await h.emit("input", input(prompt)), { action: "continue" });
		return (await h.start({ prompt })).content;
	};
	const lastNotice = () => hasUI ? h.read("notify").at(-1)?.message : h.read("send").at(-1)?.message.content;
	const presentationDenied = async () => {
		const args = { source: "chat" };
		assert.equal((await h.emit("tool_call", { toolName: "present_plan", input: args })).block, true);
		await assert.rejects(h.tools.get("present_plan")!.execute("show", args, undefined, undefined, h.ctx), /active planning turn/);
	};
	assert.match(await author(), /descriptive ASCII kebab-case.*deployment-rollback-checks/);
	assert.equal(h.phase().artifact.freshPlan.path, undefined);
	await presentationDenied();
	const call = { toolName: "write", toolCallId: "fresh-write", input: { path: fresh } };
	const collision = await h.emit("tool_call", { ...call, input: { path: plan } });
	assert.match(collision.reason, /not overwritten.*docs\/plan\/task-2\/README\.md/);
	assert.equal(h.phase().artifact.freshPlan.path, undefined);
	await h.settled();
	assert.equal(lastNotice(), "Plan was not saved: no new plan path was written.");

	await author();
	assert.equal(await h.emit("tool_call", call), undefined);
	assert.equal(h.phase().artifact.freshPlan.path, fresh, "the lock persists before native execution");
	assert.equal((await h.emit("tool_call", { ...call, toolCallId: "duplicate-write" })).block, true);
	await h.emit("tool_result", { ...call, isError: true });
	await h.settled();
	assert.equal(lastNotice(), `Plan was not saved: ${fresh}.`);
	assert.equal(h.phase().artifact.freshPlan.saved, false);
	assert.equal(existsSync(join(h.cwd, fresh)), false);
	assert.ok((await author()).includes(`only at ${fresh}`));
	assert.match((await h.emit("tool_call", { ...call, input: { path: other } })).reason, /only to/);
	assert.equal(await h.emit("tool_call", call), undefined);
	h.write("# New deployment plan", fresh);
	await h.emit("tool_result", { ...call, toolCallId: "wrong-id", isError: false, content: [] });
	assert.equal(h.phase().artifact.freshPlan.saved, false);
	assert.equal(h.phase().artifact.currentPlanPath, undefined);
	const receipt = await h.emit("tool_result", { ...call, isError: false, content: [] });
	assert.equal(receipt.content.at(-1).text, `Created plan: ${fresh}`);
	assert.equal(h.phase().artifact.currentPlanPath, fresh);
	await presentationDenied();
	assert.match((await h.emit("tool_call", call)).reason, /edit, not write/);
	const edit = { ...call, toolName: "edit", toolCallId: "fresh-edit" };
	const support = fresh.replace("README.md", "DETAILS.md");
	assert.equal((await h.emit("tool_call", { ...edit, input: { path: support } })).block, true);
	assert.equal(await h.emit("tool_call", edit), undefined);
	await h.emit("tool_result", { ...edit, isError: false });
	await h.settled();

	h.hooks.classify = async () => ({ ...reviewIntent, intent: "advisory" });
	const followup = "Add verification";
	assert.deepEqual(await h.emit("input", input(followup)), { action: "continue" });
	assert.ok((await h.start({ prompt: followup })).content.includes(`bound plan ${fresh}`));
	assert.equal((await h.emit("tool_call", { ...edit, input: { path: other } })).block, true);
	assert.equal(await h.emit("tool_call", { ...call, input: { path: support } }), undefined);
	assert.equal(await h.emit("tool_call", edit), undefined);
	h.write("# New deployment plan\n## Verification", fresh);
	await h.emit("tool_result", { ...edit, isError: false });
	assert.deepEqual(readdirSync(join(h.cwd, "docs/plan")).sort(), ["deployment-rollback-checks", "other", "task"]);
	assert.deepEqual([plan, other].map(path => readFileSync(join(h.cwd, path), "utf8")), existing);
	assert.equal(h.read("select").length, 0);
	assert.equal(h.phase().mode.mode, "planning");
});

scenario("locked review refuses external and partial destinations; named misses do not create a plan", async h => {
	await h.command();
	h.hooks.classify = async (_ctx, { userMessage }) => ({
		...reviewIntent, target: userMessage.startsWith("Missing") ? "missing_named" : "ambiguous",
	});
	assert.deepEqual(await h.emit("input", input("Missing plan")), { action: "handled" });
	assert.match(h.read("notify").at(-1).message, /No other plan/);
	assert.equal(h.phase().artifact.freshPlan, undefined);
	const prompt = "Review a plan";
	await h.emit("input", input(prompt));
	await h.start({ prompt });
	const path = "docs/plan/review-rollout/README.md";
	const call = { toolName: "write", toolCallId: "locked", input: { path } };
	assert.equal(await h.emit("tool_call", call), undefined);
	await h.emit("tool_result", { ...call, isError: true });
	mkdirSync(dirname(join(h.cwd, path)));
	const occupied = `Could not create ${path}: destination already exists. It was not overwritten.`;
	assert.equal((await h.emit("tool_call", call)).reason, occupied);
	h.write("existing content", path);
	assert.equal((await h.emit("tool_call", call)).reason, occupied);
	assert.equal(readFileSync(join(h.cwd, path), "utf8"), "existing content");
	assert.deepEqual(h.phase().artifact.freshPlan, { requestKey: h.phase().artifact.freshPlan.requestKey, path, saved: false });
});

scenario("fresh review accepts native absolute paths under a symlinked workspace", async (h, root) => {
	const realRoot = realpathSync(h.cwd);
	const alias = join(root, "workspace-alias");
	const outside = `${alias}-outside`;
	symlinkSync(realRoot, alias);
	symlinkSync(realRoot, outside);
	h.ctx.cwd = alias;
	await h.command();
	h.hooks.classify = async () => ({ ...reviewIntent, target: "ambiguous" });
	const prompt = "Review the rollout";
	await h.emit("input", input(prompt));
	await h.start({ prompt });
	const path = "docs/plan/rollout-checks/README.md";
	const aliasPath = join(alias, path);
	const call = (path: string) => ({ toolName: "write", toolCallId: "alias-write", input: { path } });
	for (const rejected of [`${alias}/docs/plan/../plan/rollout-checks/README.md`, `${aliasPath}\t`, `file:${aliasPath}`, join(outside, path)]) {
		assert.equal((await h.emit("tool_call", call(rejected))).block, true);
		assert.equal(h.phase().artifact.freshPlan.path, undefined);
	}
	assert.match((await h.emit("tool_call", call(join(alias, plan)))).reason, /task-2\/README\.md/);
	const dir = dirname(aliasPath);
	symlinkSync(join(realRoot, "docs/plan/task"), dir);
	assert.match((await h.emit("tool_call", call(aliasPath))).reason, /rollout-checks-2\/README\.md/);
	assert.equal(h.phase().artifact.freshPlan.path, undefined);
	unlinkSync(dir);

	assert.equal(await h.emit("tool_call", call(aliasPath)), undefined);
	assert.equal(h.phase().artifact.freshPlan.path, path);
	await h.emit("tool_result", { ...call(aliasPath), isError: true });
	await h.settled();
	assert.equal(h.phase().artifact.freshPlan.saved, false);
	await h.emit("input", input(prompt));
	await h.start({ prompt });
	for (const spelling of [path, join(realRoot, path)]) {
		assert.equal(await h.emit("tool_call", call(spelling)), undefined);
		await h.emit("tool_result", { ...call(spelling), isError: true });
	}
	assert.equal(await h.emit("tool_call", call(aliasPath)), undefined);
	assert.equal(await h.emit("tool_result", { ...call(join(alias, other)), isError: false, content: [] }), undefined);
	assert.equal(h.phase().artifact.freshPlan.saved, false);
	assert.equal(h.phase().artifact.currentPlanPath, undefined);
	assert.equal(await h.emit("tool_call", call(aliasPath)), undefined);
	assert.equal((await h.emit("tool_call", { ...call(path), toolCallId: "concurrent" })).block, true);
	h.write("# Rollout", path);
	const result = await h.emit("tool_result", { ...call(aliasPath), isError: false, content: [] });
	assert.equal(result.content.at(-1).text, `Created plan: ${path}`);
	assert.equal(h.phase().artifact.freshPlan.saved, true);
	assert.equal(h.phase().artifact.currentPlanPath, path);
	await h.settled();

	h.hooks.classify = async () => ({ ...reviewIntent, intent: "advisory" });
	const followUp = "Add verification";
	await h.emit("input", input(followUp));
	assert.ok((await h.start({ prompt: followUp })).content.includes(`bound plan ${path}`));
	const edit = (path: string) => ({ ...call(path), toolName: "edit", toolCallId: "alias-edit" });
	assert.match((await h.emit("tool_call", edit(join(alias, other)))).reason, /Follow-up plan edits belong to/);
	assert.equal(await h.emit("tool_call", edit(aliasPath)), undefined);
	await h.emit("tool_result", { ...edit(aliasPath), isError: false });
	assert.equal(h.phase().artifact.currentPlanPath, path);
});

scenario("v2 restore preserves pending and legacy UUID plans and drops malformed fresh plans", async h => {
	const requestKey = "a".repeat(64);
	const legacy = "docs/plan/review-01234567-89ab-cdef-0123-456789abcdef/README.md";
	h.write(markdown, legacy);
	const pending = { requestKey, saved: false };
	const locked = { ...pending, path: legacy };
	const saved = { ...locked, saved: true };
	const invalid = [
		{ ...pending, saved: true }, { ...pending, path: null },
		{ ...pending, path: `./${legacy}` }, { ...pending, path: "docs/plan/../archive/README.md" },
		{ ...locked, requestKey: "invalid" }, { ...locked, saved: "false" },
	];
	for (const [i, freshPlan] of [pending, locked, saved, ...invalid].entries()) {
		await h.fork(`restore-${i}`, [journal("plan-mode", { version: 2, mode: { mode: "planning" }, artifact: { freshPlan } })]);
		await h.start();
		assert.deepEqual(h.phase().artifact.freshPlan, i < 3 ? freshPlan : undefined);
	}
});

scenario("a read in a trusted project with custom roots requests no policy confirmation", async h => {
	h.ctx.isProjectTrusted = () => true;
	writeFileSync(join(h.cwd, "dotdotgod.config.json"), JSON.stringify({ documentation: { root: "knowledge" } }));
	await h.command();
	assert.equal(await h.emit("tool_call", { toolName: "read", input: { path: "screenshot.png" } }), undefined);
	assert.equal(h.read("select").length, 0);
});

scenario("typed classifier rejects stale named plans and cannot grant execution without the offered Execute choice", async h => {
	await h.bind(plan);
	let stale = true, calls = 0;
	const model = { provider: "openai", id: "gpt-6-luna" };
	Object.assign(h.ctx, { modelRegistry: {
		getModelOfType: () => model,
		getAvailableOfType: async () => [model],
		classify: async (_model: unknown, payload: { questions: Record<string, { criteria: Record<string, string> }> }) => {
			calls++;
			const key = Object.entries(payload.questions.plan_slug!.criteria).find(([, slug]) => slug === "other")?.[0];
			assert.ok(key);
			if (stale) unlinkSync(join(h.cwd, other));
			const winners = { intent: "request_review", target: "named", plan_slug: key };
			return { stopReason: "stop", answers: Object.fromEntries(Object.entries(winners).map(([id, choice]) => [id, {
				type: "choice", choice, confidence: 1,
				probabilities: Object.fromEntries(Object.keys(payload.questions[id]!.criteria).map(key => [key, Number(key === choice)])),
			}])) };
		},
	} });
	writeFileSync(join(h.cwd, "dotdotgod.config.json"), JSON.stringify({ decision: { mode: "model", provider: "host-classifier", model: "openai/gpt-6-luna" } }));
	h.hooks.classify = classifyPlanExecutionIntent;
	assert.deepEqual(await h.emit("input", input("Run the other plan")), { action: "handled" });
	assert.match(h.read("notify").at(-1).message, /No other plan/);
	assert.equal(h.read("select").length, 0);
	stale = false;
	h.write(markdown, other);
	h.choose("Keep chatting");
	assert.deepEqual(await h.emit("input", input("Run the other plan")), { action: "handled" });
	assert.match(h.read("select").at(-1).title, /other\/README/);
	assert.equal(h.phase().mode.mode, "planning");
	assert.equal(h.read("follow-up").length, 0);
	h.choose("Execute");
	assert.deepEqual(await h.emit("input", input("Run the other plan")), { action: "handled" });
	assert.equal(h.phase().mode.mode, "executing");
	assert.equal(h.phase().artifact.currentPlanPath, other);
	assert.equal(calls, 3);
});

scenario("intent uses the configured documentation root independently of loaded project memory", async h => {
	writeFileSync(join(h.cwd, "dotdotgod.config.json"), JSON.stringify({ documentation: { root: "handbook" } }));
	const alternate = "handbook/plan/custom/README.md";
	h.write(markdown, alternate);
	await h.command();
	const memory = new ImpactState(h.cwd, h.ctx.sessionManager.getSessionId()) as ImpactState & {
		markLoaded(): Promise<void>;
		getLoadState(): Promise<unknown>;
	};
	await memory.markLoaded();
	const loaded = await memory.getLoadState();
	h.hooks.classify = async (_ctx, payload) => {
		assert.deepEqual(payload.activePlanSlugs, ["custom"]);
		return reviewIntent;
	};
	h.choose("Keep chatting");
	assert.deepEqual(await h.emit("input", input(`Review ${alternate}`)), { action: "handled" });
	assert.match(h.read("select").at(-1).title, /handbook\/plan\/custom\/README\.md/);
	assert.deepEqual(await memory.getLoadState(), loaded);
});

scenario("plan intent and execution approval both reject stale input or branch results", async h => {
	await h.bind(plan);
	let resolve!: (verdict: PlanExecutionIntentVerdict) => void;
	h.hooks.classify = () => new Promise(settle => { resolve = settle; });
	const older = h.emit("input", input("run this plan"));
	const first = resolve;
	const newer = h.emit("input", input("run tests"));
	const second = resolve;
	first(reviewIntent);
	assert.deepEqual(await older, { action: "continue" });
	second({ ...reviewIntent, intent: "advisory" });
	assert.deepEqual(await newer, { action: "continue" });
	assert.equal(h.read("select").length, 0);
	const pending = h.emit("input", input("실행하자"));
	await h.fork("new", [journal("plan-mode", h.phase())]);
	resolve(reviewIntent);
	assert.deepEqual(await pending, { action: "continue" });
	assert.equal(h.read("select").length, 0);
	h.hooks.classify = async () => reviewIntent;
	h.hooks.select = async (_title, labels) => {
		await h.emit("input", input("stop"));
		return labels[0];
	};
	assert.deepEqual(await h.emit("input", input("run this plan")), { action: "handled" });
	assert.equal(h.phase().mode.mode, "planning");
	assert.equal(h.phase().artifact.pendingReviewPath, undefined);
});

scenario("intent does not authorize changed bytes or headless execution and logs canonical errors only", async h => {
	await h.bind(plan);
	h.hooks.classify = (ctx, request) => classifyPlanExecutionIntent(ctx, request, {
		resolveProfile: () => ({ profile: { mode: "advisory", timeoutMs: 2000 } }),
		completePrompt: async () => JSON.stringify({ intent: "execute", target: "named", planSlug: "../AGENTS.md", reason: canary }),
	});
	assert.deepEqual(await h.emit("input", input("run this plan")), { action: "continue" });
	assert.deepEqual(h.read("entry").at(-1).data, { errorCode: "response_invalid", source: "host_fallback" });
	h.hooks.classify = async () => reviewIntent;
	h.hooks.select = async (_title, labels) => { h.write(markdown + "\nChanged after review."); return labels[0]; };
	assert.deepEqual(await h.emit("input", input("run this plan")), { action: "handled" });
	assert.equal(h.phase().mode.mode, "planning");
	h.ctx.hasUI = false;
	h.ctx.mode = "print";
	assert.deepEqual(await h.emit("input", input("run this plan")), { action: "handled" });
	assert.equal(h.phase().mode.mode, "planning");
	assert.equal(h.read("send").length, 0);
});

const bash = (id: string, command = "pnpm test", code = 0) => ({ toolName: "bash", toolCallId: id, isError: code !== 0, input: { command }, structuredContent: { exit_code: code } });
const batch = (id: string, commands: unknown[], results: unknown[], isError = false) => ({
	toolName: mcp, toolCallId: id, input: { commands }, isError,
	structuredContent: { isError: false, structuredContent: { concurrency: 2, results } },
});

scenario("saved plan request completes only after failed verification is retried successfully", async h => {
	const request = "Plan the update to src/unit.ts";
	await h.command(request);
	assert.deepEqual(h.read("follow-up"), [{ content: request, options: { deliverAs: "followUp" } }]);
	assert.equal(h.phase().mode.mode, "planning");
	await h.emit("input", input(request, "extension"));
	await h.beginPresentation(request);
	assert.equal(h.read("prompt").at(-1).customType, "plan-mode-context");
	h.write(markdown + "## Verification\n- `pnpm test`\n");
	await h.signalPresentation("saved", plan);
	await h.finalPresentation();
	await h.before();
	assert.equal(h.read("select").length, 0);
	h.hooks.select = async (title, choices) => {
		assert.ok(title.includes(plan));
		assert.match(title, /2 steps.*1 check/);
		assert.deepEqual(choices, ["Execute", "Keep chatting"]);
		assert.equal(h.read("entry").some(e => e.customType === "plan-mode-execute"), false);
		return "Execute";
	};
	await h.settled();
	assert.equal(h.read("select").length, 1);
	assert.equal(h.phase().mode.mode, "executing");
	const { attemptId } = h.phase().executionEvidence;
	const approvals = h.read("entry").filter(e => e.customType === "plan-mode-execute");
	assert.equal(approvals.length, 1);
	assert.equal(approvals[0].data.attemptId, attemptId);
	assert.equal(approvals[0].data.planPath, plan);
	await tick(0);
	assert.equal(h.read("follow-up").length, 2);
	const handoff = h.read("follow-up").at(-1);
	assert.equal(handoff.content, approvals[0].data.content);
	assert.deepEqual(handoff.options, { deliverAs: "followUp" });
	await h.emit("input", input(handoff.content, "extension"));
	const execution = await h.start({ prompt: handoff.content });
	assert.equal(execution.customType, "plan-execution-context");
	assert.equal(execution.details.attemptId, attemptId);

	await h.emit("turn_start");
	await h.edit();
	await h.tool(bash("check-failed", "pnpm test", 1));
	await h.turn("[DONE:1] [DONE:2]");
	assert.deepEqual(h.phase().execution.todos.map((todo: { completed: boolean }) => todo.completed), [true, true]);
	assert.match(h.status(), /2\/2 · V0\/1 · verify/);
	const continuation = await h.before();
	assert.equal(continuation.continue, true);
	assert.match(continuation.entries[0].content, /Verification #1.*outcome: failed/);
	assert.equal(h.phase().mode.mode, "executing");

	await h.emit("turn_start");
	await h.tool(bash("check-passed"));
	await h.turn("Updated src/unit.ts; pnpm test passed.");
	assert.deepEqual(h.phase().executionEvidence.passedRequiredRevisions, { V1: 1 });
	assert.match(h.status(), /2\/2 · V1\/1/);
	assert.doesNotMatch(h.status(), /verify/);
	assert.equal(await h.before(), undefined);
	assert.equal(h.phase().mode.mode, "executing");
	await h.settled();
	assert.equal(h.phase().mode.mode, "off");
	assert.deepEqual(h.phase().execution.todos, []);
	assert.equal(h.phase().executionEvidence, undefined);
	assert.equal(h.status(), undefined);
});

for (const body of ["# Zero steps\n", markdown]) {
	scenario(`H1 approval turn does not settle ${body.startsWith("# Zero") ? "zero" : "two"} todos`, async h => {
		h.write(body);
		await h.approve();
		assert.deepEqual(h.calls.slice(-4).map(call => call.kind === "entry" ? call.value.customType : call.kind), ["plan-mode-execute", "plan-mode", "tools", "status"]);
		assert.equal(await h.before(), undefined);
		await h.settled();
		assert.equal(h.phase().mode.mode, "executing");
		assert.equal(h.read("follow-up").length, 0);
		await tick(0);
		assert.equal(h.read("follow-up").length, 1);
		await h.turn("[DONE:1] [DONE:2]");
		assert.equal(await h.before(), undefined);
		await h.settled();
		assert.equal(h.phase().mode.mode, "off");
		assert.equal(h.status(), undefined);
		assert.equal(h.read("notify").length, 1); // Mode enabled; Execute is the only approval.
	});
}

scenario("H1 handoff timer is canceled when toggled off before dispatch", async h => {
	await h.approve();
	await h.command();
	await tick(0);
	assert.equal(h.read("follow-up").length, 0);
	assert.equal(h.phase().mode.mode, "off");
});

for (const failingType of ["plan-mode-execute", "plan-mode"]) {
	scenario(`H1 approval rollback if ${failingType} cannot be written`, async h => {
		await h.bind(plan);
		const tools = h.activeTools();
		h.hooks.append = (type, data) => {
			if (type === failingType && (type === "plan-mode-execute" || data.mode.mode === "executing")) throw Error(canary);
		};
		await h.review();
		await tick(0);
		assert.deepEqual(h.activeTools(), tools);
		assert.equal(h.phase().mode.mode, "planning");
		assert.equal(h.read("follow-up").length, 0);
		assert.match(h.read("notify").at(-1).message, /Plan review failed safely/);
		assert.doesNotMatch(JSON.stringify(h.read("notify")), new RegExp(canary));
	});
}

scenario("H1 headless toggling persists without requiring an initialized TUI theme", async h => {
	h.ctx.hasUI = false;
	h.ctx.mode = "json";
	Object.defineProperty(h.ctx.ui, "theme", { get() { throw Error("Theme not initialized"); } });
	await h.command();
	assert.equal(h.phase().mode.mode, "planning");
	await h.emit("session_start");
	assert.equal(h.status(), "⏸ plan");
});

for (const drift of ["bytes", "stay", "symlink", "deleted", "stale", "invalid-utf8"]) {
	scenario(`H2 RPC review rechecks only Execute (${drift})`, async (h, root) => {
		h.write(markdown + checks);
		if (drift === "invalid-utf8") writeFileSync(join(h.cwd, plan), Buffer.concat([Buffer.from(markdown + checks), Buffer.from([0xfe])]));
		await h.bind(plan);
		h.hooks.select = async (_title, choices) => {
			if (drift === "bytes" || drift === "stay") h.write(markdown);
			if (drift === "stale") await h.fork("off", []);
			if (drift === "deleted" || drift === "symlink") unlinkSync(join(h.cwd, plan));
			if (drift === "symlink") {
				const outside = join(root, "identical.md");
				writeFileSync(outside, markdown + checks);
				symlinkSync(outside, join(h.cwd, plan));
			}
			if (drift === "invalid-utf8") writeFileSync(join(h.cwd, plan), Buffer.concat([Buffer.from(markdown + checks), Buffer.from([0xff])]));
			return choices[drift === "stay" ? 1 : 0];
		};
		await h.command(plan);
		assert.equal(h.read("custom").length, 0);
		assert.equal(h.read("select").at(-1)?.title, `Plan mode - choose next action after reviewing ${plan} (2 steps, 2 checks)`);
		assert.equal(h.read("entry").filter(entry => entry.customType === "plan-mode-execute").length, 0);
		const notices = JSON.stringify(h.read("notify"));
		assert.doesNotMatch(notices, /UI unavailable/);
		assert.equal(notices.includes("Plan changed during review"), !["stay", "stale"].includes(drift));
	});
}

scenario("H2 TUI preview uses the original saved markdown and contract counts", async h => {
	initTheme("dark");
	h.ctx.mode = "tui";
	h.write(markdown + checks);
	await h.bind(plan);
	let preview = "";
	h.hooks.custom = async factory => {
		h.write("# Replacement");
		let choice: string | undefined;
		const component = factory(undefined, { fg: (_: string, text: string) => text, bold: (text: string) => text }, undefined, (value: string) => { choice = value; });
		preview = component.render(80).join("\n");
		component.handleInput("k");
		return choice;
	};
	await h.command(plan);
	assert.match(preview, /Plan Mode Review \(2 steps · 2 checks\)/);
	assert.match(preview, /Implement it/);
	assert.doesNotMatch(preview, /Replacement/);
	assert.equal(h.read("select").length, 0);
	assert.equal(h.phase().mode.mode, "planning");
	assert.ok(!h.read("notify").some(n => n.message.includes("changed during review")));
});

for (const surface of ["rpc", "tui", "custom error"] as const) {
	for (const [kind, evidence] of [
		["unverified", ordinaryEvidence],
		["mixed", legacyEvidence + "- malformed row\n"],
		["malformed only", "## Evidence\n- malformed row\n"],
	] as const) {
		scenario(`H2 evidence review on ${surface} (${kind})`, async h => {
			initTheme("dark");
			h.ctx.mode = surface === "rpc" ? "rpc" : "tui";
			h.write(markdown + checks + evidence);
			await h.bind(plan);
			const assertSummary = (preview: string) => {
				if (kind === "malformed only") assert.doesNotMatch(preview, /Evidence Summary|1 evidence/);
				else assert.match(preview, /gap: inspect callers \(affects: step 1\)/);
				assert.doesNotMatch(preview, /Blocking Evidence Review|Execute disabled/);
			};
			h.hooks.custom = async factory => {
				if (surface === "custom error") throw new Error("test: unavailable overlay");
				let choice: string | undefined;
				const component = factory(undefined, h.ctx.ui.theme, undefined, (value: string) => { choice = value; });
				const lines = stripVTControlCharacters(component.render(116).join(" ")).replace(/\s+/g, " ");
				if (kind !== "malformed only") assert.match(lines, /Unverified assumptions present/);
				assertSummary(lines);
				component.handleInput("e");
				assert.equal(choice, "execute");
				return choice;
			};
			h.hooks.select = async () => "Execute";
			await h.command(plan);
			assert.equal(h.read("custom").length, surface === "rpc" ? 0 : 1);
			const selection = h.read("select").at(-1);
			if (surface !== "tui") {
				if (kind !== "malformed only") assert.match(selection.title, /1 evidence \(1 unverified\)/);
				assertSummary(selection.title);
				assert.deepEqual(selection.choices, ["Execute", "Keep chatting"]);
			} else assert.equal(selection, undefined);
			assert.ok(h.read("notify").every(n => !/Execute is disabled|malformed Evidence/i.test(n.message)));
			assert.equal(h.read("notify").some(n => /using fallback selector/.test(n.message)), surface === "custom error");
			assert.equal(h.phase().mode.mode, "executing");
			assert.equal(h.read("entry").filter(e => e.customType === "plan-mode-execute").length, 1);
			await tick(0);
			assert.equal(h.read("follow-up").length, 1);
		});
	}
}

scenario("H2 Discussion Queue takes precedence over advisory evidence, even if malformed", async h => {
	for (const evidence of [legacyEvidence, "## Evidence\n- malformed"]) {
		h.write(markdown + queue + evidence);
		await h.bind(plan);
		await h.review("Cancel");
		assert.match(h.read("select").at(-1).title, /Question 1\/1: Pick storage/);
		assert.equal(h.phase().mode.mode, "planning");
	}
	assert.equal(h.read("select").length, 2);
	assert.ok(h.read("notify").every(n => !/Execute is disabled|malformed Evidence/i.test(n.message)));
});

scenario("H2 headless review does not execute or nag about evidence", async h => {
	h.ctx.hasUI = false;
	h.ctx.mode = "json";
	h.write(markdown + legacyEvidence + "- malformed row\n");
	await h.bind(plan);
	await h.review();
	assert.equal(h.read("select").length, 0);
	assert.equal(h.phase().mode.mode, "planning");
	const notice = h.read("send").at(-1).message.content;
	assert.match(notice, /Interactive execution approval is required/);
	assert.doesNotMatch(notice, /evidence/i);
});

for (const broken of ["malformed", "101", "unreadable"]) {
	scenario(`H2 saved-plan load fails closed (${broken})`, async h => {
		await h.bind(plan);
		if (broken === "unreadable") unlinkSync(join(h.cwd, plan));
		else h.write(markdown + "## Verification\n```sh\n" + (broken === "101" ? Array.from({ length: 101 }, (_, i) => `pnpm test x${i}`).join("\n") + "\n```\n" : "pnpm test"));
		await h.review();
		assert.equal(h.read("select").length, 0);
		assert.deepEqual(h.phase().execution.todos, []);
		assert.match(h.read("notify").at(-1).message, broken === "unreadable" ? /No other plan was selected/ : /Plan review failed safely/);
	});
}

scenario("H2 wizard rejects byte-identical symlink drift", async (h, root) => {
	h.write(markdown + queue);
	await h.bind(plan);
	h.hooks.select = async () => {
		const target = join(root, "identical.md");
		writeFileSync(target, markdown + queue);
		unlinkSync(join(h.cwd, plan));
		symlinkSync(target, join(h.cwd, plan));
		return "1. A: Markdown";
	};
	await h.command(plan);
	assert.match(h.read("notify").at(-1).message, /Draft answers discarded/);
	assert.equal(h.read("follow-up").length, 0);
});

scenario("H2/H6 candidate cancel preserves approved progress and same-plan debt, different approval clears it", async h => {
	await h.approve();
	await h.edit();
	await h.turn("[DONE:1]");
	await h.bind(other);
	assert.equal(h.phase().artifact.currentPlanPath, plan);
	assert.equal(h.phase().artifact.pendingReviewPath, other);
	await h.review("Cancel");
	assert.equal(h.phase().execution.todos[0].completed, true);
	assert.equal(h.phase().executionEvidence.sourceEditRevision, 1);
	await h.approve();
	assert.equal(h.phase().executionEvidence.unverifiedDebt, true);
	assert.match(h.status(), /verify/);
	await h.approve(other);
	assert.equal(h.phase().artifact.currentPlanPath, other);
	assert.equal(h.phase().executionEvidence.unverifiedDebt, undefined);
	assert.equal(h.phase().execution.todos.length, 1);
	await h.emit("session_shutdown");
});

for (const kind of ["clean", "late Esc", "direct Esc", "missing aborted", "write failure", "first host error", "same-turn error→Esc"]) {
	scenario(`H3 settlement ${kind}`, async h => {
		h.flags.set("dd-context-debug", true);
		h.write(markdown + ordinaryEvidence);
		await h.approve();
		await tick(0);
		if (!kind.includes("error")) await h.turn("[DONE:1] [DONE:2]");
		const count = h.read("entry").length;
		if (kind !== "direct Esc") assert.equal(await h.before(boundary(kind.includes("error") ? "error" : "completed")), undefined);
		assert.equal(h.phase().mode.mode, "executing");
		assert.equal(h.read("entry").length, count);
		if (kind === "write failure") h.hooks.append = (_type, data) => { if (data.mode?.mode === "off") throw Error(canary); };
		await h.settled(kind === "missing aborted" ? {} : { aborted: ["late Esc", "direct Esc", "same-turn error→Esc"].includes(kind) });
		const clean = kind === "clean";
		assert.equal(h.read("entry").length, count + Number(clean));
		assert.equal(h.phase().mode.mode, clean ? "off" : "executing");
		assert.equal(h.metrics().filter(row => row.event === "plan-mode:execution-complete").length, Number(clean));
		if (kind.includes("Esc") || kind === "first host error") assert.match(h.status(), /paused/);
		if (kind === "write failure") assert.match(h.read("notify").at(-1).message, /execution remains active/);
	});
}

scenario("H3 continuation keeps prior drafts, stops on no progress, refreshes on user reply and exhausts budget", async h => {
	h.write(markdown + checks);
	await h.approve();
	await tick(0);
	await h.start();
	await h.turn();
	const prior = { type: "custom", customType: "prior-extension", data: {} };
	const event = { ...boundary(), entries: [prior] };
	const draft = await h.before(event);
	assert.equal(draft.continue, true);
	assert.deepEqual(draft.entries[0], prior);
	assert.equal(event.context.canContinue, false);
	assert.equal(event.entries.length, 1);
	assert.equal(draft.entries[1].display, false);
	assert.equal(draft.entries[1].details.attemptId, h.phase().executionEvidence.attemptId);
	assert.ok(draft.entries[1].details.runId > 0);
	assert.match(draft.entries[1].content, /Verification #1, Verification #2/);
	assert.equal(await h.before(), undefined);
	assert.match(h.read("notify").at(-1).message, /no progress/);
	assert.match(h.status(), /paused/);
	await h.start();
	for (let attempt = 1; attempt <= 10; attempt++) {
		await h.edit();
		await h.turn();
		const continuation = await h.before();
		assert.equal(continuation.continue, true);
		assert.match(continuation.entries[0].content, new RegExp(`CONTINUATION ${attempt}/10\\]`));
	}
	await h.edit();
	assert.equal(await h.before(), undefined);
	assert.match(h.status(), /paused/);
	assert.match(h.read("notify").at(-1).message, /limit 10\/10 reached/);
});

const modes = [[false, "print"], [false, "json"], [false, undefined], [true, "tui"], [true, "rpc"]] as const;
for (const [hasUI, mode] of modes) {
	scenario(`H4 delivery channels ${hasUI}/${mode}`, async h => {
		const emits = !hasUI && mode !== "print";
		await h.approve();
		h.ctx.hasUI = hasUI;
		h.ctx.mode = mode;
		await tick(0);
		const executing = structuredClone(h.active());
		for (const signal of ["BLOCKED", "REPLAN"] as const) {
			for (const aborted of [false, true]) {
				await h.fork("execution", structuredClone(executing), "session_start");
				await h.start();
				await h.turn(`[${signal}: user text]`);
				const sent = h.read("send").length;
				const notices = h.read("notify").length;
				const event = boundary();
				assert.equal(await h.before(event), undefined);
				assert.equal(event.context.canContinue, false);
				assert.equal(h.read("send").length, sent);
				assert.equal(h.read("notify").length, notices + Number(hasUI));
				await h.settled({ aborted });
				const shouldSend = emits && (signal === "REPLAN" || !aborted);
				assert.equal(h.read("send").length, sent + Number(shouldSend));
				if (shouldSend) assert.deepEqual(h.read("send").at(-1), {
					message: { customType: "plan-mode-execution-status", content: h.read("send").at(-1).message.content, display: true }, options: { triggerTurn: false },
				});
				await h.settled({ aborted });
				assert.equal(h.read("send").length, sent + Number(shouldSend));
			}
		}
		for (const reason of ["no progress", "limit 10/10 reached", "failed 4 times consecutively"]) {
			await h.fork("execution", structuredClone(executing), "session_start");
			await h.start();
			await h.turn();
			if (reason === "failed 4 times consecutively") {
				for (let strike = 1; strike <= 4; strike++) {
					await h.tool(bash(`fail-${strike}`, "pnpm test", 1));
					await h.turn();
					assert.equal(h.phase().executionEvidence.lastCheck.consecutiveFailures, strike);
					if (strike === 4) break;
					const continuation = await h.before();
					assert.equal(continuation.continue, true);
					assert.match(continuation.entries[0].content, new RegExp(`attempt ${strike}/4`));
					assert.equal(h.phase().mode.mode, "executing");
				}
			} else {
				const budget = reason === "no progress" ? 1 : 10;
				for (let n = 0; n < budget; n++) {
					await h.edit();
					assert.equal((await h.before()).continue, true);
				}
				if (budget === 10) await h.edit();
			}
			const sent = h.read("send").length;
			const notices = h.read("notify").length;
			assert.equal(await h.before(), undefined);
			assert.equal(h.read("send").length, sent);
			const replan = reason === "failed 4 times consecutively";
			assert.equal(h.phase().mode.mode, replan ? "planning" : "executing");
			await h.settled({ aborted: replan });
			assert.equal(h.read("send").length, sent + Number(emits));
			assert.equal(h.read("notify").length, notices + Number(hasUI));
			if (emits) assert.ok(h.read("send").at(-1).message.content.includes(reason));
			if (hasUI) assert.ok(h.read("notify").at(-1).message.includes(reason));
		}
		const saved = structuredClone(executing.at(-1));
		delete saved.data.executionEvidence;
		const sent = h.read("send").length;
		const notices = h.read("notify").length;
		await h.fork("legacy", [saved], "session_start");
		assert.equal(h.phase().executionEvidence.attemptId, "recovery");
		if (emits || hasUI) assert.deepEqual(h.calls.slice(-2).map(call => call.kind), ["entry", emits ? "send" : "notify"]);
		await h.fork("corrupt", [executing.at(-1)]);
		assert.equal(h.phase().executionEvidence.attemptId, "recovery");
		const treeEntries = h.read("entry").length;
		await h.fork("execution", executing);
		assert.equal(h.read("entry").length, treeEntries);
		assert.equal(h.read("send").length, sent + Number(emits) * 3);
		assert.equal(h.read("notify").length, notices + Number(hasUI) * 3);
		await h.bind(plan);
		h.write(markdown + queue + legacyEvidence);
		const pending = h.read("send").length;
		await h.review("Cancel");
		assert.equal(h.read("send").length, pending + Number(emits));
		if (emits) {
			const { message } = h.read("send").at(-1);
			assert.equal(message.customType, "plan-decisions-pending");
			assert.match(message.content, /Unanswered decisions:[\s\S]*Pick storage\?/);
			assert.doesNotMatch(message.content, /evidence/i);
		}
		if (mode === "print" || hasUI) assert.deepEqual(h.read("send"), []);
	});
}

for (const stale of ["session_tree", "session_shutdown", "dd:plan"]) {
	scenario(`H4 ${stale} discards pending non-UI stop`, async h => {
		await h.approve();
		await tick(0);
		h.ctx.hasUI = false;
		h.ctx.mode = "json";
		await h.turn("[BLOCKED]");
		assert.equal(await h.before(), undefined);
		if (stale === "session_tree") await h.fork("off", []);
		else if (stale === "dd:plan") await h.command("Revise architecture");
		else await h.emit(stale);
		await h.settled();
		assert.deepEqual(h.read("send"), []);
	});
}

scenario("H5 turn hooks ignore aborted/error messages and reset staged state on a new turn", async h => {
	const evidence = { current: undefined as InstanceType<typeof ExecutionEvidenceController> | undefined };
	const project = ExecutionEvidenceController.prototype.projectUxSummary;
	ExecutionEvidenceController.prototype.projectUxSummary = function (...args) { evidence.current = this; return project.apply(this, args); };
	try {
		await h.approve();
		await tick(0);
		const initial = h.read("entry").length;
		for (const reason of ["aborted", "error"]) await h.turn("[DONE:1] [REPLAN: boom]", reason);
		assert.equal(h.read("entry").length, initial);
		assert.equal(h.phase().executionEvidence.hasObservedExecutionTurn, false);
		assert.equal(h.phase().execution.todos[0].completed, false);
		await h.before(boundary("error"));
		await h.settled({ aborted: true });
		assert.equal(evidence.current?.pauseState, "error");
		await h.emit("turn_start");
		await h.settled({ aborted: true });
		assert.equal(evidence.current?.pauseState, "aborted");
		h.ctx.hasUI = false;
		await h.turn("[BLOCKED]");
		await h.before();
		assert.ok(evidence.current?.pendingNonUiStatusNotice);
		await h.emit("turn_start");
		await h.settled();
		assert.equal(h.read("send").length, 0);
		const run = evidence.current?.activeRunId;
		const trigger = { type: "before_agent_start", messageType: "custom" } as never;
		assert.equal((await h.start(trigger)).customType, "plan-execution-context");
		assert.ok(evidence.current!.activeRunId > run!);
		assert.equal(evidence.current?.pauseState, undefined);
		assert.equal(h.status(), "📋 0/2");
		await h.turn("[DONE:1] [DONE:2]");
		await h.before();
		assert.ok(evidence.current?.pendingCompletion);
		await h.emit("turn_start");
		await h.settled();
		assert.equal(h.phase().mode.mode, "executing");
		await h.command("Revise architecture");
		assert.equal((await h.start(trigger)).customType, "plan-mode-context");
	} finally { ExecutionEvidenceController.prototype.projectUxSummary = project; }
});

scenario("H6 context binds executing prompts to attempts and continuations to runs", async h => {
	const msg = (customType: string, details?: unknown) => ({ role: "custom", customType, details });
	const planCtx = msg("plan-mode-context");
	const notice = msg("plan-mode-execution-status");
	const untagged = msg("plan-execution-context");
	const unrelated = [
		msg("plan-decisions-pending"), msg("impact-check-context"), msg("other-extension"),
		{ role: "user", content: [{ type: "text", text: 'What does "[PLAN MODE ACTIVE]" mean?' }] },
		{ role: "user", content: "Continue the latest Plan Mode request after planning-focused compaction. Explain this sentence." },
		{ role: "unattributed", customType: "plan-mode-context", content: "[PLAN MODE ACTIVE]" },
		assistant("Answer"), { role: "toolResult" },
	];
	const filter = async (inputs: unknown[]) => (await h.emit("context", { messages: inputs })).messages;
	const always = [planCtx, notice, untagged, ...unrelated];
	assert.deepEqual(await filter(always), unrelated);
	await h.bind(plan);
	assert.deepEqual(await filter(always), [planCtx, ...unrelated]);
	let reviewing: unknown;
	h.hooks.select = async (_title, choices) => { reviewing = await filter(always); return choices[0]; };
	await h.command(plan);
	assert.deepEqual(reviewing, [planCtx, ...unrelated]);
	await tick(0);
	const attemptOne = { ...(await h.start()), role: "custom" };
	await h.turn();
	const runOne = { ...(await h.before()).entries[0], role: "custom" };
	await h.settled({ aborted: true });
	await h.start();
	await h.turn();
	const runTwo = { ...(await h.before()).entries[0], role: "custom" };
	assert.equal(runOne.details.attemptId, runTwo.details.attemptId);
	assert.notEqual(runOne.details.runId, runTwo.details.runId);
	const wronglyTyped = { ...runTwo, details: { ...runTwo.details, runId: String(runTwo.details.runId) } };
	assert.deepEqual(await filter([...always, attemptOne, runOne, runTwo, wronglyTyped]), [...unrelated, attemptOne, runTwo]);
	await h.approve(other);
	const attemptTwo = { ...(await h.start()), role: "custom" };
	assert.notEqual(attemptTwo.details.attemptId, attemptOne.details.attemptId);
	assert.deepEqual(await filter([...always, attemptOne, attemptTwo, runOne, runTwo]), [...unrelated, attemptTwo]);
	await h.shortcut();
	assert.deepEqual(await filter([...always, attemptTwo]), unrelated);
});

for (const action of ["signal", "failure", "request", "active path", "toggle-off", "toggle-on", "shutdown", "restore"]) {
	scenario(`H6/H7 ${action} restricts tools before awaiting revoke`, async h => {
		const original = ChildManager.prototype.revokeAll;
		if (action !== "toggle-on") {
			await h.approve();
			assert.ok(!h.activeTools().includes("questionnaire"));
			if (!["shutdown", "toggle-off", "restore"].includes(action)) {
				await h.edit();
				await h.turn(action === "signal" ? "[DONE:1] [REPLAN]" : "[DONE:1]");
				if (action === "failure") for (let strike = 1; strike <= 4; strike++) await h.tool(bash(`strike-${strike}`, "pnpm test", 1));
			}
		}
		const entries = h.read("entry").length;
		let reject!: (error: Error) => void;
		let revoked = 0;
		ChildManager.prototype.revokeAll = () => { revoked++; return new Promise<void>((_, fail) => { reject = fail; }); };
		try {
			const transition = action === "shutdown" ? h.emit("session_shutdown")
				: action === "restore" ? h.emit("session_tree")
				: action === "toggle-off" || action === "toggle-on" ? h.command()
				: action === "active path" ? h.command(plan)
				: action === "request" ? h.command("Revise architecture") : h.before();
			assert.equal(revoked, 1);
			assert.ok(h.activeTools().includes("questionnaire"));
			let resolved = false;
			void transition.then(() => { resolved = true; });
			await tick(0);
			assert.equal(resolved, false);
			assert.equal(h.read("follow-up").length, 0);
			reject(Error(`child failed /abs/${canary}`));
			await transition;
			assert.ok(h.activeTools().includes("questionnaire"));
			assert.doesNotMatch(JSON.stringify(h.read("notify")), new RegExp(canary));
			assert.ok(h.read("notify").some(n => n.message.includes("Could not revoke")));
			if (action === "shutdown" || action === "restore") assert.equal(h.read("entry").length, entries);
			if (["signal", "failure", "request", "active path"].includes(action)) {
				assert.equal(h.phase().mode.mode, "planning");
				assert.equal(h.phase().execution.todos[0].completed, true);
				assert.equal(h.phase().executionEvidence.sourceEditRevision, 1);
				assert.match((await h.start()).content, /RE-PLAN \/ RECOVERY CONTEXT/);
			}
		} finally { ChildManager.prototype.revokeAll = original; }
	});
}

scenario("H7 branch A/B/C isolation, reset freshness, preserve failures, and ignore journal tools", async h => {
	h.write(markdown + checks + ordinaryEvidence);
	await h.approve();
	assert.doesNotMatch(JSON.stringify(h.read("entry")), /inspect callers/);
	await h.edit();
	await h.tool(bash("pass"));
	const a = structuredClone(h.active());
	await h.tool(bash("failure", "pnpm test", 1));
	const c = structuredClone(h.active());
	const entries = h.read("entry").length;
	await h.fork("B", []);
	assert.equal(h.status(), undefined);
	assert.equal(h.read("entry").length, entries);
	await h.fork("A", a);
	assert.match(h.status(), /V0\/2 · verify/);
	assert.match(h.read("notify").at(-1).message, /prior passes/);
	await h.turn();
	assert.deepEqual(h.phase().executionEvidence.passedRequiredRevisions, {});
	assert.equal(h.phase().executionEvidence.lastCheck, undefined);
	assert.equal(h.phase().executionEvidence.substantivePassedRevision, undefined);
	await h.fork("C", c);
	await h.turn();
	assert.equal(h.phase().executionEvidence.lastCheck.outcome, "failed");
	const spoof = structuredClone(c.at(-1));
	spoof.data.mode = { mode: "planning", activeTools: ["unapproved_tool"] };
	await h.fork("spoof", [spoof]);
	assert.ok(h.activeTools().includes("questionnaire"));
	assert.ok(!h.activeTools().includes("unapproved_tool"));
	h.flags.set("dd-plan", true);
	const before = h.read("entry").length;
	await h.fork("override", structuredClone(c), "session_start");
	assert.match(h.status(), /⏸ plan/);
	assert.equal(h.read("entry").length, before);
	assert.match((await h.start()).content, /PLAN MODE ACTIVE/);
});

scenario("H7 missing evidence clears untrusted progress and requires fresh review", async h => {
	await h.approve();
	const saved = structuredClone(h.active().at(-1));
	delete saved.data.executionEvidence;
	saved.data.execution.todos[1].completed = true;
	const entries = [journal("plan-mode-execute", {}), { type: "message", message: assistant("[DONE:1]") }, saved];
	const sent = h.read("send").length;
	await h.fork("legacy", entries, "session_start");
	assert.deepEqual(h.calls.slice(-2).map(call => call.kind), ["entry", "notify"]);
	assert.equal(h.phase().executionEvidence.attemptId, "recovery");
	assert.equal(h.phase().executionEvidence.editRevision, 0);
	assert.equal(h.phase().executionEvidence.unverifiedDebt, true);
	assert.equal(h.phase().mode.mode, "planning");
	assert.equal(h.phase().artifact.currentPlanPath, plan);
	assert.deepEqual(h.phase().execution.todos, []);
	assert.equal(h.read("send").length, sent);
	assert.match(h.read("notify").at(-1).message, /could not be restored/);
	const count = entries.length;
	await h.emit("session_start");
	assert.equal(entries.length, count);
	await h.approve();
	assert.equal(h.phase().executionEvidence.unverifiedDebt, true);
	await h.approve(other);
	assert.equal(h.phase().executionEvidence.unverifiedDebt, undefined);
	await h.emit("session_shutdown");
});

scenario("H7 malformed executing branch matrix and archive fallback", async (h, root) => {
	await h.approve();
	const validEmpty = structuredClone(h.active());
	await h.fork("valid-empty", validEmpty);
	assert.match(h.status(), /^accent:/);
	const emptyHashBad = structuredClone(validEmpty);
	emptyHashBad.at(-1).data.executionEvidence.contractHash = "a".repeat(64);
	await h.fork("nonempty-hash", emptyHashBad);
	assert.equal(h.phase().executionEvidence.attemptId, "recovery");
	h.write(markdown + checks);
	await h.approve();
	const valid = structuredClone(h.active());
	const markerIndex = valid.map(e => e.customType).lastIndexOf("plan-mode-execute");
	const patches: Record<string, (entries: any[], data: any) => void> = {
		traversal: (_, saved) => { saved.artifact.currentPlanPath = "docs/plan/../../outside/README.md"; },
		"invalid pending": (_, saved) => { saved.artifact.pendingReviewPath = "docs/plan/../../outside/README.md"; },
		"recovery forgery": (_, saved) => { saved.executionEvidence.attemptId = "recovery"; },
		"missing marker": entries => { entries.splice(markerIndex, 1); },
		"attempt mismatch": entries => { entries[markerIndex].data.attemptId = "different-attempt"; },
		"marker path mismatch": entries => { entries[markerIndex].data.planPath = other; },
		"artifact path mismatch": (_, saved) => { saved.artifact.currentPlanPath = other; },
		"duplicate todo": (_, saved) => { saved.execution.todos.push(saved.execution.todos[0]); },
		"negative todo": (_, saved) => { saved.execution.todos[0].step = -1; },
		"non-text todo": (_, saved) => { saved.execution.todos[0].text = null; },
	};
	for (const [name, patch] of Object.entries(patches)) {
		const entries = structuredClone(valid);
		patch(entries, entries.at(-1).data);
		await h.fork(name, entries);
		assert.equal(h.phase().mode.mode, "planning", name);
		assert.equal(h.phase().executionEvidence.attemptId, "recovery", name);
		assert.deepEqual(h.phase().execution.todos, [], name);
		assert.match(h.read("notify").at(-1).message, /could not be restored/, name);
	}
	const touched = structuredClone(valid);
	const touching = touched.at(-1).data.artifact;
	const outside = join(root, "outside.md");
	writeFileSync(outside, markdown + checks);
	const notes = "docs/plan/task/NOTES.md";
	const escaped = "docs/plan/task/ESCAPE.md";
	h.write("notes", notes);
	symlinkSync(outside, join(h.cwd, escaped));
	touching.touchedPlanPaths = [null, plan, notes, escaped, "docs/plan/../../outside/README.md"];
	await h.fork("touched", touched);
	assert.match(h.status(), /^accent:/);
	await h.turn();
	assert.deepEqual(h.phase().artifact.touchedPlanPaths, [plan, notes]);
	for (const mode of ["off", "planning", "reviewing"]) {
		const entries = structuredClone(valid);
		entries.at(-1).data.mode.mode = mode;
		entries.at(-1).data.executionEvidence.requiredCheckCount = 101;
		entries.at(-1).data.artifact.pendingReviewPath = plan;
		const count = h.read("entry").length;
		await h.fork(mode, entries);
		assert.equal(h.read("entry").length, count);
		assert.equal(h.status(), mode === "off" ? undefined : "warning:⏸ plan");
		if (mode === "reviewing") {
			const selected = h.read("select").length;
			await h.emit("agent_end", { messages: [] });
			assert.equal(h.read("select").length, selected);
			await h.start();
			assert.equal(h.phase().artifact.pendingReviewPath, undefined);
			assert.equal(h.phase().executionEvidence, undefined);
		}
	}
	unlinkSync(join(h.cwd, plan));
	const archive = "docs/archive/plan/task/README.md";
	for (const kind of ["missing", "symlink", "wrong-hash", "valid"]) {
		if (kind === "symlink") {
			mkdirSync(dirname(join(h.cwd, archive)), { recursive: true });
			symlinkSync(outside, join(h.cwd, archive));
		} else if (kind === "wrong-hash") {
			unlinkSync(join(h.cwd, archive));
			h.write(markdown + checks.replace("pnpm test", "pnpm lint"), archive);
		} else if (kind === "valid") h.write(markdown + checks, archive);
		await h.fork(`archive-${kind}`, structuredClone(valid));
		if (kind === "valid") assert.match(h.status(), /^accent:/);
		else assert.equal(h.phase().executionEvidence.attemptId, "recovery");
	}
});

scenario("H7/H9 impact state does not block completion or count as verification", async h => {
	await h.approve();
	await tick(0);
	await h.edit();
	const impact = new ImpactState(h.cwd, h.ctx.sessionManager.getSessionId());
	assert.equal(impact.status().count, 1);
	await h.tool({ toolName: "mcp__dotdotgod_context__project_impact", toolCallId: "impact-1", isError: false, input: { paths: ["src/unit.ts"] } });
	assert.match(h.status(), /verify/);
	await h.tool(bash("verify"));
	await h.turn("[DONE:1] [DONE:2]");
	await h.before();
	await h.settled();
	assert.equal(h.phase().mode.mode, "off");
	assert.equal(impact.status().count, 1);
	for (const kind of ["status", "widget"]) {
		const updates = h.read(kind).filter(v => v.key === "impact-check");
		assert.ok(updates.length);
		assert.ok(updates.every(v => v.value === undefined));
	}
});

const metricFields: Record<string, string[]> = {
	"plan-mode:execution-continue": ["attempt", "maxAttempts", "reasons", "editRevision", "requiredCheckCount", "passedRequiredCheckCount"],
	"plan-mode:execution-pause": ["reason", "editRevision", "continuationCount", "requiredCheckCount", "passedRequiredCheckCount"],
	"plan-mode:execution-replan": ["trigger", "editRevision", "requiredCheckCount", "passedRequiredCheckCount"],
	"plan-mode:execution-complete": ["editRevision", "editedFileCount", "editedFileCountCapped", "requiredCheckCount", "todoCount", "continuationCount"],
};

for (const hasUI of [true, false]) {
	scenario(`H8 canary across extension-authored surfaces in ${hasUI ? "UI (getFlag)" : "JSON (argv fallback)"}`, async (h, root) => {
		assert.equal(h.registeredFlags.has("dd-context-debug"), false);
		assert.equal(h.registeredFlags.has("dd-context-debug-output"), false);
		const argv = process.argv;
		const metricsPath = join(root, "metrics.jsonl");
		const ignoredPath = join(root, "ignored.jsonl");
		const projections: unknown[] = [];
		const continuations: unknown[] = [];
		const project = ExecutionEvidenceController.prototype.projectUxSummary;
		const originalRevoke = ChildManager.prototype.revokeAll;
		ExecutionEvidenceController.prototype.projectUxSummary = function (...args) { const summary = project.apply(this, args); projections.push(summary); return summary; };
		const rawError = new Error(`raw error /abs/${canary}`);
		try {
			if (hasUI) {
				h.flags.set("dd-context-debug", true);
				process.argv = [...argv.slice(0, 2), "--dd-context-debug=false", `--dd-context-debug-output=${ignoredPath}`];
			} else {
				h.flags.delete("dd-context-debug-output");
				process.argv = [...argv.slice(0, 2),
					"--dd-context-debug=false", "--dd-context-debug", "true",
					`--dd-context-debug-output=${ignoredPath}`, "--dd-context-debug-output", metricsPath,
					"--", "--dd-context-debug=false", `--dd-context-debug-output=${ignoredPath}`,
				];
			}
			h.write(markdown + checks);
			await h.approve();
			await tick(0);
			h.ctx.hasUI = hasUI;
			h.ctx.mode = hasUI ? "tui" : "json";
			await h.start();
			await h.edit();
			await h.tool({ ...bash("hostile-bash", `pnpm test ${canary}`, 1), content: [{ type: "text", text: `stdout:${canary} stderr:${canary}` }] });
			await h.tool(batch("hostile-mcp", [{ command: "pnpm test", env: { API_TOKEN: canary } }], [{ ...failed, stdout: canary, stderr: canary }]));
			await h.turn();
			continuations.push((await h.before()).entries.at(-1));
			await h.turn(`[BLOCKED: ${canary}]`);
			await h.before();
			await h.settled();
			await h.start();
			ChildManager.prototype.revokeAll = async () => { throw rawError; };
			await h.turn(`[REPLAN: ${canary}]`);
			await h.before();
			await h.settled({ aborted: true });
			await h.start();
			await h.shortcut(); // setPlanModeEnabled also sees a rejecting revoke.
			ChildManager.prototype.revokeAll = originalRevoke;

			// The 3 interactive errors run under an actual TUI fixture; JSON stays non-interactive.
			if (hasUI) {
				await h.bind(plan);
				h.hooks.custom = async () => { throw rawError; };
				const notices = h.read("notify").length;
				await h.review("Cancel");
				assert.match(h.read("notify")[notices].message, /Plan review UI unavailable/);
				h.write(markdown + queue);
				await h.bind(plan);
				await h.review("Cancel");
				assert.ok(h.read("notify").some(n => n.message.includes("Decision wizard unavailable")));
				h.write(markdown);
				await h.bind(plan);
				h.hooks.select = async () => { throw rawError; };
				await h.command(plan);
				assert.match(h.read("notify").at(-1).message, /Plan review failed safely/);
				await h.bind(plan);
				h.write(markdown + `## Verification\n- \`pnpm test | ${canary}\`\n`);
				await h.review("Execute");
				assert.match(h.read("notify").at(-1).message, /malformed Verification/);
			}
			await h.bind(plan);
			const path = `docs/plan/../../${canary}/README.md`;
			assert.deepEqual(loadReviewSnapshot(h.cwd, path), { ok: false, reason: "invalid_path" });
			assert.match(describePendingPlanDecisions(h.cwd, path), /Cannot read the saved plan/);
			assert.doesNotMatch(describePendingPlanDecisions(h.cwd, path), new RegExp(canary));
			const saved = structuredClone(h.phase());
			saved.artifact.pendingReviewPath = path;
			await h.fork("invalid", [journal("plan-mode", saved)]);
			const sent = h.read("send").length;
			await h.emit("agent_end", { messages: [] });
			assert.equal(h.read("send").length, sent);

			h.ctx.mode = "rpc";
			h.ctx.hasUI = true;
			await h.approve(other);
			await tick(0);
			h.ctx.mode = hasUI ? "tui" : "json";
			h.ctx.hasUI = hasUI;
			await h.start();
			await h.turn("[DONE:1]");
			await h.before();
			await h.settled();
			assert.equal(h.phase().mode.mode, "off");

			const metrics = h.metrics().filter(row => Object.hasOwn(metricFields, row.event));
			for (const [event, keys] of Object.entries(metricFields)) {
				const rows = metrics.filter(row => row.event === event);
				assert.ok(rows.length, event);
				for (const row of rows) {
					assert.deepEqual(Object.keys(row).sort(), [...keys, "event", "timestamp", "cwd", "usage", "git"].sort());
					assert.equal(row.cwd, h.cwd);
					assert.equal(row.usage, null);
				}
			}
			const entries = h.read("entry").filter(e => ["plan-mode", "plan-mode-execute"].includes(e.customType));
			assert.ok(entries.some(e => e.customType === "plan-mode-execute"));
			assert.ok(entries.some(e => e.customType === "plan-mode"));
			assert.ok(h.read("prompt").some(e => e.customType === "plan-mode-context"));
			assert.ok(h.read("prompt").some(e => e.customType === "plan-execution-context"));
			const surfaces = [entries, projections, continuations, h.read("prompt"), metrics];
			if (hasUI) surfaces.push(h.read("notify"), h.read("status"));
			else surfaces.push(h.read("send").filter(e => e.message.customType === "plan-mode-execution-status"));
			for (const surface of surfaces) {
				assert.ok(surface.length >= 1);
				assert.doesNotMatch(JSON.stringify(surface), new RegExp(canary));
			}
		} finally {
			process.argv = argv;
			ExecutionEvidenceController.prototype.projectUxSummary = project;
			ChildManager.prototype.revokeAll = originalRevoke;
		}
	});
}

scenario("H9 tool receipts are consume-once, generation-bound, and only child receipts count", async h => {
	h.flags.set("dd-context-debug", true);
	h.write(markdown + checks);
	await h.approve();
	await tick(0);
	const count = h.read("entry").length;
	await h.edit("src/failed.ts", true);
	assert.equal(h.read("entry").length, count);
	assert.equal(new ImpactState(h.cwd, h.ctx.sessionManager.getSessionId()).status().count, 0);
	await h.turn();
	const beforeEdit = h.read("entry").length;
	await h.edit();
	assert.equal(h.read("entry").length, beforeEdit + 1);
	assert.equal(h.phase().executionEvidence.editRevision, 1);
	assert.equal((await h.before()).entries[0].customType, "plan-execution-continue");

	const failing = bash("fail", "pnpm test", 1);
	await h.emit("tool_result", failing); // Never started.
	assert.equal(h.phase().executionEvidence.lastCheck, undefined);
	await h.emit("tool_execution_start", failing);
	await h.emit("tool_result", failing);
	assert.equal(h.phase().executionEvidence.lastCheck.consecutiveFailures, 1);
	const afterFailure = h.read("entry").length;
	await h.emit("tool_result", failing); // Duplicate before end.
	await h.emit("tool_execution_end", failing);
	assert.equal(h.read("entry").length, afterFailure);
	const canceled = bash("end-before-result");
	await h.emit("tool_execution_start", canceled);
	await h.emit("tool_execution_end", canceled);
	await h.emit("tool_result", canceled);
	assert.equal(h.read("entry").length, afterFailure);

	const commands = [{ command: "pnpm test" }, { command: "git status --short" }];
	await h.tool(batch("mixed", commands, [failed, passed]));
	assert.deepEqual(h.phase().executionEvidence.passedRequiredRevisions, { V2: 1 });
	assert.equal(h.phase().executionEvidence.lastCheck.outcome, "failed");
	assert.equal(h.phase().executionEvidence.lastCheck.consecutiveFailures, 1);
	await h.tool(batch("transport", [commands[0]], [failed], true));
	assert.equal(h.phase().executionEvidence.lastCheck.outcome, "unconfirmed");
	assert.equal(h.phase().executionEvidence.lastCheck.consecutiveFailures, 0);
	await h.edit();
	const beforeIgnored = h.read("entry").length;
	await h.tool({ ...batch("cm-1", commands, [passed, passed]), toolName: "codemode" });
	await h.emit("user_bash", { command: "pnpm test", cwd: h.cwd });
	await h.tool({ ...bash("user"), toolName: "user_bash" });
	assert.equal(h.read("entry").length, beforeIgnored);
	await h.tool(batch("cm-1/0", commands, [passed, passed]));
	assert.deepEqual(h.phase().executionEvidence.passedRequiredRevisions, { V1: 2, V2: 2 });
	assert.equal(h.phase().executionEvidence.substantivePassedRevision, 2);
	await h.turn("[DONE:1] [DONE:2]");
	await h.before();
	await h.settled();
	assert.equal(h.phase().mode.mode, "off");
	assert.equal(h.status(), undefined);
	assert.ok(h.metrics().some(row => row.event === "plan-mode:execution-complete"));

	await h.approve();
	const stale = bash("stale");
	await h.emit("tool_execution_start", stale);
	await h.approve(other);
	const beforeStale = h.read("entry").length;
	await h.emit("tool_result", stale);
	assert.equal(h.read("entry").length, beforeStale);
	await h.emit("session_shutdown");
});

scenario("H9 tool end removes native admission and managed hc routing", async h => {
	const previousPath = process.env.PATH;
	const bin = join(h.cwd, "bin");
	mkdirSync(bin);
	writeFileSync(join(bin, "hc"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
	process.env.PATH = `${bin}:${previousPath ?? ""}`;
	try {
		await h.command();
		for (const [id, command] of [["admission", "pwd"], ["managed", `'${join(bin, "hc")}' send foreign 'preview only'`]]) {
			const event = { toolName: "bash", toolCallId: id, input: { command } };
			assert.equal(await h.emit("tool_call", event), undefined);
			await h.emit("tool_execution_end", event);
			await assert.rejects(h.tools.get("bash")!.execute(id, event.input, new AbortController().signal, undefined, h.ctx), /missing command admission/);
		}
	} finally {
		if (previousPath === undefined) delete process.env.PATH;
		else process.env.PATH = previousPath;
	}
});

const chatIntent = { ...reviewIntent, target: "chat_proposal" } as const;

scenario("present_plan is planning-only and a finished saved signal offers and dispatches once", async h => {
	const request = { toolName: "present_plan", toolCallId: "off", input: { source: "chat" } };
	assert.equal((await h.emit("tool_call", request)).block, true);
	await assert.rejects(h.tools.get("present_plan")!.execute("off", request.input, undefined, undefined, h.ctx), /active planning turn/);
	await h.command();
	assert.ok(h.activeTools().includes("present_plan"));
	await h.beginPresentation();
	await assert.rejects(h.signalPresentation("saved", "docs/plan/task"), /exact path/);
	await assert.rejects(h.signalPresentation("chat", plan), /only accepted/);
	await h.signalPresentation("saved", plan);
	assert.equal(h.read("select").length, 0);
	await h.finalPresentation();
	assert.equal(h.read("select").length, 0);
	await h.before();
	h.active().push(journal("callback-after-boundary", {}));
	await h.settled();
	await h.settled();
	assert.equal(h.read("select").length, 1);
	assert.equal(h.read("entry").filter(e => e.customType === "plan-mode-execute").length, 1);
	assert.ok(!h.activeTools().includes("present_plan"));
	assert.equal((await h.emit("tool_call", request)).block, true);
	await tick(0);
	assert.equal(h.read("follow-up").length, 1);
});

scenario("saved previous uses the same canonical file and exact bytes, or refuses", async h => {
	await h.command();
	h.choose("Keep chatting");
	await h.present("saved", plan);
	h.active().push(chatEntry("An unrelated explanation.", "advisory"));
	await h.present("previous");
	assert.equal(h.read("select").length, 2);
	assert.match(h.read("select").at(-1).title, /task\/README/);
	h.write(markdown + "Changed.");
	await h.beginPresentation();
	await assert.rejects(h.signalPresentation("previous"), /no longer current/);
	h.hooks.classify = async () => ({ ...reviewIntent, target: "current" });
	assert.deepEqual(await h.emit("input", input("Show the prior offer")), { action: "handled" });
	assert.equal(h.read("select").length, 2);
	assert.match(h.read("notify").at(-1).message, /changed during review/);
	h.write(markdown);
	h.write(markdown, other);
	unlinkSync(join(h.cwd, plan));
	symlinkSync(join(h.cwd, other), join(h.cwd, plan));
	await h.beginPresentation();
	await assert.rejects(h.signalPresentation("previous"), /no longer current/);
	assert.equal(h.read("follow-up").length, 0);
});

scenario("saved signal rejects identical bytes from a different canonical file before the first offer", async h => {
	await h.command();
	await h.beginPresentation();
	await h.signalPresentation("saved", plan);
	h.write(markdown, other);
	unlinkSync(join(h.cwd, plan));
	symlinkSync(join(h.cwd, other), join(h.cwd, plan));
	await h.finalPresentation();
	await h.before();
	await h.settled();
	assert.equal(h.read("select").length, 0);
	assert.match(h.read("notify").at(-1).message, /changed during review/);
	assert.equal(h.read("follow-up").length, 0);
});

scenario("chat dismissal on the first pager page retains the displayed proposal without offering early Execute", async h => {
	h.fileFree();
	await h.command();
	h.hooks.select = async (_title, choices) => {
		assert.ok(choices.includes("Read more"));
		assert.ok(!choices.includes("Execute"));
		return undefined;
	};
	await h.present("chat", undefined, chatEntry("Original proposal\n" + "Full content\n".repeat(55) + "Scope ends here.", "long"));
	assert.equal(h.read("select").length, 1);
	assert.equal(h.read("follow-up").length, 0);
	h.active().push(chatEntry("Unrelated answer", "advisory"));
	h.chooseChat("Keep chatting");
	await h.present("previous");
	assert.match(h.read("select").at(-1).title, /Scope ends here/);
	assert.deepEqual(h.read("select").at(-1).choices, ["Execute", "Keep chatting", "Read again"]);
	assert.equal(h.read("follow-up").length, 0);
});

for (const failure of ["error", "length", "abort", "tool error", "retry", "queued", "queued user", "continuation", "new input", "branch", "final bytes", "context edit", "compaction"] as const) {
	scenario(`presentation never opens when superseded or unfinished (${failure})`, async h => {
		h.fileFree();
		await h.command();
		await h.beginPresentation();
		await h.signalPresentation("chat", undefined, failure === "tool error");
		if (failure === "retry") {
			await h.finalPresentation(chatEntry("Failed", "retry-error", "error"));
			await h.emit("agent_start");
		}
		if (failure === "queued user") await h.emit("message_start", { message: { role: "user" } });
		const final = chatEntry("A proposed scope.", "final", failure === "error" || failure === "length" ? failure : "stop");
		await h.finalPresentation(final);
		const settle = boundary(failure === "error" ? "error" : "completed");
		if (failure === "queued") settle.context.pendingMessages.push({ kind: "user" } as never);
		if (failure === "continuation") settle.continue = true;
		await h.before(settle);
		if (failure === "new input") await h.emit("input", input("Different request"));
		if (failure === "branch") await h.fork("child", [...h.active()]);
		if (failure === "final bytes") final.message.content[0]!.text += " Drift.";
		if (failure === "context edit") h.active().push({ type: "context_edit", id: "edited", targetId: final.id, replacement: null });
		if (failure === "compaction") h.active().push({ type: "compaction", id: "compacted", firstKeptEntryId: "compacted" });
		await h.settled({ aborted: failure === "abort" });
		await h.settled();
		assert.equal(h.read("select").length, 0);
		assert.equal(h.read("follow-up").length, 0);
	});
}

scenario("classifier does not substitute another source for a dropped retained chat offer", async h => {
	await h.command();
	h.chooseChat("Keep chatting");
	await h.present("chat", undefined, chatEntry("Retain this exact chat proposal."));
	h.active().push({ type: "compaction", id: "compacted", firstKeptEntryId: "compacted" }, chatEntry("Just an unrelated reply", "advice"));
	h.hooks.classify = async (_ctx, payload) => {
		assert.equal(payload.hasChatProposal, false);
		assert.equal(payload.lastAssistantTurn, "Just an unrelated reply");
		return chatIntent;
	};
	assert.deepEqual(await h.emit("input", input("Run the previous chat plan")), { action: "handled" });
	assert.equal(h.read("select").length, 1);
	assert.match(h.read("notify").at(-1).message, /changed during review/);
	await h.beginPresentation();
	await assert.rejects(h.signalPresentation("previous"), /no longer current/);
	assert.equal(h.read("follow-up").length, 0);
});

scenario("dd:plan path and prose stay distinct; only exact README requests open a choice", async h => {
	const notes = "docs/plan/task/NOTES.md";
	h.write("Supporting notes", notes);
	h.choose("Keep chatting");
	for (const path of ["docs/plan/task", notes]) {
		await h.command(path);
		assert.match(h.read("notify").at(-1).message, /Loaded existing plan/);
	}
	for (const path of ["docs/plan/missing/README.md", "docs/plan/task/DOES_NOT_EXIST.md", "../docs/plan/task/README.md"]) {
		await h.command(path);
		assert.match(h.read("notify").at(-1).message, /No other plan was selected/);
	}
	assert.equal(h.read("select").length, 0);
	assert.equal(h.read("follow-up").length, 0);
	await h.command(plan);
	assert.equal(h.read("select").length, 1);
	assert.equal(h.read("follow-up").length, 0);
	for (const request of ["src/foo.ts", plan + " needs new checks"]) {
		await h.command(request);
		assert.equal(h.read("follow-up").at(-1).content, request);
	}
	assert.equal(h.read("select").length, 1);
});

for (const kind of ["ordinary", "explicit", "inline", "print"] as const) {
	scenario(`non-UI ${kind} saved update sends at most one non-triggering decision status after settlement`, async h => {
		const inline = kind === "inline" ? "Draft a plan first" : "";
		h.ctx.hasUI = false;
		h.ctx.mode = kind === "print" ? "print" : "json";
		await h.command(inline);
		h.write(markdown + queue);
		if (inline) await h.emit("input", input(inline, "extension"));
		await h.beginPresentation(inline || "Update the saved plan");
		await h.tool({ toolName: "write", toolCallId: "save-scope", input: { path: plan }, isError: false });
		if (kind === "explicit") await h.signalPresentation("saved", plan);
		await h.finalPresentation();
		assert.equal(h.read("send").length, 0);
		await h.before();
		await h.settled();
		await h.settled();
		assert.equal(h.read("select").length, 0);
		assert.equal(h.read("send").length, kind === "ordinary" || kind === "explicit" ? 1 : 0);
		for (const { message, options } of h.read("send")) {
			assert.equal(message.customType, "plan-decisions-pending");
			assert.match(message.content, /Unanswered decisions:[\s\S]*Pick storage/);
			assert.deepEqual(options, { triggerTurn: false });
		}
		assert.equal(h.read("follow-up").length, Number(kind === "inline"));
		assert.equal(h.phase().mode.mode, "planning");
	});
}

scenario("chat: finished zero-file plain prose opens full RPC review and settles only after tracked verification", async h => {
	h.fileFree();
	await h.command();
	const text = Array.from({ length: 34 }, (_, i) => `Proposed change paragraph ${i}`).join("\n");
	h.active().push(chatEntry("Interrupted reply", "failed", "error"), chatEntry(` \r\n${text.replaceAll("\n", "\r\n")} \r\n`));
	h.hooks.select = async (title, choices) => {
		if (choices.includes("Execute")) {
			assert.deepEqual(choices, ["Execute", "Keep chatting", "Read again"]);
			const viewed = h.read("select").map(v => v.title).join("\n");
			for (const line of text.split("\n").reverse()) assert.ok(viewed.includes(line));
			assert.match(title, /paragraph 33/);
			return choices.find(label => label.includes("Execute"));
		}
		return choices.includes("Read more") ? "Read more" : "Continue";
	};
	await h.offerChat();
	assert.equal(h.phase().mode.mode, "executing");
	assert.deepEqual(h.phase().execution.todos, []);
	assert.equal(h.phase().executionEvidence.requiredCheckCount, 0);
	assert.equal(h.phase().artifact.currentPlanPath, undefined);
	assert.equal(h.phase().executionEvidence.planPath, undefined);
	const { attemptId, chatProposal } = h.phase().executionEvidence;
	assert.deepEqual(h.read("entry").find(e => e.customType === "plan-mode-execute").data, {
		content: "Execute the approved chat proposal.", sourceKind: "chat_proposal", sourceEntryId: "reply",
		sourceDigest: chatProposal.digest, todoCount: 0, attemptId,
	});
	await tick(0);
	assert.deepEqual(h.read("follow-up"), [{ content: "Execute the approved chat proposal.", options: { deliverAs: "followUp" } }]);
	await h.start();
	const projected = await h.emit("context", { messages: [] });
	const scope = projected.messages[0].content;
	assert.match(scope, /EXECUTING APPROVED CHAT PROPOSAL/);
	assert.ok(scope.includes(text));
	assert.doesNotMatch(scope, /Active plan: unknown|move the task directory/);
	await h.edit();
	await h.turn();
	assert.equal((await h.before()).continue, true);
	await h.settled();
	assert.equal(h.phase().mode.mode, "executing");
	await h.tool({ toolName: "bash", toolCallId: "test", isError: false, input: { command: "pnpm test" }, content: [{ type: "text", text: "passed" }], details: { exitCode: 0 } });
	await h.before();
	await h.settled();
	assert.equal(h.phase().mode.mode, "off");
});

scenario("chat: a new presentation directly reviews the chat even with a bound saved plan", async h => {
	unlinkSync(join(h.cwd, other));
	await h.command();
	h.chooseChat("Keep chatting");
	await h.present("chat", undefined, chatEntry("Implement the narrower chat proposal."));
	assert.match(h.read("select")[0].title, /Full chat proposal preview/);

	h.write(markdown + queue);
	await h.bind(plan);
	const count = h.read("select").length;
	h.chooseChat("Keep chatting");
	await h.present("chat", undefined, chatEntry("Propose a different narrow chat change.", "different"));
	assert.equal(h.read("select").length, count + 1);
	assert.match(h.read("select").at(-1).title, /Propose a different narrow chat change/);
	assert.equal(h.read("follow-up").length, 0);
});

for (const behavior of ["manual", "error", "advisory", "success"] as const) {
	scenario(`chat: ${behavior} recovery reviews only the retained offer after an advisory reply`, async h => {
		h.fileFree();
		await h.command();
		h.chooseChat("Keep chatting");
		await h.present("chat", undefined, chatEntry("Change only the original design.", "original"));
		h.active().push(chatEntry("Do you want the unrelated explanation?", "advice"));
		if (behavior === "manual") {
			writeFileSync(join(h.cwd, "dotdotgod.config.json"), JSON.stringify({ decision: { mode: "manual" } }));
		}
		h.hooks.classify = async (ctx, payload) => {
			assert.equal(payload.hasChatProposal, true);
			assert.equal(payload.lastAssistantTurn, "Do you want the unrelated explanation?");
			if (behavior === "manual") return classifyPlanExecutionIntent(ctx, payload);
			if (behavior === "error") return { ...chatIntent, intent: "advisory", errorCode: "request_failed" };
			if (behavior === "success" && payload.userMessage !== "yes") return chatIntent;
			return { ...chatIntent, intent: "advisory" };
		};
		assert.deepEqual(await h.emit("input", input("yes")), { action: "continue" });
		assert.equal(h.read("select").length, 1);
		const result = await h.emit("input", input("Show the last plan offer again"));
		assert.deepEqual(result, { action: behavior === "success" ? "handled" : "continue" });
		if (behavior !== "success") await h.present("previous");
		assert.equal(h.read("select").length, 2);
		assert.match(h.read("select").at(-1).title, /original design/);
		assert.doesNotMatch(h.read("select").at(-1).title, /unrelated explanation/);
		assert.equal(h.phase().mode.mode, "planning");
		assert.equal(h.read("follow-up").length, 0);
		assert.equal(h.commands.has("dd:review"), false);
	});
}

scenario("chat: a classifier error with a pending saved review does not open a modal at agent_end", async h => {
	await h.bind(plan);
	h.hooks.classify = async () => ({ ...reviewIntent, intent: "advisory", errorCode: "request_failed" });
	await h.emit("input", input("What would you change?"));
	await h.start({ prompt: "What would you change?" });
	await h.emit("agent_end");
	assert.equal(h.read("select").length, 0);
	h.choose("Keep chatting");
	await h.command(plan);
	assert.match(h.read("select").at(-1).title, /docs\/plan\/task\/README.md/);
});

for (const outcome of ["write", "edit", "failed", "blocked", "supporting document"] as const) {
	scenario(`intent error: draft-only plan work never opens review (${outcome})`, async h => {
		await h.bind(plan);
		h.hooks.classify = async () => ({ ...reviewIntent, intent: "advisory", errorCode: "request_failed" });
		const request = "Update the plan.";
		assert.deepEqual(await h.emit("input", input(request)), { action: "continue" });
		await h.start({ prompt: request });

		const path = outcome === "write" ? "docs/plan/new-task/README.md"
			: outcome === "supporting document" ? "docs/plan/other/DETAILS.md" : other;
		const event = { toolName: outcome === "edit" || outcome === "failed" ? "edit" : "write", toolCallId: "save", input: { path } };
		await h.emit("tool_execution_start", event);
		assert.equal(await h.emit("tool_call", event), undefined);
		// A block by a later handler ends the call without emitting tool_result.
		if (outcome !== "blocked") {
			if (outcome !== "failed") h.write(markdown, path);
			await h.emit("tool_result", { ...event, isError: outcome === "failed" });
		}
		await h.emit("tool_execution_end", event);

		const saved = outcome === "write" || outcome === "edit";
		if (saved) {
			// A later failed attempt must not replace the successfully saved target.
			const failedEdit = { toolName: "edit", toolCallId: "failed-later", input: { path: plan }, isError: true };
			await h.emit("tool_execution_start", failedEdit);
			assert.equal(await h.emit("tool_call", failedEdit), undefined);
			await h.emit("tool_result", failedEdit);
			await h.emit("tool_execution_end", failedEdit);
		}
		await h.finalPresentation();
		await h.before();
		await h.settled();
		assert.equal(h.read("select").length, 0);
		if (saved) assert.equal(h.phase().artifact.currentPlanPath, path);
		assert.equal(h.phase().mode.mode, "planning");
	});
}

for (const [kind, proposal, notice] of [
	["oversized", "한".repeat(8193), /too large.*shorter proposal/],
	["unsafe C0", "Do it.\u001b[31m", /unsafe control/],
	["unsafe C1", "Do it.\u009b31m", /unsafe control/],
	["unresolved", queue, /unresolved decisions/],
	["malformed", "## Verification\n```sh\npnpm test", /malformed Verification/],
] as const) {
	scenario(`chat: ${kind} proposal fails closed before review`, async h => {
		h.fileFree();
		await h.command();
		h.active().push(chatEntry(proposal));
		await h.offerChat();
		assert.match(h.read("notify").at(-1).message, notice);
		assert.equal(h.read("select").length, 0);
		assert.equal(h.phase().mode.mode, "planning");
	});
}

for (const source of ["saved", "chat"] as const) {
	for (const surface of ["rpc", "tui"] as const) {
		const selections = surface === "rpc" ? ["Keep chatting", undefined, "Execute please"] : ["k", "\x1b"];
		for (const selection of selections) {
			scenario(`${source}: ${surface} final review ${selection === "\x1b" ? "Esc" : selection ?? "dismissed"} returns to restricted planning`, async h => {
				if (source === "chat") h.fileFree();
				if (source === "saved") await h.bind(plan);
				else await h.command();
				if (source === "chat") h.active().push(chatEntry("Update the error copy."));
				const planningTools = [...h.activeTools()];
				h.ctx.mode = surface;
				h.hooks.select = async (_title, choices) => {
					assert.deepEqual(choices, ["Execute", "Keep chatting"]);
					return selection;
				};
				h.hooks.custom = async factory => {
					let choice: string | undefined;
					factory({}, h.ctx.ui.theme, {}, (value: string) => { choice = value; }).handleInput(selection);
					return choice;
				};
				if (source === "saved") await h.command(plan);
				else await h.offerChat();
				await h.emit("agent_end");
				await tick(0);
				assert.equal(h.read(surface === "tui" ? "custom" : "select").length, 1);
				assert.equal(h.phase().mode.mode, "planning");
				assert.deepEqual(h.activeTools(), planningTools);
				assert.equal(h.read("entry").some(e => e.customType === "plan-mode-execute"), false);
				assert.equal(h.read("follow-up").length, 0);
				assert.equal(h.read("editor").length, 0);
			});
		}
	}
}

scenario("chat: TUI overlay renders the last line, literal links and both final actions", async h => {
	initTheme("dark", false);
	h.fileFree();
	await h.command();
	h.ctx.mode = "tui";
	h.active().push(chatEntry("First [link](https://example.invalid/full-target)\n" + "Uncut proposal line\n".repeat(60) + "Final proposal line."));
	h.hooks.custom = async factory => {
		let result: string | undefined;
		const component = factory({}, h.ctx.ui.theme, {}, (choice: string) => { result = choice; });
		const top = stripVTControlCharacters(component.render(110).join("\n"));
		assert.match(top, /https:\/\/example\.invalid\/full-target/);
		assert.doesNotMatch(top, /0 steps/);
		assert.match(top, /Execute \(e\).*Keep chatting \(k\)/);
		assert.doesNotMatch(top, /Stay in plan|Refine|Cancel/);
		component.handleInput("\x1b[F");
		assert.match(stripVTControlCharacters(component.render(110).join("\n")), /Final proposal line/);
		component.handleInput("e");
		return result;
	};
	await h.offerChat();
	assert.equal(h.read("custom").length, 1);
	assert.equal(h.read("select").length, 0);
	assert.equal(h.phase().mode.mode, "executing");
	await tick(0);
	assert.deepEqual(h.read("follow-up"), [{ content: "Execute the approved chat proposal.", options: { deliverAs: "followUp" } }]);
});

scenario("chat: native custom failure pages before actions and rejects unseen Execute", async h => {
	h.fileFree();
	await h.command();
	h.ctx.mode = "tui";
	h.active().push(chatEntry("Proposed change\n".repeat(50)));
	h.hooks.custom = async () => { throw new Error("No overlay"); };
	h.hooks.select = async (_title, choices) => {
		assert.equal(choices.includes("Read more"), true);
		assert.equal(choices.some(choice => choice.includes("Execute")), false);
		return "Execute";
	};
	await h.offerChat();
	assert.equal(h.phase().mode.mode, "planning");
	assert.equal(h.read("follow-up").length, 0);
});

for (const race of ["mutation", "branch", "input", "persist", "before dispatch", "input before dispatch"] as const) {
	scenario(`chat: ${race} cannot dispatch a stale or uncheckpointed approval`, async h => {
		h.fileFree();
		await h.command();
		const entry = chatEntry("Update diagnostics.");
		h.active().push(entry);
		h.hooks.select = async (_title, choices) => {
			if (race === "mutation") entry.message.content[0]!.text += " Changed!";
			if (race === "branch") await h.fork("new", []);
			if (race === "input") await h.emit("input", input("New user request"));
			return choices.find(label => label.includes("Execute"));
		};
		h.hooks.append = (_type, value) => {
			if (value.mode?.mode !== "executing") return;
			if (race === "persist") throw new Error("checkpoint failed");
			if (race === "before dispatch") entry.message.content[0]!.text += " Changed after checkpoint!";
		};
		await h.offerChat();
		if (race === "input before dispatch") await h.emit("input", input("New user request"));
		await tick(10);
		assert.equal(h.read("follow-up").length, 0);
		if (race === "mutation" || race.includes("before dispatch")) assert.match(h.read("notify").at(-1).message, /changed during review/);
		if (race !== "branch") assert.equal(h.phase().mode.mode, "planning");
	});
}

scenario("chat: explicit checks, privacy, verified restore and corrupt/headless recovery", async h => {
	h.fileFree();
	h.flags.set("dd-context-debug", true);
	await h.command();
	const entry = chatEntry(`## Plan:\n1. Implement ${canary}\n${checks}`);
	h.active().push(entry);
	h.chooseChat("Execute");
	await h.offerChat();
	await tick(0);
	assert.equal(h.phase().executionEvidence.requiredCheckCount, 2);
	assert.deepEqual(h.phase().execution.todos, [{ step: 1, text: "", completed: false }]);
	for (const surface of [h.read("entry"), h.read("status"), h.read("follow-up"), h.metrics()]) assert.doesNotMatch(JSON.stringify(surface), new RegExp(canary));
	const checkpoint = structuredClone(h.active());
	for (const event of ["session_tree", "session_start"]) {
		await h.fork(event, structuredClone(checkpoint), event);
		assert.equal(h.phase().mode.mode, "executing");
		assert.match((await h.emit("context", { messages: [] })).messages[0].content, new RegExp(canary));
	}
	for (const drift of ["missing", "compacted", "digest", "marker", "contract", "dual target", "pathless", "todo text"]) {
		const entries = structuredClone(checkpoint);
		const source = entries.find(row => row.id === "reply");
		const marker = entries.find(row => row.customType === "plan-mode-execute");
		const evidence = entries.at(-1).data.executionEvidence;
		if (drift === "missing") entries.splice(entries.indexOf(source), 1);
		if (drift === "compacted") entries.push({ type: "compaction", id: "compaction", firstKeptEntryId: "compaction" });
		if (drift === "digest") source.message.content[0].text += " Changed!";
		if (drift === "marker") marker.data.sourceDigest = "f".repeat(64);
		if (drift === "contract") evidence.contractHash = "1".repeat(64);
		if (drift === "dual target") evidence.planPath = plan;
		if (drift === "pathless") {
			delete evidence.chatProposal;
			delete marker.data.sourceKind;
			delete marker.data.sourceEntryId;
			delete marker.data.sourceDigest;
			evidence.requiredCheckCount = 0;
			evidence.contractHash = (await import("../extensions/plan-mode/execution-evidence.ts")).EMPTY_CONTRACT_HASH;
			entries.at(-1).data.execution.todos = [];
		}
		if (drift === "todo text") entries.at(-1).data.execution.todos[0].text = canary;
		await h.fork(drift, entries, "session_start");
		assert.equal(h.phase().mode.mode, "planning", drift);
		assert.equal(h.phase().executionEvidence.attemptId, "recovery", drift);
		assert.equal(h.phase().executionEvidence.chatProposal, undefined, drift);
		assert.equal(h.read("follow-up").length, 1, drift);
	}
	h.ctx.hasUI = true;
	await h.fork("verify", checkpoint);
	await h.start();
	await h.edit();
	await h.turn("[DONE:1]");
	await h.tool({ toolName: "bash", toolCallId: "test", isError: false, input: { command: "pnpm test" }, content: [], details: { exitCode: 0 } });
	assert.equal((await h.before()).continue, true);
	assert.deepEqual(h.phase().executionEvidence.passedRequiredRevisions, { V1: 1 });
	await h.tool({ toolName: "bash", toolCallId: "status", isError: false, input: { command: "git status --short" }, content: [], details: { exitCode: 0 } });
	await h.before();
	await h.settled();
	assert.equal(h.phase().mode.mode, "off");
});

scenario("chat: branch restore clears the volatile prior offer", async h => {
	h.fileFree();
	await h.command();
	h.chooseChat("Keep chatting");
	await h.present("chat", undefined, chatEntry("Original proposal", "original"));
	await h.fork("new branch", [...h.active()]);
	await h.beginPresentation();
	await assert.rejects(h.signalPresentation("previous"), /No previous plan offer/);
	await h.finalPresentation();
	await h.before();
	await h.settled();
	assert.equal(h.read("select").length, 1);
});

scenario("chat: ineligible latest assistant never auto-reviews an older reply", async h => {
	h.fileFree();
	await h.command();
	const older = chatEntry("Older proposal", "older");
	const toolOnly = chatEntry("unused", "tool-only");
	toolOnly.message.content = [{ type: "toolCall", text: "" }];
	for (const latest of [
		...["aborted", "error", "length", "toolUse"].map(stop => chatEntry("Incomplete", stop, stop)),
		chatEntry(" \n ", "empty"), chatEntry("No stable id", ""), toolOnly,
	]) {
		await h.fork("latest", [h.active().find(e => e.customType === "plan-mode"), older, latest]);
		h.hooks.classify = async (_ctx, payload) => {
			assert.equal(payload.hasChatProposal, false);
			return { ...reviewIntent, intent: "advisory" };
		};
		assert.deepEqual(await h.emit("input", input("go ahead")), { action: "continue" });
		await h.offerChat();
		assert.equal(h.read("select").length, 0);
	}
});

scenario("chat: saved-only classification never reads summarized assistant text", async h => {
	await h.bind(plan);
	const start = h.phase();
	const keep = { type: "message", id: "kept", message: { role: "user", content: "Useful current input" } };
	const branch = [journal("plan-mode", start), chatEntry(canary, "summarized"), keep,
		{ type: "compaction", id: "compact", firstKeptEntryId: "kept" }];
	await h.fork("compacted", branch);
	let hits = 0;
	h.hooks.classify = async (_ctx, payload) => {
		assert.equal(payload.hasChatProposal, false);
		assert.equal(payload.lastAssistantTurn, hits++ === 0 ? undefined : "Current saved-plan discussion.");
		return { ...reviewIntent, intent: "advisory" };
	};
	await h.emit("input", input("Question"));
	h.active().push(chatEntry("Current saved-plan discussion.", ""));
	await h.emit("input", input("Another question"));
	assert.equal(hits, 2);
	assert.equal(h.read("select").length, 0);
});

for (const [event, mode] of [["session_start", "print"], ["session_tree", "rpc"]] as const) {
	scenario(`chat: headless ${event} retains valid debt lineage without restoring a prior offer`, async h => {
		h.fileFree();
		await h.command();
		h.active().push(chatEntry("Implement the scoped change.", "approved"));
		h.chooseChat("Execute");
		await h.offerChat();
		await tick(0);
		await h.edit();
		const identity = h.phase().executionEvidence.chatProposal;
		const checkpoint = structuredClone(h.active());
		h.ctx.hasUI = false;
		h.ctx.mode = mode;
		await h.fork("headless", checkpoint, event);
		assert.equal(h.phase().mode.mode, "planning");
		assert.deepEqual(h.phase().executionEvidence.chatProposal, identity);
		assert.equal(h.phase().executionEvidence.attemptId, "recovery");
		assert.equal(h.phase().executionEvidence.editRevision, 0);
		assert.equal(h.phase().executionEvidence.unverifiedDebt, true);
		assert.equal(h.phase().executionEvidence.hasObservedExecutionTurn, false);
		assert.deepEqual(h.phase().execution.todos, []);
		assert.equal(h.read("follow-up").length, 1);
		assert.equal(h.read("send").length, mode === "print" ? 0 : 1);
		const recovered = structuredClone(h.active());
		const forged = structuredClone(recovered);
		forged.at(-1).data.mode.mode = "executing";
		h.ctx.hasUI = true;
		h.ctx.mode = "rpc";
		await h.fork("recovery is not authority", forged);
		assert.equal(h.phase().mode.mode, "planning");
		assert.equal(h.phase().executionEvidence.chatProposal, undefined);

		await h.fork("interactive", structuredClone(recovered));
		assert.match(h.status(), /plan/);
		assert.equal((await h.emit("tool_call", { toolName: "write", input: { path: "src/bypass.ts" } })).block, true);
		assert.deepEqual((await h.emit("context", { messages: [] })).messages, []);
		await h.beginPresentation();
		await assert.rejects(h.signalPresentation("previous"), /No previous plan offer/);
		h.chooseChat("Execute");
		await h.present("chat", undefined, chatEntry("Implement the scoped change.", "different-entry"));
		assert.equal(h.phase().mode.mode, "executing");
		assert.equal(h.phase().executionEvidence.unverifiedDebt, undefined);
		await tick(0);
	});
}

for (const trigger of ["session_compact", "tool_call", "user_bash"] as const) {
	scenario(`chat: ${trigger} blocks stale authority before another lifecycle hook`, async h => {
		h.fileFree();
		await h.command();
		h.active().push(chatEntry("Implement the scoped change."));
		h.chooseChat("Execute");
		await h.offerChat();
		await tick(0);
		if (trigger === "session_compact") {
			h.active().push({ type: "compaction", id: "retained", firstKeptEntryId: "reply" });
			await h.emit("session_compact");
			assert.equal(h.phase().mode.mode, "executing");
		}
		h.active().push({ type: "compaction", id: "compact", firstKeptEntryId: "compact" });
		const result = await h.emit(trigger, { toolName: "write", toolCallId: "compacted", input: { path: "src/stale.ts" }, command: "example", cwd: h.cwd });
		if (trigger === "tool_call") assert.equal(result.block, true);
		if (trigger === "user_bash") assert.equal(result.result.exitCode, 1);
		assert.equal(h.phase().mode.mode, "planning");
		assert.equal(h.phase().executionEvidence.attemptId, "recovery");
		assert.equal(h.phase().executionEvidence.chatProposal, undefined);
		assert.match(h.read("notify").at(-1).message, /could not be restored/);
	});
}

scenario("chat: manual review normalizes active saved paths and never substitutes for invalid paths", async h => {
	await h.command();
	h.active().push(chatEntry("Not the named plan."));
	h.choose("Keep chatting");
	for (const path of [`@${plan}`, `./${plan}`]) {
		await h.command(path);
		assert.match(h.read("select").at(-1).title, /docs\/plan\/task\/README.md/);
	}
	for (const path of ["@docs/plan/missing/README.md", "../docs/plan/task/README.md"]) {
		await h.command(path);
		assert.match(h.read("notify").at(-1).message, /No other plan was selected/);
	}
	assert.equal(h.read("select").length, 2);
});

scenario("chat: non-executing restore strips chat todo prose before the next checkpoint", async h => {
	h.fileFree();
	await h.command();
	h.active().push(chatEntry("## Plan:\n1. Update the copy."));
	h.chooseChat("Execute");
	await h.offerChat();
	await tick(0);
	await h.command("Revise the copy");
	const entries = structuredClone(h.active());
	entries.at(-1).data.execution.todos[0].text = canary;
	await h.fork("planning with stale text", entries);
	await h.start({ prompt: "Revise the copy" });
	assert.equal(h.phase().mode.mode, "planning");
	assert.deepEqual(h.phase().execution.todos, [{ step: 1, text: "", completed: false }]);
	assert.doesNotMatch(JSON.stringify(h.read("entry")), new RegExp(canary));
});

