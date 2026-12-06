# Cross-Agent Support

## Purpose

Dotdotgod shares project memory workflows across five CLI-installed host integrations and the native Pi adapter while respecting host-specific permissions and discovery. The shared contract is the documentation scaffold and workflow, not identical slash command behavior.


See [native agent integrations](AGENT_INTEGRATIONS.md) for each host’s entrypoints and boundaries.

## Shared Contract

All supported agents share these conventions:

- `AGENTS.md` is the canonical long-lived project instruction file with the stable dotdotgod purpose and `dotdotgod --help` route; `CLAUDE.md` and `CODEX.md` stay thin pointers.
- `docs/spec/`, `docs/test/`, `docs/arch/`, `docs/plan/`, and `docs/archive/` keep the same meanings; active task plans use `docs/plan/<task-slug>/README.md`, completed plans move to `docs/archive/plan/<task-slug>/`, and temporary reports move to `docs/archive/report/<report-slug>/`.
- Docs naming, README indexes, size guidelines, and domain-directory promotion rules remain agent-neutral.

## Instruction Surface Matrix

Dotdotgod treats agent-specific instruction files as routing surfaces over one shared project-memory contract.

| Surface | Tool or owner | Role | Expected content | Support status |
| --- | --- | --- | --- | --- |
| `AGENTS.md` | Shared agents, Codex, OpenCode, Antigravity, Hermes | Canonical instructions | Purpose, commands, docs map, coding and verification rules | Required |
| `CLAUDE.md` | Claude Code | Thin entrypoint | Import `AGENTS.md`; avoid duplicated rules | Required pointer |
| `CODEX.md` | Codex | Thin project entrypoint | Point to `AGENTS.md`; minimal Codex bootstrap details | Required thin pointer |
| Plugin `rules/AGENTS.md` | Antigravity plugin | Scoped always-on router | Activate only when `dotdotgod.config.json` or `.dotdotgod/` exists | Installed by `dotdotgod adapter install antigravity` |
| `.github/copilot-instructions.md` | GitHub Copilot | Optional repo surface | Route to `AGENTS.md`, `docs/README.md`, and commands | Optional, not generated |
| `.cursor/rules/*.md` | Cursor | Optional path-scoped rules | Route durable project rules to `AGENTS.md` and docs indexes | Optional, not generated |
| `llms.txt` or docs index | Web docs/tools | Optional discovery surface | Point to README indexes rather than embedding bodies | Optional, not generated |

Agent-specific surfaces must not copy the full canonical rules body; they route to the shared docs scaffold.

## Workflow Parity

Adapters provide behavioral parity across native mechanics:

- Initialize or normalize the project memory scaffold and editable default config.
- Load project memory without editing source, docs, or config. Retain the documentation map, optional focused query with visible degradation, and `Help: dotdotgod --help`.
- Default to `manual` in initialized repositories: no automatic load guidance or autonomous load under Antigravity's static rule. Explicit Load stays available. Opt in to `advisory` for load guidance or `model` for triage; see [Decision Config](DECISION_CONFIG.md) and the [Antigravity rule](ANTIGRAVITY_HOOKS.md#project-memory-load).
- Where planning is supported, plan safely before source/config changes (Hermes excludes Plan Mode; OpenCode, Claude Code, Codex, and Antigravity preserve native planning gates).
- Track observed edits as non-blocking advisory impact in `.dotdotgod/context/impact.sqlite` v3 without denying tools or bypassing host permissions.
- Preserve completed plans and temporary reports in the archive structure.

Optional workflows include `dd:*` slash commands, keyboard shortcuts, lifecycle hooks for advisory reminders/sync, project memory indexing/search, and CLI-backed focused query/impact checks.


See [adapter packaging](ADAPTER_PACKAGING.md) for distribution and installer boundaries.

## Traceability



<!-- dotdotgod:traceability-links:start version=1 source=json-dotdotgod -->
<!-- generated: do not edit manually -->

### Traceability Links

- Implemented by:
  - [packages/cli/assets/workflows/init.md](../../packages/cli/assets/workflows/init.md)
  - [packages/cli/assets/workflows/load.md](../../packages/cli/assets/workflows/load.md)
  - [packages/cli/assets/workflows/plan.md](../../packages/cli/assets/workflows/plan.md)
  - [packages/cli/assets/workflows/impact.md](../../packages/cli/assets/workflows/impact.md)
  - [packages/cli/assets/workflows/doc-clarify.md](../../packages/cli/assets/workflows/doc-clarify.md)
  - [packages/cli/assets/initializer/references/agent-docs.md](../../packages/cli/assets/initializer/references/agent-docs.md)
  - [docs/test/HOOKS.md](../test/HOOKS.md)
  - [packages/cli/assets/adapters/antigravity/rules/AGENTS.md](../../packages/cli/assets/adapters/antigravity/rules/AGENTS.md)
  - [scripts/generate-adapters.mjs](../../scripts/generate-adapters.mjs)
  - [packages/cli/assets/optional-skills/document-clarify/SKILL.md](../../packages/cli/assets/optional-skills/document-clarify/SKILL.md)
- Verified by:
  - [packages/cli/test/core.test.mjs](../../packages/cli/test/core.test.mjs)
  - [docs/test/README.md](../test/README.md)
  - [packages/cli/test/document-clarify.test.mjs](../../packages/cli/test/document-clarify.test.mjs)
  - [packages/cli/test/adapters/antigravity-resources.test.mjs](../../packages/cli/test/adapters/antigravity-resources.test.mjs)
  - [packages/cli/test/adapters/packaging-contract.test.mjs](../../packages/cli/test/adapters/packaging-contract.test.mjs)
  - [packages/cli/test/adapters/installer-lifecycle.test.mjs](../../packages/cli/test/adapters/installer-lifecycle.test.mjs)
- Related docs:
  - [docs/spec/ANTIGRAVITY_ADAPTER.md](ANTIGRAVITY_ADAPTER.md)
  - [docs/spec/ADVISORY_IMPACT.md](ADVISORY_IMPACT.md)
  - [docs/spec/DECISION_CONFIG.md](DECISION_CONFIG.md)
  - [docs/spec/AGENT_INTEGRATIONS.md](AGENT_INTEGRATIONS.md)
  - [docs/spec/ADAPTER_PACKAGING.md](ADAPTER_PACKAGING.md)
- Design decisions:
  - [docs/arch/CROSS_AGENT_ARCHITECTURE.md](../arch/CROSS_AGENT_ARCHITECTURE.md)
  - [docs/arch/DOCS_STRUCTURE.md](../arch/DOCS_STRUCTURE.md)
- Contracts:
  - `CROSS-AGENT-SHARED-001` — Shared docs scaffold and workflow contract stays agent-neutral (sections: 1, implementedBy: 6, verifiedBy: 1, designDecisions: 2)
  - `CROSS-AGENT-INSTRUCTIONS-001` — Agent-specific instruction surfaces route to the shared project-memory contract (sections: 1, implementedBy: 2, verifiedBy: 1, designDecisions: 1)
  - `CROSS-AGENT-PARITY-001` — Adapters preserve behavior parity across native runtime mechanics (sections: 1, implementedBy: 5, verifiedBy: 1, designDecisions: 1)

<!-- dotdotgod:traceability-links:end -->

```json dotdotgod
{"kind":"spec","implementedBy":["packages/cli/assets/workflows/init.md","packages/cli/assets/workflows/load.md","packages/cli/assets/workflows/plan.md","packages/cli/assets/workflows/impact.md","packages/cli/assets/workflows/doc-clarify.md","packages/cli/assets/initializer/references/agent-docs.md","docs/test/HOOKS.md","packages/cli/assets/adapters/antigravity/rules/AGENTS.md","scripts/generate-adapters.mjs","packages/cli/assets/optional-skills/document-clarify/SKILL.md"],"verifiedBy":["packages/cli/test/core.test.mjs","docs/test/README.md","packages/cli/test/document-clarify.test.mjs","packages/cli/test/adapters/antigravity-resources.test.mjs","packages/cli/test/adapters/packaging-contract.test.mjs","packages/cli/test/adapters/installer-lifecycle.test.mjs"],"relatedDocs":["docs/spec/ANTIGRAVITY_ADAPTER.md","docs/spec/ADVISORY_IMPACT.md","docs/spec/DECISION_CONFIG.md","docs/spec/AGENT_INTEGRATIONS.md","docs/spec/ADAPTER_PACKAGING.md"],"contracts":[{"id":"CROSS-AGENT-SHARED-001","title":"Shared docs scaffold and workflow contract stays agent-neutral","sections":["Shared Contract"],"implementedBy":["packages/cli/assets/workflows/init.md","packages/cli/assets/workflows/load.md","packages/cli/assets/workflows/plan.md","packages/cli/assets/workflows/impact.md","packages/cli/assets/workflows/doc-clarify.md","packages/cli/assets/initializer/references/agent-docs.md"],"verifiedBy":["packages/cli/test/core.test.mjs"],"relatedDocs":[],"designDecisions":["docs/arch/CROSS_AGENT_ARCHITECTURE.md","docs/arch/DOCS_STRUCTURE.md"]},{"id":"CROSS-AGENT-INSTRUCTIONS-001","title":"Agent-specific instruction surfaces route to the shared project-memory contract","sections":["Instruction Surface Matrix"],"implementedBy":["packages/cli/assets/initializer/references/agent-docs.md","scripts/generate-adapters.mjs"],"verifiedBy":["packages/cli/test/core.test.mjs"],"relatedDocs":[],"designDecisions":["docs/arch/DOCS_STRUCTURE.md"]},{"id":"CROSS-AGENT-PARITY-001","title":"Adapters preserve behavior parity across native runtime mechanics","sections":["Workflow Parity"],"implementedBy":["packages/cli/assets/workflows/init.md","packages/cli/assets/workflows/load.md","packages/cli/assets/workflows/plan.md","packages/cli/assets/workflows/impact.md","packages/cli/assets/workflows/doc-clarify.md"],"verifiedBy":["docs/test/manual-smoke/CROSS_AGENT_ADAPTERS.md"],"relatedDocs":[],"designDecisions":["docs/arch/CROSS_AGENT_ARCHITECTURE.md"]}],"designDecisions":["docs/arch/CROSS_AGENT_ARCHITECTURE.md","docs/arch/DOCS_STRUCTURE.md"]}
```
