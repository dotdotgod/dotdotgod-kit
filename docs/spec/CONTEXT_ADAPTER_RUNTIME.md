# Context Adapter Runtime

## Project Workflow Boundaries

`project_load` requires a bounded documentation tree; semantic query is optional. Missing runtime returns `query: null`, `EMBEDDING_RUNTIME_MISSING`, and a confirmation-gated install offer; other query failures return `QUERY_UNAVAILABLE`. Load never auto-installs, degrades to map-only on refusal, and never gates shell/write tools (Pi's pending-only lifecycle stays separate). Standalone query fails visibly.

`project_impact` accepts 1–20 paths and returns compact evidence, checked paths, and `impactStatus`. Session-bound callers (`DOTDOTGOD_SESSION_ID`, `contextSessionId`, or `session_resume`) clear unchanged pending revisions in `.dotdotgod/context/impact.sqlite` on success and retain them on failure (`sessionBound: true`, no `guidance`). Unbound stdio MCP callers receive `sessionBound: false` with single-line static `guidance` (`<= 120` chars) on both `impact_status` and `project_impact.impactStatus` without opening or creating `impact.sqlite`. Pending impact is advisory across all adapters and never blocks tools; see [ADVISORY_IMPACT.md](ADVISORY_IMPACT.md).

`project_initialize` preserves existing initializer behavior and files.

## Packaged Adapter Runtime

`@dotdotgod/cli` owns context services, stdio MCP, and hook dispatch. Claude Code, Codex, and Antigravity point at `dotdotgod mcp` and `dotdotgod hook <host> <event>` through the installed binding. OpenCode and Hermes use thin host-native files without independent CLI or MCP bundles. Pi resolves the CLI bin export from its runtime dependency and invokes it with `mcp`. See [adapter install and runtime binding](cli/ADAPTER.md). Optional embeddings may degrade focused enrichment, never mandatory map Load; errors omit paths/stacks.

## Hook Routing

Claude Code, Codex, and Antigravity hooks persist advisory state in `.dotdotgod/context/impact.sqlite` v3 and ignore legacy `.dotdotgod/context/runtime/*.json`. Hooks activate only for initialized projects (`dotdotgod.config.json` regular file or `.dotdotgod` directory), validate session IDs strictly (no `'default'` fallback), and fail open on invalid input or errors.

- Claude Code and Codex register `SessionStart` (optional project-memory guidance), `UserPromptSubmit` (read-only advisory while pending `count > 0`), and `PostToolUse` (marks edits excluding `<docRoot>/(plan|archive)` and build/cache dirs with one `0 -> >0` transition notice; clears requested paths via `clearPaths` on successful allowlisted `project_impact` and retains pending on failure). `PreToolUse` is removed from `hooks.json` and returns `{}`.
- Antigravity registers only `PostToolUse` and `PreInvocation` (`claimUnnotified` one-time advisory and read-only `/plan` sync); see [ANTIGRAVITY_ADAPTER.md](ANTIGRAVITY_ADAPTER.md).

Hooks neither transform calls, deny tools, nor auto-retry; coverage is limited to tested interception points.

## Traceability



<!-- dotdotgod:traceability-links:start version=1 source=json-dotdotgod -->
<!-- generated: do not edit manually -->

### Traceability Links

- Implemented by:
  - [packages/pi/extensions/context-tools/index.ts](../../packages/pi/extensions/context-tools/index.ts)
  - [packages/cli/src/adapters/hosts/claude-code.mjs](../../packages/cli/src/adapters/hosts/claude-code.mjs)
  - [packages/cli/assets/adapters/codex/plugin.json](../../packages/cli/assets/adapters/codex/plugin.json)
  - [packages/cli/assets/adapters/antigravity/plugin.json](../../packages/cli/assets/adapters/antigravity/plugin.json)
  - [packages/cli/src/context/hooks.mjs](../../packages/cli/src/context/hooks.mjs)
  - [packages/cli/src/context/hooks-antigravity.mjs](../../packages/cli/src/context/hooks-antigravity.mjs)
  - [packages/cli/bin/dotdotgod.mjs](../../packages/cli/bin/dotdotgod.mjs)
  - [packages/cli/assets/adapters/opencode/src/mcp.mjs](../../packages/cli/assets/adapters/opencode/src/mcp.mjs)
  - [packages/cli/src/context/hook-state.mjs](../../packages/cli/src/context/hook-state.mjs)
  - [packages/cli/src/adapters/hosts/codex.mjs](../../packages/cli/src/adapters/hosts/codex.mjs)
  - [packages/cli/assets/adapters/codex/hooks.json](../../packages/cli/assets/adapters/codex/hooks.json)
  - [packages/cli/src/adapters/hosts/antigravity.mjs](../../packages/cli/src/adapters/hosts/antigravity.mjs)
  - [packages/cli/assets/adapters/antigravity/hooks.json](../../packages/cli/assets/adapters/antigravity/hooks.json)
  - [packages/cli/src/primitives.mjs](../../packages/cli/src/primitives.mjs)
  - [packages/cli/src/context/server.mjs](../../packages/cli/src/context/server.mjs)
- Verified by:
  - [packages/cli/test/adapters/runtime-smoke.test.mjs](../../packages/cli/test/adapters/runtime-smoke.test.mjs)
  - [packages/cli/test/context/hooks.test.mjs](../../packages/cli/test/context/hooks.test.mjs)
  - [packages/cli/test/context/hooks-antigravity.test.mjs](../../packages/cli/test/context/hooks-antigravity.test.mjs)
  - [docs/test/CONTEXT_EXECUTION.md](../test/CONTEXT_EXECUTION.md)
  - [docs/test/manual-smoke/CROSS_AGENT_ADAPTERS.md](../test/manual-smoke/CROSS_AGENT_ADAPTERS.md)
  - [packages/cli/test/adapters/opencode-plugin.test.mjs](../../packages/cli/test/adapters/opencode-plugin.test.mjs)
  - [packages/cli/test/adapters/packaging-contract.test.mjs](../../packages/cli/test/adapters/packaging-contract.test.mjs)
  - [packages/cli/test/adapters/installer-lifecycle.test.mjs](../../packages/cli/test/adapters/installer-lifecycle.test.mjs)
- Related docs:
  - [docs/arch/CONTEXT_EXECUTION_ARCHITECTURE.md](../arch/CONTEXT_EXECUTION_ARCHITECTURE.md)
  - [docs/arch/CROSS_AGENT_ARCHITECTURE.md](../arch/CROSS_AGENT_ARCHITECTURE.md)
  - [docs/spec/ANTIGRAVITY_ADAPTER.md](ANTIGRAVITY_ADAPTER.md)
  - [docs/spec/ADVISORY_IMPACT.md](ADVISORY_IMPACT.md)
  - [docs/spec/CONTEXT_EXECUTION.md](CONTEXT_EXECUTION.md)
- Design decisions:
  - [docs/arch/CROSS_AGENT_ARCHITECTURE.md](../arch/CROSS_AGENT_ARCHITECTURE.md)
- Contracts:
  - `CONTEXT-EXECUTION-ADAPTERS-001` — Adapters use shared MCP while retaining native host lifecycle (sections: 3, implementedBy: 8, verifiedBy: 8, relatedDocs: 1)

<!-- dotdotgod:traceability-links:end -->

```json dotdotgod
{"kind":"spec","implementedBy":["packages/pi/extensions/context-tools/index.ts","packages/cli/src/adapters/hosts/claude-code.mjs","packages/cli/assets/adapters/codex/plugin.json","packages/cli/assets/adapters/antigravity/plugin.json","packages/cli/src/context/hooks.mjs","packages/cli/src/context/hooks-antigravity.mjs","packages/cli/bin/dotdotgod.mjs","packages/cli/assets/adapters/opencode/src/mcp.mjs","packages/cli/src/context/hook-state.mjs","packages/cli/src/adapters/hosts/codex.mjs","packages/cli/assets/adapters/codex/hooks.json","packages/cli/src/adapters/hosts/antigravity.mjs","packages/cli/assets/adapters/antigravity/hooks.json","packages/cli/src/primitives.mjs","packages/cli/src/context/server.mjs"],"verifiedBy":["packages/cli/test/adapters/runtime-smoke.test.mjs","packages/cli/test/context/hooks.test.mjs","packages/cli/test/context/hooks-antigravity.test.mjs","docs/test/CONTEXT_EXECUTION.md","docs/test/manual-smoke/CROSS_AGENT_ADAPTERS.md","packages/cli/test/adapters/opencode-plugin.test.mjs","packages/cli/test/adapters/packaging-contract.test.mjs","packages/cli/test/adapters/installer-lifecycle.test.mjs"],"contracts":[{"id":"CONTEXT-EXECUTION-ADAPTERS-001","title":"Adapters use shared MCP while retaining native host lifecycle","sections":["Project Workflow Boundaries","Packaged Adapter Runtime","Hook Routing"],"implementedBy":["packages/pi/extensions/context-tools/index.ts","packages/cli/src/adapters/hosts/claude-code.mjs","packages/cli/assets/adapters/codex/plugin.json","packages/cli/assets/adapters/antigravity/plugin.json","packages/cli/src/context/hooks.mjs","packages/cli/src/context/hooks-antigravity.mjs","packages/cli/bin/dotdotgod.mjs","packages/cli/assets/adapters/opencode/src/mcp.mjs"],"verifiedBy":["packages/cli/test/adapters/runtime-smoke.test.mjs","packages/cli/test/context/hooks.test.mjs","packages/cli/test/context/hooks-antigravity.test.mjs","docs/test/CONTEXT_EXECUTION.md","docs/test/manual-smoke/CROSS_AGENT_ADAPTERS.md","packages/cli/test/adapters/opencode-plugin.test.mjs","packages/cli/test/adapters/packaging-contract.test.mjs","packages/cli/test/adapters/installer-lifecycle.test.mjs"],"relatedDocs":["docs/arch/CROSS_AGENT_ARCHITECTURE.md"]}],"relatedDocs":["docs/arch/CONTEXT_EXECUTION_ARCHITECTURE.md","docs/arch/CROSS_AGENT_ARCHITECTURE.md","docs/spec/ANTIGRAVITY_ADAPTER.md","docs/spec/ADVISORY_IMPACT.md","docs/spec/CONTEXT_EXECUTION.md"],"designDecisions":["docs/arch/CROSS_AGENT_ARCHITECTURE.md"]}
```
