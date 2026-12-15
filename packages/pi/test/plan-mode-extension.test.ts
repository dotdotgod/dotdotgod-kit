import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { describe, it } from "node:test";

const extensionSource = readFileSync(
	new URL("../extensions/plan-mode/index.ts", import.meta.url),
	"utf8",
);
const source = (file: string) => readFileSync(new URL(`../extensions/plan-mode/${file}`, import.meta.url), "utf8");
const sessionSource = source("handlers/session.ts");
const reviewSource = source("handlers/review.ts");
const turnSource = source("handlers/turn.ts");
const toolSource = source("handlers/tool.ts");
const contextSource = readFileSync(
	new URL("../extensions/plan-mode/context.ts", import.meta.url),
	"utf8",
);
const executionFlowSource = readFileSync(
	new URL("../extensions/plan-mode/controllers/execution-flow.ts", import.meta.url),
	"utf8",
);

describe("plan-mode command registration", () => {
	it("registers commands, flags, tools, and hooks once in the original order", async () => {
		const hostRequire = createRequire(import.meta.resolve("@earendil-works/pi-coding-agent"));
		const jiti = hostRequire("jiti").createJiti(import.meta.url);
		const setup = await jiti.import("../extensions/plan-mode/index.ts", { default: true }) as typeof import("../extensions/plan-mode/index.ts").default;
		const registered: string[] = [];
		setup({
			registerCommand: (name: string) => registered.push(`command:${name}`),
			registerFlag: (name: string) => registered.push(`flag:${name}`),
			registerTool: ({ name }: { name: string }) => registered.push(`tool:${name}`),
			registerShortcut: () => registered.push("shortcut"),
			on: (name: string) => registered.push(name),
		} as unknown as ExtensionAPI);
		assert.deepEqual(registered, [
			"tool:bash", "flag:dd-plan", "flag:plan-extra-tools", "command:impact-check", "tool:present_plan", "command:dd:plan", "shortcut",
			"tool_call", "tool_execution_start", "tool_result", "context", "input", "before_agent_start", "agent_start", "message_start",
			"turn_start", "turn_end", "agent_before_settle", "agent_settled", "user_bash", "tool_execution_end",
			"session_shutdown", "session_start", "session_tree", "session_compact",
		]);
	});

	it("registers and reads only the namespaced startup flag", () => {
		assert.match(extensionSource, /registerFlag\("dd-plan"/);
		assert.match(sessionSource, /getFlag\("dd-plan"\)/);
		assert.doesNotMatch(extensionSource, /registerFlag\("plan"/);
		assert.doesNotMatch(sessionSource, /getFlag\("plan"\)/);
	});

	it("does not own automatic project-memory loading", () => {
		assert.doesNotMatch(extensionSource + reviewSource + toolSource, /name: "project_memory_load"/);
		assert.doesNotMatch(turnSource, /pendingAgentLoad/);
		assert.doesNotMatch(turnSource, /requestPlanningLoadIfNeeded/);
		assert.doesNotMatch(contextSource, /memory_load|SyntheticProjectMemoryLoad|project-memory load request/);
	});

	it("routes Plan Mode transitions through owned-tool composition", () => {
		assert.match(sessionSource, /composeActiveTools\([\s\S]*pi\.getActiveTools\(\),[\s\S]*getPlanModeOwnedTools\(\),[\s\S]*desiredOwned/);
		assert.match(extensionSource, /setNormalTools: \(\) => session\.setOwnedActiveTools\(NORMAL_MODE_TOOLS\)/);
		assert.match(sessionSource, /setOwnedActiveTools\(modeLifecycle\.activeTools\)/);
	});

	it("uses the lifecycle for review, permission, prompt, and zero-todo execution transitions", () => {
		assert.match(reviewSource, /modeLifecycle\.beginReview\(\)/);
		assert.match(sessionSource, /modeLifecycle\.restore\([\s\S]*modeLifecycle\.returnToPlanning\(\)/);
		assert.match(toolSource, /modeLifecycle\.restrictsMutation/);
		assert.match(turnSource, /modeLifecycle\.injectsPlanningPrompt/);
		assert.match(turnSource, /modeLifecycle\.injectsExecutionPrompt/);
		assert.match(reviewSource, /modeLifecycle\.isCurrentReview\(reviewGeneration\)/);
		assert.match(reviewSource, /Plan review failed safely; execution was not started/);
		assert.match(executionFlowSource, /modeLifecycle\.startExecution\(reviewGeneration\)/);
		assert.doesNotMatch(executionFlowSource, /todos\.length > 0\) this\.modeLifecycle\.startExecution/);
	});
});
