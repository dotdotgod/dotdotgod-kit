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
