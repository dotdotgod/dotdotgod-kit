import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

export interface HostCompletionRequest {
	model?: string;
	messages: [{ role: "system"; content: string }, { role: "user"; content: string }];
	signal: AbortSignal;
	maxTokens?: number;
	temperature?: number;
}

export async function hostComplete(ctx: ExtensionContext, request: HostCompletionRequest): Promise<string> {
	const registry = ctx.modelRegistry;
	const id = request.model;
	const slash = id?.indexOf("/") ?? -1;
	const model = id
		? (slash > 0 ? registry.find(id.slice(0, slash), id.slice(slash + 1)) : undefined)
			?? registry.getAvailable().find(candidate => candidate.id === id)
		: ctx.model;
	if (!model || !registry.hasConfiguredAuth(model)) {
		throw Object.assign(new Error("Host model or authentication unavailable."), { errorCode: "host_auth_unavailable" });
	}

	const [system, user] = request.messages;
	const response = await registry.streamSimple(model, {
		systemPrompt: system.content,
		messages: [{ role: "user", content: [{ type: "text", text: user.content }], timestamp: Date.now() }],
	}, model.reasoning === true
		? { signal: request.signal, maxTokens: Math.max(request.maxTokens ?? 200, 512) }
		: { signal: request.signal, maxTokens: request.maxTokens ?? 200, temperature: request.temperature ?? 0 }).result();
	if (response.stopReason === "error" || response.stopReason === "aborted") throw new Error("Host model request failed.");
	const text = response.content.map(part => part.type === "text" ? part.text : "").join("");
	if (response.stopReason === "length" && !text.trim()) {
		throw Object.assign(new Error("response_invalid"), { errorCode: "response_invalid" });
	}
	return text;
}

type HostClassifierRequest = Parameters<ExtensionContext["modelRegistry"]["classify"]>[1] & {
	model: string;
	signal: AbortSignal;
};

export async function hostClassify(ctx: ExtensionContext, { model, state, questions, signal }: HostClassifierRequest) {
	const registry = ctx.modelRegistry;
	const fail = (errorCode: string) => Object.assign(new Error(errorCode), { errorCode });
	if (typeof registry?.getModelOfType !== "function" || typeof registry.getAvailableOfType !== "function"
		|| typeof registry.classify !== "function") throw fail("provider_unsupported_on_host");

	signal.throwIfAborted();
	const slash = model.indexOf("/");
	const exact = slash > 0 ? registry.getModelOfType("classifier", model.slice(0, slash), model.slice(slash + 1)) : undefined;
	const available = await registry.getAvailableOfType("classifier", exact?.provider, { signal });
	signal.throwIfAborted();
	const matches = available.filter(candidate => exact
		? candidate.provider === exact.provider && candidate.id === exact.id
		: candidate.id === model);
	if (!matches.length) throw fail("host_auth_unavailable");
	if (!exact && matches.length > 1) throw fail("config_invalid");

	const result = await registry.classify(exact ?? matches[0]!, { state, questions }, { signal, maxRetries: 0 });
	signal.throwIfAborted();
	if (result.stopReason !== "stop") throw new Error("request_failed");
	return result.answers;
}
