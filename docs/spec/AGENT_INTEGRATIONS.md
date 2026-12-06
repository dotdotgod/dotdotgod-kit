# Native Agent Integrations

## Supported Agent Families

### Pi

Current first-class support.

- Package entrypoint: `pi install npm:@dotdotgod/pi`; the `package.json#pi` manifest declares skills and extensions, and `@dotdotgod/cli` is the sole runtime dependency.
- Initialization: `project-initializer` skill; `dotdotgod adapter install pi --with-skills` adds only the two optional skills, not the Pi adapter.
- Runtime workflow: `plan-mode`, `load-project`, and `project-memory` extensions.
- Commands and tools: `/dd:plan`, `/dd:load`, `project_memory_load` (active while unloaded in initialized repositories), `/impact-check`, and host-managed shared MCP tools without forwarding aliases. Pi retains plan/UI integration; pending impact is advisory and never blocks commands.

### OpenCode

The CLI-installed V2 plugin registers three commands, four skills, and shared MCP. Native plan automatically saves project plans; observed edits create advisory impact records without blocking tools. No `dd:plan` or `OPENCODE.md` is added. See [versioned contract](OPENCODE_ADAPTER.md).

### Claude Code

Current adapter support.

- Package entrypoint: Claude Code plugin manifest under `.claude-plugin/plugin.json`.
- Skills and commands: `project-initializer` (`/dd:init`), `project-load` (`/dd:load`), `doc-first-planning` (`/dd:plan`), and `impact-review` (`/dd:impact`).
- Shared CLI-backed local stdio MCP tools for generic execution/retrieval and project load/impact/initialize operations.
- Non-blocking lifecycle hooks (`SessionStart`, `UserPromptSubmit`, `PostToolUse`) backed by `.dotdotgod/context/impact.sqlite` v3 for load completion and advisory impact; no `PreToolUse` blocking gate.
- `CLAUDE.md` remains a thin project entrypoint that imports or points to `AGENTS.md`.

### Codex

Current adapter support.

- Package entrypoint: Codex plugin manifest under `.codex-plugin/plugin.json`.
- Skills: `project-initializer`, `project-load`, `doc-first-planning`, and `impact-review`; `dd:init`/`dd:load`/`dd:plan`/`dd:impact` act as trigger phrases.
- Shared CLI-backed local stdio MCP tools and non-blocking lifecycle hooks (`SessionStart`, `UserPromptSubmit`, `PostToolUse`), subject to Codex enablement/trust review, for optional Load advice and advisory impact reminders/clearance; no `PreToolUse` blocking gate.
- Codex reads `AGENTS.md` primarily; `CODEX.md` remains a thin entrypoint pointing to `AGENTS.md`.

### Antigravity

Native plugin for Antigravity CLI, App, and IDE; see [ANTIGRAVITY_ADAPTER.md](ANTIGRAVITY_ADAPTER.md).

- CLI-installed plugin with scoped rules and native MCP/hook registration. See the [Antigravity adapter](ANTIGRAVITY_ADAPTER.md) and [hooks](ANTIGRAVITY_HOOKS.md).
- Non-blocking advisory impact via `.dotdotgod/context/impact.sqlite` v3 (`claimUnnotified` one-time `PreInvocation` notice, `PostToolUse` `clearPaths` on successful `project_impact`).
- Option C-2 native `/plan` integration: read-only observation of `implementation_plan.md` triggers a one-time save advisory with zero hook workspace writes; `AGENTS.md` remains canonical (no `ANTIGRAVITY.md`/`GEMINI.md`).

### Hermes

Native CLI and messaging-gateway adapter without Plan Mode; see [HERMES_ADAPTER.md](HERMES_ADAPTER.md).

- CLI-installed native plugin with `plugin.yaml`, three registered canonical skills (`project-initializer`, `project-load`, `impact-review`), and 20 native tools.
- Per-session adapter-owned stdio MCP client/server routing, operator-controlled root labels, optional load guidance and explicit map/query loading, reference expansion, and Path 1 advisory impact via `post_tool_call` and `impact.sqlite` v3 (zero blocking gates).
- Native Hermes `delegate_task`, no planning wizard/compaction, canonical `AGENTS.md`.

## Traceability



<!-- dotdotgod:traceability-links:start version=1 source=json-dotdotgod -->
<!-- generated: do not edit manually -->

### Traceability Links

- Implemented by:
  - [packages/pi/extensions/project-memory/index.ts](../../packages/pi/extensions/project-memory/index.ts)
  - [packages/cli/src/adapters/hosts/claude-code.mjs](../../packages/cli/src/adapters/hosts/claude-code.mjs)
  - [packages/cli/src/adapters/hosts/codex.mjs](../../packages/cli/src/adapters/hosts/codex.mjs)
  - [packages/cli/src/adapters/hosts/antigravity.mjs](../../packages/cli/src/adapters/hosts/antigravity.mjs)
- Verified by:
  - [docs/test/manual-smoke/CROSS_AGENT_ADAPTERS.md](../test/manual-smoke/CROSS_AGENT_ADAPTERS.md)
  - [packages/pi/test/project-memory-extension.test.ts](../../packages/pi/test/project-memory-extension.test.ts)
  - [packages/cli/test/adapters/antigravity-resources.test.mjs](../../packages/cli/test/adapters/antigravity-resources.test.mjs)
  - [packages/cli/test/context/hooks-antigravity.test.mjs](../../packages/cli/test/context/hooks-antigravity.test.mjs)
- Related docs:
  - [docs/spec/CROSS_AGENT_SUPPORT.md](CROSS_AGENT_SUPPORT.md)
  - [docs/spec/OPENCODE_ADAPTER.md](OPENCODE_ADAPTER.md)
  - [docs/spec/HERMES_ADAPTER.md](HERMES_ADAPTER.md)
- Design decisions:
  - [docs/arch/CROSS_AGENT_ARCHITECTURE.md](../arch/CROSS_AGENT_ARCHITECTURE.md)
- Contracts:
  - `CROSS-AGENT-PI-001` — Pi adapter provides first-class package, skills, extensions, commands, and tools (sections: 1, implementedBy: 3, verifiedBy: 2, relatedDocs: 1, designDecisions: 1)
  - `CROSS-AGENT-CLAUDE-001` — Claude Code adapter provides plugin commands, skills, hooks guidance, and thin CLAUDE.md routing (sections: 1, implementedBy: 1, verifiedBy: 1, designDecisions: 1)
  - `CROSS-AGENT-CODEX-001` — Codex adapter provides skills, trigger phrases, hooks guidance, and CODEX.md routing (sections: 1, implementedBy: 6, verifiedBy: 1, designDecisions: 1)
  - `CROSS-AGENT-ANTIGRAVITY-001` — Antigravity adapter provides native plugin manifest, MCP, scoped rules, advisory hooks, and Option C-2 plan sync (sections: 1, implementedBy: 4, verifiedBy: 2, relatedDocs: 1, designDecisions: 1)

<!-- dotdotgod:traceability-links:end -->

```json dotdotgod
{"kind":"spec","implementedBy":["packages/pi/extensions/project-memory/index.ts","packages/cli/src/adapters/hosts/claude-code.mjs","packages/cli/src/adapters/hosts/codex.mjs","packages/cli/src/adapters/hosts/antigravity.mjs"],"verifiedBy":["docs/test/manual-smoke/CROSS_AGENT_ADAPTERS.md","packages/pi/test/project-memory-extension.test.ts","packages/cli/test/adapters/antigravity-resources.test.mjs","packages/cli/test/context/hooks-antigravity.test.mjs"],"contracts":[{"id":"CROSS-AGENT-PI-001","title":"Pi adapter provides first-class package, skills, extensions, commands, and tools","sections":["Pi"],"implementedBy":["packages/pi/package.json","packages/pi/README.md","packages/pi/extensions/project-memory/index.ts"],"verifiedBy":["docs/test/manual-smoke/CROSS_AGENT_ADAPTERS.md","packages/pi/test/project-memory-extension.test.ts"],"relatedDocs":["docs/spec/DECISION_CONFIG.md"],"designDecisions":["docs/arch/CROSS_AGENT_ARCHITECTURE.md"]},{"id":"CROSS-AGENT-CLAUDE-001","title":"Claude Code adapter provides plugin commands, skills, hooks guidance, and thin CLAUDE.md routing","sections":["Claude Code"],"implementedBy":["packages/cli/src/adapters/hosts/claude-code.mjs"],"verifiedBy":["docs/test/manual-smoke/CROSS_AGENT_ADAPTERS.md"],"relatedDocs":[],"designDecisions":["docs/arch/CROSS_AGENT_ARCHITECTURE.md"]},{"id":"CROSS-AGENT-CODEX-001","title":"Codex adapter provides skills, trigger phrases, hooks guidance, and CODEX.md routing","sections":["Codex"],"implementedBy":["packages/cli/assets/adapters/codex/plugin.json","packages/cli/src/adapters/hosts/codex.mjs","packages/cli/assets/workflows/load.md","packages/cli/assets/workflows/plan.md","packages/cli/assets/workflows/init.md","packages/cli/assets/workflows/impact.md"],"verifiedBy":["docs/test/manual-smoke/CROSS_AGENT_ADAPTERS.md"],"relatedDocs":[],"designDecisions":["docs/arch/CROSS_AGENT_ARCHITECTURE.md"]},{"id":"CROSS-AGENT-ANTIGRAVITY-001","title":"Antigravity adapter provides native plugin manifest, MCP, scoped rules, advisory hooks, and Option C-2 plan sync","sections":["Antigravity"],"implementedBy":["packages/cli/assets/adapters/antigravity/plugin.json","packages/cli/src/adapters/hosts/antigravity.mjs","packages/cli/assets/adapters/antigravity/hooks.json","packages/cli/assets/adapters/antigravity/rules/AGENTS.md"],"verifiedBy":["packages/cli/test/adapters/antigravity-resources.test.mjs","packages/cli/test/context/hooks-antigravity.test.mjs"],"relatedDocs":["docs/spec/ANTIGRAVITY_ADAPTER.md"],"designDecisions":["docs/arch/CROSS_AGENT_ARCHITECTURE.md"]}],"relatedDocs":["docs/spec/CROSS_AGENT_SUPPORT.md","docs/spec/OPENCODE_ADAPTER.md","docs/spec/HERMES_ADAPTER.md"],"designDecisions":["docs/arch/CROSS_AGENT_ARCHITECTURE.md"]}
```
