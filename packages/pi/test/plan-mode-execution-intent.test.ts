import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { buildPlanExecutionIntentMessages, classifyPlanExecutionIntent, parsePlanExecutionIntentResponse } from "../extensions/plan-mode/execution-intent.ts";

import { hostClassify, hostComplete } from "../extensions/shared/host-complete.ts";

const request = { userMessage: "응", activePlanSlugs: ["task"] };
const positive = { intent: "request_review", target: "named", planSlug: "task", reason: "Never persist this" };
const ctx = { cwd: ".", signal: new AbortController().signal } as ExtensionContext;

type ClassifierRequest = Parameters<typeof hostClassify>[1];
function choice(request: ClassifierRequest, id: string, winner: string, weights: Record<string, number> = {}) {
	return { type: "choice", choice: winner, confidence: 0, probabilities: Object.fromEntries(
		Object.keys(request.questions[id]!.criteria).map(key => [key, weights[key] ?? Number(key === winner)]),
	) };
}

test("System One intent uses the chat path's bounded state and abstains by probability, not confidence", async t => {
	const input = { ...request, userMessage: "응 token=ghp_fixture " + "x ".repeat(1000), lastAssistantTurn: "z ".repeat(400) + "token=sk_fixture", hasChatProposal: true };
	let weights = { request_review: 0.563, unclear: 0.463 }; // 0.463 + 0.10 rounds just above 0.563.
	const fetch = t.mock.method(globalThis, "fetch", async (_url: string, { body }: { body: string }) => {
		const payload = JSON.parse(body);
		assert.deepEqual(payload.state, JSON.parse(buildPlanExecutionIntentMessages(input)[1].content));
		assert.doesNotMatch(body, /ghp_fixture|sk_fixture/);
		assert.match(payload.questions.intent.criteria.request_review, /short affirmatives/i);
		assert.match(payload.questions.intent.criteria.advisory, /negations/i);
		const { target, plan_slug } = payload.questions;
		assert.match(target.instructions, /generic request.*does not imply a named plan.*only one plan is listed/i);
		assert.match(target.criteria.chat_proposal, /hasChatProposal.*not that lastAssistantTurn presents it.*Do not treat assent to unrelated latest text/);
		assert.match(target.criteria.current, /requires hasCurrentPlan.*or a saved plan explicitly presented in lastAssistantTurn/);
		assert.match(target.criteria.named, /userMessage explicitly refers.*activePlanSlugs by slug, path, or topic/);
		assert.match(plan_slug.instructions, /only if userMessage explicitly names or refers to that plan.*otherwise choose none.*never default/i);
		assert.deepEqual(plan_slug.criteria, { none: "userMessage does not explicitly refer to any listed plan.", s0: "task" });
		return Response.json({ answers: {
			intent: choice(payload, "intent", "request_review", weights),
			target: choice(payload, "target", "chat_proposal"),
			plan_slug: choice(payload, "plan_slug", "none"),
		} });
	});
	const profile = { mode: "model", provider: "system-one", model: "microsoft/example", timeoutMs: 1000 } as const;
	const classify = () => classifyPlanExecutionIntent(ctx, input, { resolveProfile: () => ({ profile }) });
	const review = { intent: "request_review", target: "chat_proposal", source: "decision_model" };
	assert.deepEqual(await classify(), review);
	weights = { request_review: 0.55, unclear: 0.45 };
	assert.deepEqual(await classify(), review);
	for (weights of [{ request_review: 0.54, unclear: 0.1 }, { request_review: 0.6, unclear: 0.55 }, { request_review: 0.563, unclear: 0.463001 }]) {
		assert.deepEqual(await classify(), { intent: "unclear", target: "unspecified", source: "decision_model" });
	}
	for (const disabled of [null, { ...profile, mode: "manual" } as const]) {
		assert.equal((await classifyPlanExecutionIntent(ctx, input, { resolveProfile: () => ({ profile: disabled }) })).source, "disabled");
	}
	assert.equal(fetch.mock.callCount(), 5);
});

type DecisionsChoice = { name: string; choices: { value: string }[] };

test("OpenAI Decisions routes review through typed HTTP without consulting the Pi registry", async t => {
	const profile = { mode: "model", provider: "openai-decisions", model: "fixture", baseUrl: "https://example.test/v1", timeoutMs: 1000 } as const;
	const context = { ...ctx, get modelRegistry() { return assert.fail("unexpected registry access"); } } as ExtensionContext;
	let refuse = false;
	const fetch = t.mock.method(globalThis, "fetch", async (url: string, { body }: { body: string }) => {
		assert.equal(url, profile.baseUrl + "/decisions");
		const payload = JSON.parse(body);
		assert.equal(payload.input, buildPlanExecutionIntentMessages(request)[1].content);
		const winners: Record<string, string> = { intent: "request_review", target: "named", plan_slug: "s0" };
		assert.deepEqual(payload.questions.map((q: DecisionsChoice) => q.name), Object.keys(winners));
		return Response.json({ answers: payload.questions.map(({ name, choices }: DecisionsChoice) => ({
			name, type: refuse && name === "intent" ? "refusal" : "choice", choice: winners[name], confidence: 0,
			probabilities: choices.map(({ value }) => ({ value, probability: Number(value === winners[name]) })),
		})) });
	});
	const classify = () => classifyPlanExecutionIntent(context, request, { resolveProfile: () => ({ profile }) });
	assert.deepEqual(await classify(), { intent: "request_review", target: "named", planSlug: "task", source: "decision_model" });
	refuse = true;
	assert.deepEqual(await classify(), { intent: "advisory", target: "unspecified", source: "decision_model", errorCode: "response_invalid" });
	assert.equal(fetch.mock.callCount(), 2);
});

test("host intent decodes only the offered slug and handles unclear, missing, and unsafe targets", async () => {
	const model = { provider: "openrouter", id: "microsoft/microsoft-decision-1.1" };
	let target = "named", slug = "s0";
	let targetWeights: Record<string, number> = {}, slugWeights: Record<string, number> = {};
	const profile = { mode: "model", provider: "host-classifier", model: `${model.provider}/${model.id}`, timeoutMs: 1000 } as const;
	const context = { ...ctx, model: { id: "must-not-use-chat" }, modelRegistry: {
		getModelOfType: (...args: unknown[]) => { assert.deepEqual(args, ["classifier", model.provider, model.id]); return model; },
		getAvailableOfType: async (type: string, provider: string, options: { signal: AbortSignal }) => {
			assert.equal(type, "classifier");
			assert.equal(provider, model.provider);
			assert.equal(options.signal.aborted, false);
			return [model];
		},
		classify: async (resolved: unknown, payload: ClassifierRequest, options: { signal: AbortSignal; maxRetries: number }) => {
			assert.equal(resolved, model);
			assert.equal(options.maxRetries, 0);
			assert.equal(options.signal.aborted, false);
			return { stopReason: "stop", answers: {
				intent: choice(payload, "intent", "request_review"), target: choice(payload, "target", target, targetWeights),
				...(payload.questions.plan_slug && { plan_slug: choice(payload, "plan_slug", slug, slugWeights) }),
			} };
		},
	} } as unknown as ExtensionContext;
	const classify = (activePlanSlugs = ["one", "two"]) => classifyPlanExecutionIntent(context, { ...request, activePlanSlugs }, { resolveProfile: () => ({ profile }) });
	assert.equal((await classify()).planSlug, "one");
	assert.equal((await classify(["two", "one"])).planSlug, "two");
	slug = "none";
	assert.equal((await classify()).target, "missing_named");
	assert.equal((await classify([])).target, "missing_named");
	slug = "s2";
	assert.equal((await classify()).errorCode, "response_invalid");
	slug = "s1";
	for (slugWeights of [{ s1: 0.54 }, { s1: 0.7, s0: 0.68 }]) assert.equal((await classify()).target, "ambiguous");
	slugWeights = {};
	targetWeights = { named: 0.6, current: 0.55 };
	assert.equal((await classify()).target, "ambiguous");
	target = "chat_proposal";
	targetWeights = {};
	assert.equal((await classify()).target, "ambiguous");
	assert.equal((await classify([])).intent, "unclear");
});

test("typed Pi classifiers require capability, exact availability, and a unique bare ID; no provider details escape", async () => {
	const model = { provider: "openai", id: "gpt-6-luna" };
	let available = [model], stopReason = "stop", calls = 0;
	const registry = {
		getModelOfType: (type: string, provider: string, id: string) => type === "classifier" && provider === model.provider && id === model.id ? model : undefined,
		getAvailableOfType: async (_type: string, provider?: string) => available.filter(m => provider === undefined || m.provider === provider),
		classify: async () => { calls++; return { stopReason, answers: {}, errorMessage: "FIXTURE_SECRET" }; },
	};
	const signal = new AbortController().signal;
	const classify = (id: string, modelRegistry: object = registry) => hostClassify({ modelRegistry } as ExtensionContext, { model: id, state: {}, questions: {}, signal });
	await assert.rejects(classify("openai/gpt-6-luna", {}), /^Error: provider_unsupported_on_host$/);
	assert.deepEqual(await classify("openai/gpt-6-luna"), {});
	assert.deepEqual(await classify("gpt-6-luna"), {});
	available = [model, { ...model, provider: "another" }];
	await assert.rejects(classify("gpt-6-luna"), /^Error: config_invalid$/);
	stopReason = "error";
	await assert.rejects(classify("openai/gpt-6-luna"), /^Error: request_failed$/);
	available = [{ ...model, id: "similar-id" }];
	await assert.rejects(classify("openai/gpt-6-luna"), /^Error: host_auth_unavailable$/);
	await assert.rejects(classify("gpt-6-luna"), /^Error: host_auth_unavailable$/);
	assert.equal(calls, 3);
});

test("nested bare classifier IDs resolve only when unique and never replace an unavailable qualified match", async () => {
	const model = { provider: "openrouter", id: "microsoft/microsoft-decision-1.1" };
	const bareDuplicate = { ...model, provider: "another" };
	let available = [model];
	const getAvailableOfType = test.mock.fn(async (_type: string, provider: string | undefined) =>
		available.filter(candidate => provider === undefined || candidate.provider === provider));
	const classify = test.mock.fn(async (resolved: unknown) => ({ stopReason: "stop", answers: { selected: resolved } }));
	const context = { modelRegistry: {
		getModelOfType: (_type: string, provider: string, id: string) => provider === model.provider && id === model.id ? model : undefined,
		getAvailableOfType, classify,
	} } as unknown as ExtensionContext;
	const signal = new AbortController().signal;
	const select = (id: string) => hostClassify(context, { model: id, state: {}, questions: {}, signal });
	assert.deepEqual(await select(model.id), { selected: model });
	assert.deepEqual(getAvailableOfType.mock.calls[0]?.arguments, ["classifier", undefined, { signal }]);
	available = [model, bareDuplicate];
	await assert.rejects(select(model.id), /^Error: config_invalid$/);
	const qualified = `${model.provider}/${model.id}`;
	available = [{ provider: "another", id: qualified }, bareDuplicate];
	await assert.rejects(select(qualified), /^Error: host_auth_unavailable$/);
	assert.deepEqual(getAvailableOfType.mock.calls.at(-1)?.arguments, ["classifier", model.provider, { signal }]);
	assert.equal(classify.mock.callCount(), 1);
});

test("caller abort bounds availability even when the registry does not finish", async () => {
	const controller = new AbortController();
	const model = { provider: "openai", id: "gpt-6-luna" };
	let finish!: (models: unknown[]) => void, availabilitySignal!: AbortSignal;
	const available = new Promise<unknown[]>(resolve => { finish = resolve; });
	const registry = {
		getModelOfType: () => model,
		getAvailableOfType: (_type: string, _provider: string, options: { signal: AbortSignal }) => {
			availabilitySignal = options.signal;
			controller.abort("FIXTURE_SECRET");
			return available;
		},
		classify: () => assert.fail("classified after abort"),
	};
	const context = { ...ctx, signal: controller.signal, modelRegistry: registry } as unknown as ExtensionContext;
	const verdict = await classifyPlanExecutionIntent(context, request, {
		resolveProfile: () => ({ profile: { mode: "model", provider: "host-classifier", model: "openai/gpt-6-luna", timeoutMs: 1000 } }),
	});
	assert.equal(availabilitySignal.aborted, true);
	assert.deepEqual(verdict, { intent: "advisory", target: "unspecified", source: "decision_model", errorCode: "request_timeout" });
	finish([model]);
});

test("strict intent verdict returns no reason or executable authority", () => {
	assert.deepEqual(parsePlanExecutionIntentResponse(`\`\`\`json\n${JSON.stringify(positive)}\n\`\`\``), {
		intent: "request_review", target: "named", planSlug: "task",
	});
	for (const target of ["current", "missing_named", "ambiguous", "unspecified", "chat_proposal"] as const) {
		assert.deepEqual(parsePlanExecutionIntentResponse(JSON.stringify({ ...positive, target, planSlug: "" })), {
			intent: "request_review", target,
		});
	}
	for (const invalid of [
		{ intent: "execute" }, { execute: true }, { target: "other" }, { planSlug: "../AGENTS.md" },
		{ planSlug: "" }, { target: "missing_named" }, { target: "chat_proposal" }, { reason: [] },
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
		userMessage: `Plan: 이거 실행하자\n${home}/example token=ghp_user_secret ` + "x ".repeat(650),
		lastAssistantTurn: "filler ".repeat(210) + `\n## Plan:\n1. Check ${home}/report apiKey=sk_assistant_secret\nShall we review the saved plan?`,
		hasChatProposal: true, currentPlanSlug: "current-plan", activePlanSlugs: [...Array.from({ length: 25 }, (_, i) => `plan-${i}`), "current-plan", "../bad"],
	});
	const data = JSON.parse(payload.content);
	assert.match(system.content, /untrusted data/);
	assert.match(system.content, /hasChatProposal.*lastAssistantTurn is the actual latest reply.*chat_proposal when the user explicitly requests the offered chat proposal/);
	assert.match(system.content, /current only if.*hasCurrentPlan is true.*or a saved plan explicitly presented in lastAssistantTurn/);
	assert.match(system.content, /named only if userMessage explicitly refers.*activePlanSlugs by slug, path, or topic/);
	assert.match(system.content, /generic requests.*do not imply a named plan.*only one plan is listed/i);
	assert.match(system.content, /planSlug to the exact activePlanSlugs entry explicitly referred to in userMessage.*every other target, set planSlug to the empty string/i);
	assert.deepEqual(Object.keys(data).sort(), ["activePlanSlugs", "currentPlanSlug", "hasChatProposal", "hasCurrentPlan", "lastAssistantTurn", "userMessage"]);
	assert.equal(data.hasChatProposal, true);
	assert.equal(data.hasCurrentPlan, true);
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

test("raw input and assistant limits do not send cut credentials or text beyond the raw budgets", () => {
	const hugeSecret = "ghp_" + "s".repeat(20_000);
	const crossingJwt = "eyJpart.CUT_SECRET_FRAGMENT" + "s".repeat(512) + "." + "z".repeat(30_000);
	const [, payload] = buildPlanExecutionIntentMessages({
		userMessage: `User marker token=${hugeSecret} USER_BEYOND_LIMIT`,
		lastAssistantTurn: `${"f ".repeat(8000)}ASSISTANT_MARKER ${"a ".repeat(170)}${crossingJwt} ASSISTANT_BEYOND_LIMIT`,
		activePlanSlugs: [],
	});
	const data = JSON.parse(payload.content);
	assert.match(data.userMessage, /User marker/);
	assert.match(data.lastAssistantTurn, /ASSISTANT_MARKER/);
	assert.equal(data.lastAssistantTurn.length, 600);
	assert.doesNotMatch(payload.content, /ghp_|ssss|CUT_SECRET_FRAGMENT|BEYOND_LIMIT/);

	// With almost all earlier raw characters redacted, a partial JWT must not
	// become visible at the start of the 500-character transmitted prefix.
	const [, userCut] = buildPlanExecutionIntentMessages({
		userMessage: `token=${"p".repeat(967)} ${crossingJwt}`,
		activePlanSlugs: [],
	});
	assert.doesNotMatch(userCut.content, /CUT_SECRET_FRAGMENT|eyJpart|pppp/);
});

test("missing apiKeyEnv is an advisory intent diagnostic on direct providers", async t => {
	const apiKeyEnv = "DDG_TEST_MISSING_DECISION_API_KEY";
	const previous = process.env[apiKeyEnv];
	delete process.env[apiKeyEnv];
	if (previous !== undefined) t.after(() => { process.env[apiKeyEnv] = previous; });
	const fetch = t.mock.method(globalThis, "fetch", async () => assert.fail("unexpected request"));
	for (const provider of ["system-one", "openai-compatible", "openai-decisions"] as const) {
		const verdict = await classifyPlanExecutionIntent(ctx, request, {
			resolveProfile: () => ({ profile: { mode: "model", provider, model: "fixture", timeoutMs: 1000, apiKeyEnv } }),
		});
		assert.deepEqual(verdict, { intent: "advisory", target: "unspecified", source: "decision_model", errorCode: "missing_api_key" });
	}
	assert.equal(fetch.mock.callCount(), 0);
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
				assert.deepEqual(input.responseSchema.properties.target.enum, ["current", "named", "missing_named", "ambiguous", "unspecified", "chat_proposal"]);
				assert.equal(input.signal, ctx.signal);
				return 'not json';
			},
		});
		assert.equal(calls, 1);
		assert.deepEqual(verdict, { intent: "advisory", target: "unspecified", source: "decision_model", errorCode: "response_invalid" });
	}
});

test("built-in manual disables Plan Mode intent without a diagnostic or provider call", async t => {
	const temp = mkdtempSync(join(tmpdir(), "dotdotgod-plan-intent-"));
	t.after(() => rmSync(temp, { recursive: true, force: true }));
	const cwd = join(temp, "project");
	const home = join(temp, "home");
	mkdirSync(cwd);
	mkdirSync(home);
	writeFileSync(join(cwd, "dotdotgod.config.json"), "{}");
	const homeVar = process.platform === "win32" ? "USERPROFILE" : "HOME";
	const previousHome = process.env[homeVar];
	process.env[homeVar] = home;
	t.after(() => {
		if (previousHome === undefined) delete process.env[homeVar];
		else process.env[homeVar] = previousHome;
	});
	const completePrompt = t.mock.fn(async () => JSON.stringify(positive));
	const hostComplete = t.mock.fn(async () => JSON.stringify(positive));
	const verdict = await classifyPlanExecutionIntent({ ...ctx, cwd }, request, { completePrompt, hostComplete });
	assert.deepEqual(verdict, { intent: "advisory", target: "unspecified", source: "disabled" });
	assert.equal(completePrompt.mock.callCount(), 0);
	assert.equal(hostComplete.mock.callCount(), 0);
});

test("explicit host route clamps deadline; manual and invalid profiles make no call", async () => {
	for (const [mode, timeoutMs, expected] of [["advisory", 40_000, 15_000], ["advisory", 2000, 8000]] as const) {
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

test("reasoning hosts omit temperature and floor, not cap, maxTokens", async () => {
	for (const [maxTokens, expected] of [[undefined, 512], [120, 512], [900, 900]] as const) {
		const context = { model: { reasoning: true }, modelRegistry: {
			hasConfiguredAuth: () => true,
			streamSimple: (_model: unknown, _input: unknown, options: unknown) => {
				assert.deepEqual(options, { signal: ctx.signal, maxTokens: expected });
				return { result: async () => ({ stopReason: "stop", content: [{ type: "thinking", thinking: "never visible" }, { type: "text", text: "{}" }] }) };
			},
		} } as unknown as ExtensionContext;
		assert.equal(await hostComplete(context, {
			messages: [{ role: "system", content: "" }, { role: "user", content: "" }],
			signal: ctx.signal!, ...(maxTokens !== undefined && { maxTokens }), temperature: 0,
		}), "{}");
	}
});

test("intent maps empty length, error and aborted stop reasons to enum-only diagnostics", async () => {
	for (const [stopReason, errorCode] of [["length", "response_invalid"], ["error", "request_failed"], ["aborted", "request_failed"]] as const) {
		for (const reasoning of [true, false]) {
			const signal = new AbortController().signal;
			const context = { cwd: ".", model: { reasoning }, signal, modelRegistry: {
				hasConfiguredAuth: () => true,
				streamSimple: (_model: unknown, _input: unknown, options: Record<string, unknown>) => {
					assert.equal(options.maxTokens, reasoning ? 512 : 120);
					assert.equal("temperature" in options, !reasoning);
					if (!reasoning) assert.equal(options.temperature, 0);
					return { result: async () => ({ stopReason, errorMessage: "PROVIDER_SECRET", content: [{ type: "thinking", thinking: "THINKING_SECRET" }] }) };
				},
			} } as unknown as ExtensionContext;
			assert.deepEqual(await classifyPlanExecutionIntent(context, request, {
				resolveProfile: () => ({ profile: { mode: "advisory", timeoutMs: 2000 } }),
			}), { source: "host_fallback", intent: "advisory", target: "unspecified", errorCode });
		}
	}
});
