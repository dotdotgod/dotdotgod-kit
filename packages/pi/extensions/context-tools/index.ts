import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { setTimeout as wait } from "node:timers/promises";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { isMcpTool, mcpTool } from "../shared/mcp.ts";

const require = createRequire(import.meta.url);

const name = "dotdotgod_context";

type Lease = {
  url: string;
  headers: Record<string, string>;
  alive(): Promise<boolean>;
  release(): Promise<unknown>;
};

async function attachShared(root: string): Promise<Lease> {
  const { daemonConnection } = await import(pathToFileURL(require.resolve("@dotdotgod/cli/daemon")).href);
  return daemonConnection(root);
}

export default function contextTools(pi: ExtensionAPI, attach = attachShared): void {
  const resumed = new Map<string, string>();
  // Pi owns MCP startup, discovery, reconnect, cancellation and shutdown.
  // There are no native forwarding aliases or duplicated schemas.
  const server = {
    exposure: "codemode" as const,
    toolExposure: { project_impact: "direct" as const, impact_status: "direct" as const },
    timeout: 660,
    description: "Dotdotgod project memory, execution, indexing and bounded retrieval. Discover exact MCP tool names. For unknown output size use execute commands arrays with outputMode auto. MCP results are envelopes: inspect isError and structuredContent, then every command status and indexed.id. Search fail OR error OR reason with a source ID; empty results do not prove success. Report an unsupported cause as unverified. Never bypass host permissions or Plan Mode; do not use these tools to bypass a blocked command.",
  };
  const stdio = { ...server, command: process.execPath, args: [require.resolve("@dotdotgod/cli/bin/dotdotgod.mjs"), "mcp"] };
  const shared = process.env.DOTDOTGOD_SHARED_MCP !== "0" && ["darwin", "linux", "win32"].includes(process.platform);
  let lease: Lease | undefined;
  let pending: Promise<void> | undefined;
  let dedicated = !shared;
  let stopped = false;
  const calls = new WeakMap<object, Lease>();
  const release = (entry?: Lease) => entry?.release().catch(() => {});
  // Inherited project roots can belong to the parent MCP execution, not this Pi session.
  const registerStdio = (cwd: string) => pi.registerMcpServer(name, {
    ...stdio, cwd, env: { DOTDOTGOD_PROJECT_ROOT: cwd },
  });

  const catalogMarker = () => pi.getAllTools().find(tool =>
    tool.name === mcpTool("project_impact") && tool.exposure !== "hidden")?.parameters;

  async function refresh(cwd: string, rediscover: boolean) {
    if (stopped || dedicated) return;
    if (await lease?.alive()) return;
    if (stopped) return;
    const stale = lease;
    lease = undefined;
    await release(stale);
    if (stopped) return;
    let next: Lease | undefined;
    try {
      next = await attach(cwd);
    } catch (error) {
      if (stopped) return;
      if ((error as NodeJS.ErrnoException)?.code !== "DDG_UNAVAILABLE") throw error;
    }
    let previous: ReturnType<typeof catalogMarker>;
    try {
      if (stopped) return;
      previous = rediscover ? catalogMarker() : undefined;
      if (next) {
        pi.registerMcpServer(name, { ...server, url: next.url, headers: next.headers });
        lease = next;
      } else {
        registerStdio(cwd);
        dedicated = true;
      }
    } finally {
      if (lease !== next) await release(next);
    }
    if (!rediscover) return;
    // Pi publishes the catalog together with new parameter objects. A visible marker with
    // new parameters distinguishes rediscovery from a stale definition or a hidden tool.
    const deadline = performance.now() + 10_000; // Pi's direct-tool startup budget.
    while (!stopped && performance.now() < deadline) {
      const current = catalogMarker();
      if (current && current !== previous) return;
      await wait(25);
    }
  }

  function ensure(cwd: string, rediscover = true) {
    return pending ??= refresh(cwd, rediscover).finally(() => { pending = undefined; });
  }

  if (!shared) pi.registerMcpServer(name, stdio);
  pi.on("session_start", (_event, ctx) => shared ? ensure(ctx.cwd, false) : registerStdio(ctx.cwd));
  pi.on("before_agent_start", async (_event, ctx) => {
    if (!ctx.signal?.aborted) await ensure(ctx.cwd);
  });
  pi.on("session_shutdown", async () => {
    stopped = true;
    if (!shared) return;
    await pending?.catch(() => {});
    await release(lease);
    lease = undefined;
  });
  pi.on("tool_call", async (event, ctx) => {
    if (!isMcpTool(event.toolName)) return;
    if (!dedicated) {
      const selected = lease;
      if (!ctx.signal?.aborted) await ensure(ctx.cwd);
      if (stopped || ctx.signal?.aborted) return { block: true, reason: "MCP call cancelled before dispatch." };
      // Pi has already captured the old tool definition; re-registration cannot redirect this call.
      if (!selected || lease !== selected) return { block: true, reason: "MCP connection replaced before dispatch; this call was not sent. Use a new call." };
      calls.set(event.input, selected);
    }
    const host = ctx.sessionManager.getSessionId();
    const project = event.toolName.startsWith(mcpTool("project_")) || event.toolName === mcpTool("impact_status");
    (event.input as Record<string, unknown>).contextSessionId = project ? host : resumed.get(host) ?? host;
  });
  pi.on("tool_result", async (event, ctx) => {
    const selected = calls.get(event.input);
    calls.delete(event.input);
    // Pi wraps MCP replies in a structured envelope. A host error without one cannot establish
    // whether the operation ran. Repair the lease, never submit the same call again.
    if (selected && event.isError && event.structuredContent === undefined) {
      if (!ctx.signal?.aborted) await ensure(ctx.cwd).catch(() => {});
      return { content: [{ type: "text", text: "MCP call outcome is unknown. Do not repeat it without checking whether it took effect." }] };
    }
    if (event.toolName !== mcpTool("session_resume") || event.isError) return;
    const value = event.structuredContent as { structuredContent?: { ok?: boolean } } | undefined;
    if (value?.structuredContent?.ok) resumed.set(ctx.sessionManager.getSessionId(), String(event.input.sessionId));
  });
}
