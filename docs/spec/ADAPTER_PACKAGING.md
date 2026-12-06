# Adapter Packaging

## Packaging Contract

The workspace has three packages: public `@dotdotgod/cli` (the CLI, MCP,
hooks, adapter installer and assets), public `@dotdotgod/pi` (the native Pi
package), and private `@dotdotgod/obsidian` (community plugin build source).
The five other host integrations use `dotdotgod adapter`, not separate npm
packages. The CLI also ships `ddg-planning` and `document-clarify` as opt-in
assets, including for Pi. See the [installer contract](cli/ADAPTER.md) and
[0.12.0 migration guide](ADAPTER_MIGRATION.md).

Host files delegate to one persistent CLI installation; they are not
standalone runtime bundles. Mandatory map Load does not require an embedding
runtime; unavailable optional embeddings degrade only focused enrichment.
The root workspace is private. New package, command, and tool names use
`dotdotgod` and `dd` prefixes.

## Traceability



<!-- dotdotgod:traceability-links:start version=1 source=json-dotdotgod -->
<!-- generated: do not edit manually -->

### Traceability Links

- Implemented by:
  - [packages/cli/src/adapters/hosts/claude-code.mjs](../../packages/cli/src/adapters/hosts/claude-code.mjs)
  - [packages/cli/assets/adapters/codex/plugin.json](../../packages/cli/assets/adapters/codex/plugin.json)
  - [packages/cli/assets/adapters/antigravity/plugin.json](../../packages/cli/assets/adapters/antigravity/plugin.json)
  - [scripts/generate-adapters.mjs](../../scripts/generate-adapters.mjs)
  - [packages/cli/package.json](../../packages/cli/package.json)
  - [packages/pi/package.json](../../packages/pi/package.json)
  - [packages/obsidian/package.json](../../packages/obsidian/package.json)
  - [packages/cli/src/adapters/index.mjs](../../packages/cli/src/adapters/index.mjs)
- Verified by:
  - [packages/cli/test/core.test.mjs](../../packages/cli/test/core.test.mjs)
  - [packages/cli/test/adapters/runtime-smoke.test.mjs](../../packages/cli/test/adapters/runtime-smoke.test.mjs)
  - [packages/cli/test/adapters/packaging-contract.test.mjs](../../packages/cli/test/adapters/packaging-contract.test.mjs)
  - [packages/cli/test/adapters/installer-lifecycle.test.mjs](../../packages/cli/test/adapters/installer-lifecycle.test.mjs)
- Related docs:
  - [docs/spec/CROSS_AGENT_SUPPORT.md](CROSS_AGENT_SUPPORT.md)
  - [docs/spec/cli/ADAPTER.md](cli/ADAPTER.md)
  - [docs/spec/ADAPTER_MIGRATION.md](ADAPTER_MIGRATION.md)
- Design decisions:
  - [docs/arch/CROSS_AGENT_ARCHITECTURE.md](../arch/CROSS_AGENT_ARCHITECTURE.md)
- Contracts:
  - `CROSS-AGENT-PACKAGING-001` — One CLI runtime, two public tarballs, and thin native host installations (sections: 1, implementedBy: 8, verifiedBy: 4, designDecisions: 1)

<!-- dotdotgod:traceability-links:end -->

```json dotdotgod
{"kind":"spec","implementedBy":["packages/cli/src/adapters/hosts/claude-code.mjs","packages/cli/assets/adapters/codex/plugin.json","packages/cli/assets/adapters/antigravity/plugin.json","scripts/generate-adapters.mjs","packages/cli/package.json","packages/pi/package.json","packages/obsidian/package.json","packages/cli/src/adapters/index.mjs"],"verifiedBy":["packages/cli/test/core.test.mjs","packages/cli/test/adapters/runtime-smoke.test.mjs","packages/cli/test/adapters/packaging-contract.test.mjs","packages/cli/test/adapters/installer-lifecycle.test.mjs"],"contracts":[{"id":"CROSS-AGENT-PACKAGING-001","title":"One CLI runtime, two public tarballs, and thin native host installations","sections":["Packaging Contract"],"implementedBy":["packages/cli/src/adapters/hosts/claude-code.mjs","packages/cli/assets/adapters/codex/plugin.json","packages/cli/assets/adapters/antigravity/plugin.json","scripts/generate-adapters.mjs","packages/cli/package.json","packages/pi/package.json","packages/obsidian/package.json","packages/cli/src/adapters/index.mjs"],"verifiedBy":["packages/cli/test/core.test.mjs","packages/cli/test/adapters/runtime-smoke.test.mjs","packages/cli/test/adapters/packaging-contract.test.mjs","packages/cli/test/adapters/installer-lifecycle.test.mjs"],"relatedDocs":[],"designDecisions":["docs/arch/CROSS_AGENT_ARCHITECTURE.md"]}],"relatedDocs":["docs/spec/CROSS_AGENT_SUPPORT.md","docs/spec/cli/ADAPTER.md","docs/spec/ADAPTER_MIGRATION.md"],"designDecisions":["docs/arch/CROSS_AGENT_ARCHITECTURE.md"]}
```
