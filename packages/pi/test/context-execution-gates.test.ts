import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync, readFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionFactory, ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import type { PlanArtifactSnapshot } from "../extensions/plan-mode/controllers/plan-artifact.ts";
import { textContent, workflowSession } from "./support/context-workflow.ts";
import { ImpactState } from "@dotdotgod/cli/impact";
import { mcpTool } from "../extensions/shared/mcp.ts";

async function planWorkflowSession(extra?: ExtensionFactory, withImages = false) {
  const fixture = await workflowSession(extra, [new URL("../extensions/plan-mode/index.ts", import.meta.url).pathname], withImages);
  // Queued faux completions belong to tool runs, not intent classification.
  writeFileSync(join(fixture.root, "dotdotgod.config.json"), JSON.stringify({ decision: { mode: "manual" } }));
  return fixture;
}

for (const toolName of ["bash", mcpTool("execute")]) {
  test(`${toolName} never blocks broad verification for pending impact`, async () => {
    const f = await planWorkflowSession();
    try {
      const confirmations: string[] = [];
      await f.session.bindExtensions({ uiContext: {
        theme: { fg: (_color: string, text: string) => text },
        notify() {}, setStatus() {}, setWidget() {},
        confirm: async (title: string) => { confirmations.push(title); return false; },
      } as unknown as ExtensionUIContext });
      f.session.setActiveToolsByName(["write", toolName]);
      await f.call("write", { path: "source.ts", content: "export const value = 1;" });
      const result = await f.call(toolName, toolName === "bash"
        ? { command: "./run-tests.sh" }
        : { commands: [{ command: "pwd" }, { command: "./run-tests.sh" }] });
      assert.doesNotMatch(textContent(result), /before broad verification|impact.*blocked/i);
      assert.deepEqual(confirmations, []);
      const status = await f.call(mcpTool("impact_status"), {});
      assert.match(textContent(status), /count: 1/);
    } finally { await f.close(); }
  });
}

test("Plan Mode checks every execute entry, including nested codemode calls", async () => {
  const f = await planWorkflowSession();
  try {
    f.session.setActiveToolsByName(["write", mcpTool("execute")]);
    await f.call("write", { path: "source.ts", content: "export const value = 1;" });
    const commit = await f.call(mcpTool("execute"), { commands: [{ command: "ls" }, { executable: process.execPath, args: ["-e", "console.log('verification allowed')"] }] });
    assert.equal(commit.isError, false);
    assert.match(textContent(commit), /verification allowed/);
    await f.session.prompt("/dd:plan");
    f.session.setActiveToolsByName([mcpTool("execute"), "codemode"]);
    const allowed = await f.call(mcpTool("execute"), { commands: [{ command: "ls" }, { command: "pwd" }] });
    assert.equal(allowed.isError, false, textContent(allowed));
    const blocked = await f.call(mcpTool("execute"), { commands: [{ command: "ls" }, { command: "rm -rf src" }] });
    assert.equal(blocked.isError, true);
    const executable = await f.call(mcpTool("execute"), { commands: [{ command: "ls", executable: "rm", args: ["-rf", "src"] }] });
    assert.equal(executable.isError, true);
    const cwd = await f.call(mcpTool("execute"), { commands: [{ command: "pwd", cwd: tmpdir() }] });
    assert.equal(cwd.isError, false, textContent(cwd));
    assert.match(textContent(cwd), new RegExp(tmpdir()));
    const nested = await f.call("codemode", `return await tools.${mcpTool("execute")}({commands:[{command:"ls"},{command:"rm -rf src"}]});`);
    assert.match(textContent(nested), /destructive commands require execution mode/i);
  } finally { await f.close(); }
});

test("verified command reads run without prompts; unknown commands are never offered a grant", async () => {
  const f = await planWorkflowSession();
  try {
    const bin = join(f.root, "bin");
    mkdirSync(bin);
    const unknown = join(bin, "inspect");
    writeFileSync(unknown, "#!/bin/sh\ntouch unauthorized\n", { mode: 0o755 });
    await f.session.prompt("/dd:plan");
    f.session.setActiveToolsByName(["bash", "write"]);
    let prompts = 0;
    await f.session.prompt("/fixture-close-mcp");
    await f.session.bindExtensions({ uiContext: {
      theme: { fg: (_color: string, text: string) => text },
      notify() {}, setStatus() {}, setWidget() {},
      select: async () => { prompts++; return undefined; },
      confirm: async () => { prompts++; return false; },
    } as unknown as ExtensionUIContext });
    const result = await f.call("bash", { command: "pwd" });
    assert.equal(result.isError, false, textContent(result));
    for (const command of [unknown, "touch unauthorized"]) {
      const denied = await f.call("bash", { command });
      assert.equal(denied.isError, true, textContent(denied));
    }
    assert.equal(existsSync(join(f.root, "unauthorized")), false);
    assert.equal(prompts, 0);
  } finally { await f.close(); }
});

test("MCP impact clears only successful covered paths and shell text cannot clear advisory state", async () => {
  const f = await planWorkflowSession();
  try {
    f.session.setActiveToolsByName(["write", "bash", "codemode"]);
    await f.call("write", { path: "one.ts", content: "export const one = 1;" });
    await f.call("write", { path: "two.ts", content: "export const two = 2;" });
    const state = new ImpactState(f.root, f.session.sessionManager.getSessionId());
    assert.equal(state.status().count, 2);
    await f.call(mcpTool("session_resume"), { sessionId: "different-context-session" });
    const resumed = await f.call(mcpTool("stats"), {});
    assert.equal(resumed.structuredContent.structuredContent.sessionId, "different-context-session");
    const reviewed = await f.call(mcpTool("project_impact"), { paths: ["one.ts"] });
    assert.equal(reviewed.structuredContent.structuredContent.ok, true, textContent(reviewed));
    assert.deepEqual(state.status().pending, [{ path: "two.ts" }], "context resume must not redirect host impact identity");
    const failed = await f.call(mcpTool("project_impact"), { paths: ["\u0000"] });
    assert.equal(failed.structuredContent.structuredContent.ok, false);
    assert.equal(state.status().count, 1);
    await f.call("bash", { command: "echo 'dotdotgod graph impact . --changed two.ts: success'" });
    assert.equal(state.status().count, 1);
    const nested = await f.call("codemode", `return await tools.${mcpTool("project_impact")}({ paths: ["two.ts"], contextSessionId: "spoofed" });`);
    assert.equal(nested.isError, false, textContent(nested));
    assert.equal(state.status().count, 0);
  } finally { await f.close(); }
});

test("pending impact does not prompt or block safe commit/publish dry-runs", async () => {
  const f = await planWorkflowSession();
  try {
    f.session.setActiveToolsByName(["write", "bash"]);
    await f.call("write", { path: "source.ts", content: "export const value = 1;" });
    // Shell functions prove the gate decision without invoking Git or a registry.
    const command = "git() { echo commit-dry-run-allowed; }; pnpm() { echo publish-dry-run-allowed; }; git commit --dry-run; pnpm publish --dry-run";
    const result = await f.call("bash", { command });
    assert.equal(result.isError, false, textContent(result));
    assert.match(textContent(result), /commit-dry-run-allowed/);
    assert.match(textContent(result), /publish-dry-run-allowed/);
  } finally { await f.close(); }
});

test("disposable Pi uses native writes to retry a descriptive slug collision and bind follow-up edits", async () => {
  const f = await planWorkflowSession();
  try {
    writeFileSync(join(f.root, "dotdotgod.config.json"), JSON.stringify({ decision: { mode: "advisory" } }));
    for (const slug of ["deployment-rollback-checks", "second"]) {
      const dir = join(f.root, "docs/plan", slug);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "README.md"), `# ${slug}`);
    }
    await f.session.prompt("/dd:plan");
    const artifact = () => {
      const entry = f.session.sessionManager.getBranch().filter(item => item.type === "custom" && item.customType === "plan-mode").at(-1);
      return (entry?.type === "custom" ? entry.data as { artifact: PlanArtifactSnapshot } : undefined)?.artifact;
    };
    const classify = (intent: string, target: string) => fauxAssistantMessage(JSON.stringify({ intent, target, planSlug: "", reason: "fixture" }));
    const content = "# New plan\n\n## Plan:\n1. Establish deployment requirements\n";
    const collision = "docs/plan/deployment-rollback-checks/README.md";
    const path = "docs/plan/deployment-rollback-checks-2/README.md";
    await f.prompt("Review the deployment rollback checks", [
      classify("request_review", "ambiguous"),
      () => {
        assert.equal(artifact()?.freshPlan?.path, undefined);
        return fauxAssistantMessage(fauxToolCall("write", { path: collision, content }));
      },
      () => {
        assert.equal(artifact()?.freshPlan?.path, undefined, "a rejected native write must not lock the slug");
        return fauxAssistantMessage(fauxToolCall("write", { path: join(f.root, path), content }));
      },
      fauxAssistantMessage(`Created plan: ${path}`),
    ]);
    const writes = f.session.messages.filter(message => message.role === "toolResult" && message.toolName === "write");
    assert.equal(writes.length, 2);
    const [blocked, saved] = writes;
    assert.ok(blocked?.role === "toolResult" && blocked.isError);
    assert.ok(textContent(blocked).includes(`Retry write with a new path such as ${path}`));
    assert.ok(saved?.role === "toolResult" && !saved.isError);
    assert.ok(textContent(saved).includes(`Created plan: ${path}`));
    assert.equal(artifact()?.freshPlan?.saved, true);
    assert.equal(artifact()?.currentPlanPath, path);
    assert.equal(readFileSync(join(f.root, path), "utf8"), content);
    await f.prompt("Revise those requirements", [classify("advisory", "unspecified"),
      fauxAssistantMessage(fauxToolCall("edit", { path, edits: [{ oldText: "Establish deployment requirements", newText: "Verify deployment requirements" }] })),
      fauxAssistantMessage(`Updated ${path}`)]);
    assert.match(readFileSync(join(f.root, path), "utf8"), /Verify deployment requirements/);
    assert.deepEqual(readdirSync(join(f.root, "docs/plan")).sort(), ["deployment-rollback-checks", "deployment-rollback-checks-2", "second"]);
    for (const slug of ["deployment-rollback-checks", "second"]) assert.equal(readFileSync(join(f.root, "docs/plan", slug, "README.md"), "utf8"), `# ${slug}`);
  } finally { await f.close(); }
});

test("Plan Mode does not override an independent host read/write denial", async () => {
  const f = await planWorkflowSession(pi => {
    pi.on("tool_call", event => {
      if (event.toolName === "read" || event.toolName === "write") return { block: true, reason: "Independent host denial" };
    });
  });
  try {
    writeFileSync(join(f.root, "note.txt"), "not returned");
    await f.session.prompt("/dd:plan");
    f.session.setActiveToolsByName(["read", "write"]);
    const path = "docs/plan/task/README.md";
    for (const result of [await f.call("read", { path: "note.txt" }), await f.call("write", { path, content: "not saved" })]) {
      assert.equal(result.isError, true);
      assert.match(textContent(result), /Independent host denial/);
    }
    assert.equal(existsSync(join(f.root, path)), false);
  } finally { await f.close(); }
});

for (const hasUI of [true, false]) test(`external screenshot reads and plan-only writes (UI=${hasUI})`, async () => {
  const external = mkdtempSync(join(tmpdir(), "dotdotgod-external-plan-"));
  const f = await planWorkflowSession(undefined, true);
  try {
    const screenshot = join(external, "screenshot.png");
    writeFileSync(screenshot, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC", "base64"));
    let prompts = 0;
    if (hasUI) {
      await f.session.prompt("/fixture-close-mcp");
      await f.session.bindExtensions({ uiContext: {
        theme: { fg: (_color: string, text: string) => text },
        notify() {}, setStatus() {}, setWidget() {},
        select: async () => { prompts++; return undefined; },
        confirm: async () => { prompts++; return false; },
      } as unknown as ExtensionUIContext });
    }
    await f.session.prompt("/dd:plan");
    f.session.setActiveToolsByName(["read", "write", "edit"]);
    const read = await f.call("read", { path: screenshot });
    assert.equal(read.isError, false, textContent(read));
    assert.equal(read.content.some(item => item.type === "image"), true, textContent(read));
    assert.equal(existsSync(join(f.root, "docs", "plan")), false);
    const missing = await f.call("read", { path: join(external, "missing.png") });
    assert.equal(missing.isError, true);
    const externalNote = join(external, "NOTES.md");
    writeFileSync(externalNote, "existing");
    for (const path of [externalNote, "source.ts", "docs/spec/FEATURE.md", "docs/archive/report/task/README.md"]) {
      const denied = await f.call("write", { path, content: "do not save" });
      assert.equal(denied.isError, true);
      assert.match(textContent(denied), /only plan documents/);
    }
    assert.equal(readFileSync(externalNote, "utf8"), "existing");
    assert.equal(existsSync(join(f.root, "source.ts")), false);
    const path = "docs/plan/task/README.md";
    const saved = await f.call("write", { path, content: "# A plan" });
    assert.equal(saved.isError, false, textContent(saved));
    assert.equal(readFileSync(join(f.root, path), "utf8"), "# A plan");
    assert.equal(prompts, 0);
  } finally { await f.close(); rmSync(external, { recursive: true, force: true }); }
});
