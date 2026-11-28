import assert from "node:assert/strict";
import { homedir } from "node:os";
import test from "node:test";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { buildPlanExecutionIntentMessages, classifyPlanExecutionIntent, parsePlanExecutionIntentResponse } from "../extensions/plan-mode/execution-intent.ts";

const request = { userMessage: "응", activePlanSlugs: ["task"] };
const positive = { intent: "request_review", target: "named", planSlug: "task", reason: "Never persist this" };
const ctx = { cwd: ".", signal: new AbortController().signal } as ExtensionContext;

test("strict intent verdict returns no reason or executable authority", () => {
	assert.deepEqual(parsePlanExecutionIntentResponse(`\`\`\`json\n${JSON.stringify(positive)}\n\`\`\``), {
		intent: "request_review", target: "named", planSlug: "task",
	});
	for (const target of ["current", "missing_named", "ambiguous", "unspecified"] as const) {
		assert.deepEqual(parsePlanExecutionIntentResponse(JSON.stringify({ ...positive, target, planSlug: "" })), {
			intent: "request_review", target,
		});
	}
	for (const invalid of [
		{ intent: "execute" }, { execute: true }, { target: "other" }, { planSlug: "../AGENTS.md" },
		{ planSlug: "" }, { target: "missing_named" }, { reason: [] },
	]) {
		assert.throws(() => parsePlanExecutionIntentResponse(JSON.stringify({ ...positive, ...invalid })), /response_invalid/);
	}
	for (const intent of ["advisory", "unclear"]) {
		assert.deepEqual(parsePlanExecutionIntentResponse(JSON.stringify({ ...positive, intent, target: "unspecified", planSlug: "" })), { intent, target: "unspecified" });
	}
});

test("outbound intent keeps chat text with shared secret/home redaction and bounded excerpts", () => {
	const home = homedir();
	const [system, payload] = buildPlanExecutionIntentMessages({
		userMessage: `Plan: 이거 실행하자\n${home}/example token=ghp_user_secret ` + "x".repeat(1100),
		lastAssistantTurn: "filler ".repeat(210) + `\n## Plan:\n1. Check ${home}/report apiKey=sk_assistant_secret\nShall we review the saved plan?`,
		currentPlanSlug: "current-plan", activePlanSlugs: [...Array.from({ length: 25 }, (_, i) => `plan-${i}`), "current-plan", "../bad"],
	});
	const data = JSON.parse(payload.content);
	assert.match(system.content, /untrusted data/);
	assert.equal(data.userMessage.length, 500);
	assert.ok(data.userMessage.startsWith("Plan: 이거 실행하자\n~/example token=[redacted]"));
	assert.equal(data.lastAssistantTurn.length, 600);
	assert.ok(data.lastAssistantTurn.endsWith("## Plan:\n1. Check ~/report apiKey=[redacted]\nShall we review the saved plan?"));
	assert.ok(!payload.content.includes(home));
	assert.doesNotMatch(payload.content, /ghp_user_secret|sk_assistant_secret|\.\.\/bad/);
	assert.equal(data.activePlanSlugs.length, 20);
	assert.equal(data.activePlanSlugs[0], "current-plan");
	assert.equal(data.currentPlanSlug, "current-plan");
});

test("configured decision providers take precedence and never retry another provider", async () => {
	for (const provider of ["host", "ollama", "openai-compatible"] as const) {
		let calls = 0;
		const verdict = await classifyPlanExecutionIntent(ctx, request, {
			resolveProfile: () => ({ profile: { mode: "model", provider, timeoutMs: 250 } }),
			completePrompt: async input => {
				calls++;
				assert.equal(input.profile.provider, provider);
				assert.equal(input.timeoutMs, 250);
				assert.equal(input.maxTokens, 120);
				assert.deepEqual(input.responseSchema.properties.target.enum, ["current", "named", "missing_named", "ambiguous", "unspecified"]);
				assert.equal(input.signal, ctx.signal);
				return 'not json';
			},
		});
		assert.equal(calls, 1);
		assert.deepEqual(verdict, { intent: "advisory", target: "unspecified", source: "decision_model", errorCode: "response_invalid" });
	}
});

test("default host route clamps deadline; manual and invalid profiles make no call", async () => {
	for (const [mode, timeoutMs, expected] of [["always", 40_000, 15_000], ["advisory", 2000, 8000]] as const) {
		const verdict = await classifyPlanExecutionIntent(ctx, request, {
			resolveProfile: () => ({ profile: { mode, timeoutMs, provider: "ollama" } }),
			completePrompt: async input => {
				assert.equal(input.timeoutMs, expected);
				assert.deepEqual(input.profile, { mode: "model", provider: "host", timeoutMs: expected });
				return JSON.stringify(positive);
			},
		});
		assert.equal(verdict.source, "host_fallback");
		assert.equal(verdict.intent, "request_review");
	}
	for (const profile of [null, { mode: "manual", timeoutMs: 2000 } as const]) {
		const verdict = await classifyPlanExecutionIntent(ctx, request, {
			resolveProfile: () => ({ profile }),
			completePrompt: async () => { assert.fail("unexpected completion"); },
		});
		assert.equal(verdict.source, "disabled");
		assert.equal(verdict.errorCode, profile ? undefined : "config_invalid");
	}
});

test("advisory fallback completes on ctx.model with bounded settings and combined abort signal", async () => {
	const controller = new AbortController();
	const model = { id: "active" };
	const context = { cwd: ".", model, signal: controller.signal, modelRegistry: {
		hasConfiguredAuth: (active: unknown) => active === model,
		streamSimple: (active: unknown, _context: unknown, options: { signal: AbortSignal; maxTokens: number; temperature: number }) => {
			assert.equal(active, model);
			assert.equal(options.maxTokens, 120);
			assert.equal(options.temperature, 0);
			controller.abort();
			assert.equal(options.signal.aborted, true);
			return { result: async () => ({ content: [{ type: "text", text: JSON.stringify(positive) }] }) };
		},
	} } as unknown as ExtensionContext;
	const verdict = await classifyPlanExecutionIntent(context, request, { resolveProfile: () => ({ profile: { mode: "advisory", timeoutMs: 2000 } }) });
	assert.deepEqual(verdict, { source: "host_fallback", intent: "advisory", target: "unspecified", errorCode: "request_timeout" });
});
