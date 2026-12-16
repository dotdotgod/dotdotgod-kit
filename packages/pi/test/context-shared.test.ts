import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { setImmediate as nextTick } from "node:timers/promises";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import contextTools from "../extensions/context-tools/index.ts";
import { mcpTool } from "../extensions/shared/mcp.ts";

type Attach = NonNullable<Parameters<typeof contextTools>[1]>;
type Config = Parameters<ExtensionAPI["registerMcpServer"]>[1];
const unsupported = !["darwin", "linux", "win32"].includes(process.platform);
const unavailable = () => Object.assign(new Error("unavailable"), { code: "DDG_UNAVAILABLE" });

function host(t: TestContext, attach: Attach, enabled?: "0" | "1", rejectRegistration = false) {
  const original = process.env.DOTDOTGOD_SHARED_MCP;
  if (enabled === undefined) delete process.env.DOTDOTGOD_SHARED_MCP;
  else process.env.DOTDOTGOD_SHARED_MCP = enabled;
  const registrations: Config[] = [];
  const tool = () => ({ name: mcpTool("project_impact"), exposure: "direct", parameters: {} });
  let catalog = [tool()];
  let autoDiscover = true;
  const handlers = new Map<string, (event: any, ctx: any) => any>();
  const ctx = { cwd: "/fixture", sessionManager: { getSessionId: () => "host" }, signal: undefined as AbortSignal | undefined };
  try {
    contextTools({
      registerMcpServer(name: string, config: Config) {
        assert.equal(name, "dotdotgod_context");
        if (rejectRegistration) throw new Error("registration refused");
        registrations.push(config);
        if (autoDiscover) catalog = [tool()];
      },
      getAllTools: () => catalog,
      on(name: string, handler: (event: any, ctx: any) => any) { handlers.set(name, handler); },
    } as unknown as ExtensionAPI, attach);
  } finally {
    if (original === undefined) delete process.env.DOTDOTGOD_SHARED_MCP;
    else process.env.DOTDOTGOD_SHARED_MCP = original;
  }
  const emit = (name: string, event = {}) => handlers.get(name)!(event, ctx);
  t.after(() => emit("session_shutdown"));
  return {
    ctx, registrations, emit,
    pauseDiscovery() { autoDiscover = false; },
    hideCatalog() { catalog = catalog.map(entry => ({ ...entry, exposure: "hidden" })); },
    publishCatalog() { catalog = [tool()]; },
  };
}

function fixture(port: number, credential: string) {
  let alive = true;
  let releases = 0;
  return {
    lease: { url: `http://127.0.0.1:${port}/mcp`, headers: { Authorization: `Bearer ${credential}` },
      alive: async () => alive, release: async () => { releases++; } },
    crash() { alive = false; },
    get releases() { return releases; },
  };
}

const execute = () => ({ toolName: mcpTool("execute"), input: {} });

test("unset and legacy =1 select shared MCP only on supported platforms", async t => {
  for (const setting of [undefined, "1"] as const) {
    const entry = fixture(1000, "token");
    let attached = false;
    const f = host(t, async root => {
      assert.equal(root, "/fixture");
      attached = true;
      return entry.lease;
    }, setting);
    await f.emit("session_start");
    assert.equal(attached, !unsupported);
    const config = f.registrations.at(-1)!;
    if (unsupported) assert.ok("command" in config);
    else {
      assert.ok("url" in config);
      assert.equal(config.url, entry.lease.url);
    }
  }
});

test("opt-out registers root-bound stdio without attaching", async t => {
  const f = host(t, async () => assert.fail("unexpected attach"), "0");
  await f.emit("session_start");
  assert.deepEqual(f.registrations.at(-1)?.toolExposure, { project_impact: "direct", impact_status: "direct" });
  assert.equal(f.registrations.at(-1)?.exposure, "codemode");
  assert.deepEqual((f.registrations.at(-1) as { env?: object }).env, { DOTDOTGOD_PROJECT_ROOT: f.ctx.cwd });
});

test("only DDG_UNAVAILABLE selects stdio, before dispatch", { skip: unsupported }, async t => {
  const f = host(t, async () => { throw unavailable(); });
  await f.emit("session_start");
  assert.ok("command" in f.registrations[0]!);
  assert.equal(await f.emit("tool_call", execute()), undefined);
  const denied = host(t, async () => { throw new Error("permission denied"); });
  await assert.rejects(denied.emit("session_start"), /permission denied/);
  assert.equal(denied.registrations.length, 0);

  const old = fixture(1000, "first");
  const recovering = host(t, async () => {
    if (await old.lease.alive()) return old.lease;
    throw unavailable();
  });
  await recovering.emit("session_start");
  old.crash();
  assert.match((await recovering.emit("tool_call", execute())).reason, /not sent/);
  assert.ok("command" in recovering.registrations.at(-1)!);
  assert.equal(old.releases, 1);
  assert.equal(await recovering.emit("tool_call", execute()), undefined);
});

test("lost lease coalesces recovery and blocks calls bound to the old registration", { skip: unsupported }, async t => {
  const old = fixture(1000, "first");
  const fresh = fixture(1001, "second");
  let attempts = 0;
  const f = host(t, async () => (++attempts === 1 ? old : fresh).lease);
  await f.emit("session_start");
  old.crash();
  const results = await Promise.all([f.emit("tool_call", execute()), f.emit("tool_call", execute())]);
  for (const result of results) assert.match(result.reason, /not sent/);
  assert.equal(attempts, 2);
  assert.equal(old.releases, 1);
  assert.deepEqual(f.registrations.map(config => "url" in config && [config.url, config.headers]), [
    [old.lease.url, old.lease.headers], [fresh.lease.url, fresh.lease.headers],
  ]);
  const resume = { toolName: mcpTool("session_resume"), input: { sessionId: "saved" } };
  await f.emit("tool_call", resume);
  await f.emit("tool_result", { ...resume, structuredContent: { structuredContent: { ok: true } } });
  const call = execute();
  assert.equal(await f.emit("tool_call", call), undefined);
  assert.deepEqual(call.input, { contextSessionId: "saved" });
  const project = { toolName: mcpTool("project_impact"), input: {} };
  await f.emit("tool_call", project);
  assert.deepEqual(project.input, { contextSessionId: "host" });
});

test("crash or cancellation after dispatch reports unknown without replay; next call can proceed", { skip: unsupported }, async t => {
  for (const cancelled of [false, true]) {
    const old = fixture(1000, "first");
    const next = fixture(1001, "second");
    let attempts = 0;
    const f = host(t, async () => (++attempts === 1 ? old : next).lease);
    await f.emit("session_start");
    const call = execute();
    await f.emit("tool_call", call);
    assert.equal((call.input as Record<string, unknown>).contextSessionId, "host");
    assert.equal(await f.emit("tool_result", { ...call, isError: true, structuredContent: { isError: true } }), undefined);
    await f.emit("tool_call", call);
    old.crash();
    if (cancelled) f.ctx.signal = AbortSignal.abort();
    const result = await f.emit("tool_result", { ...call, isError: true });
    assert.match(result.content[0].text, /outcome is unknown/);
    assert.equal(attempts, cancelled ? 1 : 2);
    f.ctx.signal = undefined;
    await f.emit("before_agent_start");
    assert.equal(attempts, 2);
    assert.equal(await f.emit("tool_call", execute()), undefined);
  }
});

test("post-crash result waits for a fresh visible catalog, not stale or hidden tools", { skip: unsupported }, async t => {
  const old = fixture(1000, "first");
  const fresh = fixture(1001, "second");
  let attempts = 0;
  const f = host(t, async () => (++attempts === 1 ? old : fresh).lease);
  await f.emit("session_start");
  const call = execute();
  await f.emit("tool_call", call);
  old.crash();
  f.pauseDiscovery();
  let returned = false;
  const result = f.emit("tool_result", { ...call, isError: true }).then((value: any) => {
    returned = true;
    return value;
  });
  await nextTick();
  assert.equal(f.registrations.length, 2);
  assert.equal(returned, false, "stale visible catalog is not readiness");
  f.hideCatalog();
  await nextTick();
  assert.equal(returned, false, "hidden catalog is not readiness");
  f.publishCatalog();
  assert.match((await result).content[0].text, /outcome is unknown/);
  assert.equal(await f.emit("tool_call", { toolName: mcpTool("stats"), input: {} }), undefined);
  assert.equal(attempts, 2);
});

test("reload releases a pending attachment; failed registration also releases", { skip: unsupported }, async t => {
  const old = fixture(1000, "first");
  const fresh = fixture(1000, "second");
  let attachOld!: (lease: Awaited<ReturnType<Attach>>) => void;
  const attaching = new Promise<Awaited<ReturnType<Attach>>>(resolve => { attachOld = resolve; });
  let signalStarted!: () => void;
  const started = new Promise<void>(resolve => { signalStarted = resolve; });
  const f = host(t, () => { signalStarted(); return attaching; });
  const start = f.emit("session_start");
  await started;
  const shutdown = f.emit("session_shutdown", { reason: "reload" });
  attachOld(old.lease);
  await Promise.all([start, shutdown]);
  assert.equal(old.releases, 1);
  assert.equal(f.registrations.length, 0);
  const restarted = host(t, async () => fresh.lease);
  await restarted.emit("session_start", { reason: "reload" });
  assert.ok("headers" in restarted.registrations[0]!);
  assert.deepEqual(restarted.registrations[0].headers, fresh.lease.headers);
  const rejected = fixture(1000, "third");
  const failing = host(t, async () => rejected.lease, "1", true);
  await assert.rejects(failing.emit("session_start"), /registration refused/);
  assert.equal(rejected.releases, 1);
});
