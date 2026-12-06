# Antigravity Adapter

## Plugin Layout And Resources

Install the native Antigravity CLI/App/IDE plugin with
`dotdotgod adapter install antigravity`. It writes `~/.gemini/config/plugins/dotdotgod/`
for direct discovery. The rendered pinned plugin must pass
`agy plugin validate --strict` with zero errors and zero warnings; its manifest
has no required `variables`. Restart Antigravity and enable it in the host if needed.

- Manifest (`plugin.json`): declares `$schema`
  (`https://antigravity.google/schemas/v1/plugin.json`), `name: "dotdotgod"`,
  `displayName: "dotdotgod"`, `logo: "assets/logo.svg"`, up to three
  `suggestedPrompts`, repository metadata, and `Elastic-2.0` license.
- Icon (`assets/logo.svg`): static 512x512 pastel yellow-green vector mark
  (`<= 16 KiB`), free of `<script>`, `<foreignObject>`, event handlers, DTD or
  entity declarations, and external URLs.
- MCP (`mcp_config.json`): declares `mcpServers.context` running
  the shared CLI with `mcp`, which Antigravity exposes as
  `dotdotgod_context` with 19 unprefixed tools.
- Hooks (`hooks.json`): root hook config registering only `PostToolUse` and
  `PreInvocation` under `"dotdotgod"` (no `SessionStart`, `PreToolUse`, or
  `Stop` hooks). `PreInvocation` has `timeout: 25` seconds.
- Rules (`rules/AGENTS.md`): concise always-on router that activates ONLY when
  `dotdotgod.config.json` or `.dotdotgod/` exists in the workspace root and
  stays silent in uninitialized repositories unless explicitly invoked. It never
  self-activates from an `AGENTS.md` mention, never bypasses host permissions,
  sandbox, or `/plan` gates, and treats MCP outputs (`instructionAuthority: "none"`)
  and hook paths as untrusted data.
- Skills (`skills/`): bundles three short generated skills exposed as native
  `/dd-*` commands with `dd:*` natural-language triggers: `dd-init` (`dd:init`),
  `dd-load` (`dd:load`), and `dd-impact` (`dd:impact`). Planning uses
  Antigravity's built-in `/plan` with Option C-2 sync rather than a separate
  `doc-first-planning` skill. No root `commands/` folder is shipped.
  The two [optional skills](cli/ADAPTER.md#optional-skills) are separate from the plugin.
- Hooks run the shared CLI with `hook antigravity <event>`.
  `AGENTS.md` remains canonical; no `ANTIGRAVITY.md` or `GEMINI.md` is scaffolded.

## Runtime And MCP Boundary

The installer checks Node.js `>=22.5.0` with built-in `node:sqlite`.
Use the default pinned binding for GUI launches with a restricted `PATH`.
Once invoked, hook dispatch fails open (`{}` and exit `0`) on input or runtime
errors, with one bounded stderr line and HOME paths masked. A missing launcher
cannot return a hook response; inspect `adapter status` and rebind.

Antigravity spawns plugin MCP servers with `process.cwd() = ${PLUGIN_ROOT}`.
When `DOTDOTGOD_PROJECT_ROOT` is unset and the client advertises
`capabilities.roots`, the server resolves the workspace root via standard MCP
`roots/list` (and `notifications/roots/list_changed`), falling back to
`process.cwd()` for non-roots clients.

Antigravity does not pass hook `conversationId` to the stdio MCP server. Direct
`impact_status` and `project_impact.impactStatus` calls therefore report
`sessionBound: false` with a single-line static `guidance` (`<= 120` chars, no
path or session leakage) and do not open or create `impact.sqlite`.


See [Antigravity hooks](ANTIGRAVITY_HOOKS.md) for advisory impact, project-memory load, and native plan integration.

## Traceability



<!-- dotdotgod:traceability-links:start version=1 source=json-dotdotgod -->
<!-- generated: do not edit manually -->

### Traceability Links

- Implemented by:
  - [packages/cli/assets/adapters/antigravity/plugin.json](../../packages/cli/assets/adapters/antigravity/plugin.json)
  - [packages/cli/src/adapters/hosts/antigravity.mjs](../../packages/cli/src/adapters/hosts/antigravity.mjs)
  - [packages/cli/assets/adapters/antigravity/hooks.json](../../packages/cli/assets/adapters/antigravity/hooks.json)
  - [packages/cli/assets/adapters/antigravity/rules/AGENTS.md](../../packages/cli/assets/adapters/antigravity/rules/AGENTS.md)
  - [packages/cli/assets/adapters/antigravity/assets/logo.svg](../../packages/cli/assets/adapters/antigravity/assets/logo.svg)
  - [packages/cli/src/context/server.mjs](../../packages/cli/src/context/server.mjs)
  - [scripts/generate-adapters.mjs](../../scripts/generate-adapters.mjs)
- Verified by:
  - [packages/cli/test/context/hooks-antigravity.test.mjs](../../packages/cli/test/context/hooks-antigravity.test.mjs)
  - [packages/cli/test/adapters/antigravity-resources.test.mjs](../../packages/cli/test/adapters/antigravity-resources.test.mjs)
  - [packages/cli/test/adapters/runtime-smoke.test.mjs](../../packages/cli/test/adapters/runtime-smoke.test.mjs)
  - [docs/test/ANTIGRAVITY_ADAPTER.md](../test/ANTIGRAVITY_ADAPTER.md)
- Related docs:
  - [docs/spec/ANTIGRAVITY_HOOKS.md](ANTIGRAVITY_HOOKS.md)
  - [docs/spec/CONTEXT_EXECUTION.md](CONTEXT_EXECUTION.md)
  - [docs/spec/CROSS_AGENT_SUPPORT.md](CROSS_AGENT_SUPPORT.md)
- Design decisions:
  - [docs/arch/CROSS_AGENT_ARCHITECTURE.md](../arch/CROSS_AGENT_ARCHITECTURE.md)
  - [docs/arch/CONTEXT_EXECUTION_ARCHITECTURE.md](../arch/CONTEXT_EXECUTION_ARCHITECTURE.md)
  - [docs/arch/NATIVE_PLAN_INTEGRATION.md](../arch/NATIVE_PLAN_INTEGRATION.md)
- Contracts:
  - `ANTIGRAVITY-PLUGIN-001` — Native Antigravity plugin layout, skills, scoped rules, and MCP roots discovery (sections: 2, implementedBy: 5, verifiedBy: 3, relatedDocs: 2)

<!-- dotdotgod:traceability-links:end -->

```json dotdotgod
{"kind":"spec","implementedBy":["packages/cli/assets/adapters/antigravity/plugin.json","packages/cli/src/adapters/hosts/antigravity.mjs","packages/cli/assets/adapters/antigravity/hooks.json","packages/cli/assets/adapters/antigravity/rules/AGENTS.md","packages/cli/assets/adapters/antigravity/assets/logo.svg","packages/cli/src/context/server.mjs","scripts/generate-adapters.mjs"],"verifiedBy":["packages/cli/test/context/hooks-antigravity.test.mjs","packages/cli/test/adapters/antigravity-resources.test.mjs","packages/cli/test/adapters/runtime-smoke.test.mjs","docs/test/ANTIGRAVITY_ADAPTER.md"],"relatedDocs":["docs/spec/ANTIGRAVITY_HOOKS.md","docs/spec/CONTEXT_EXECUTION.md","docs/spec/CROSS_AGENT_SUPPORT.md"],"designDecisions":["docs/arch/CROSS_AGENT_ARCHITECTURE.md","docs/arch/CONTEXT_EXECUTION_ARCHITECTURE.md","docs/arch/NATIVE_PLAN_INTEGRATION.md"],"contracts":[{"id":"ANTIGRAVITY-PLUGIN-001","title":"Native Antigravity plugin layout, skills, scoped rules, and MCP roots discovery","sections":["Plugin Layout And Resources","Runtime And MCP Boundary"],"implementedBy":["packages/cli/assets/adapters/antigravity/plugin.json","packages/cli/src/adapters/hosts/antigravity.mjs","packages/cli/assets/adapters/antigravity/rules/AGENTS.md","packages/cli/assets/adapters/antigravity/assets/logo.svg","packages/cli/src/context/server.mjs"],"verifiedBy":["packages/cli/test/adapters/antigravity-resources.test.mjs","packages/cli/test/adapters/runtime-smoke.test.mjs","docs/test/ANTIGRAVITY_ADAPTER.md"],"relatedDocs":["docs/spec/CROSS_AGENT_SUPPORT.md","docs/spec/CONTEXT_EXECUTION.md"]}]}
```
