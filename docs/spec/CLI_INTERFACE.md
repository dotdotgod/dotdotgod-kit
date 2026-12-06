# CLI Interface

## Purpose

This compatibility route preserves the historical `docs/spec/CLI_INTERFACE.md` entrypoint while the CLI command contracts live in focused files under `docs/spec/cli/`.

Use the focused specs for behavior changes:

- [`cli/ADAPTER.md`](cli/ADAPTER.md): host installation, runtime binding, optional skills, and Codex Plan setup.
- [`cli/DISCOVERY.md`](cli/DISCOVERY.md): top-level help/version, subcommand help, command side-effect boundaries, unknown commands, and validation budget override flags.
- [`cli/GRAPH_IMPACT.md`](cli/GRAPH_IMPACT.md): `dotdotgod graph impact` required arguments, output modes, structured failures, and unsupported graph subcommands.
- [`cli/MAP.md`](cli/MAP.md): read-only configured documentation discovery, depth-bounded tree rendering, JSON output, and failures.
- [`cli/QUERY.md`](cli/QUERY.md): local multilingual documentation query, vector cache, ranking, and failure behavior.
- [`cli/TRACEABILITY_LINKS.md`](cli/TRACEABILITY_LINKS.md): `dotdotgod traceability links` help, check, write, JSON output, and generated-region repair behavior.

## Compatibility Contract

- Existing links to `docs/spec/CLI_INTERFACE.md` remain valid and route readers to the split CLI spec domain.
- New CLI behavior contracts should be added to a focused file under `docs/spec/cli/` instead of expanding this route document.
- Traceability for this route points to the focused CLI spec files, package README, and CLI verification doc.

## Shared Documentation Path Rules

[Memory Area Config](MEMORY_AREA_CONFIG.md) defines root, external areas, and consumer selection. `map` renders `./` for a workspace root with Markdown, retains the default `docs/` shape, and shows eligible external entries separately under a non-workspace root, even if that root is missing. `query` applies documentation exclusions, Git ignore and scope filters; changing root or area policy must not return stale documentation hits. The code corpus is independent.

Ordinary MCP `project_load` uses the configured map exclusions; an explicit empty list can include local entries in that map. The bounded read-only decision map and Pi `/dd:load` map are shared-only. MCP `project_impact` checks changed paths before deduplicating canonical IDs for both code and docs. For init and its MCP confirmation gate, see [Project Initializer](PROJECT_INITIALIZER.md).

`traceability links --check` is read-only. `--write` synchronizes generated links and compact traceability JSON only for eligible docs: shared managed Markdown plus eligible required traceability targets, minus traceability exclusions. A file alias alone does not grant write access to its target.

## Traceability



<!-- dotdotgod:traceability-links:start version=1 source=json-dotdotgod -->
<!-- generated: do not edit manually -->

### Traceability Links

- Implemented by:
  - [docs/spec/cli/DISCOVERY.md](cli/DISCOVERY.md)
  - [docs/spec/cli/ADAPTER.md](cli/ADAPTER.md)
  - [docs/spec/cli/GRAPH_IMPACT.md](cli/GRAPH_IMPACT.md)
  - [docs/spec/cli/TRACEABILITY_LINKS.md](cli/TRACEABILITY_LINKS.md)
- Verified by:
  - [docs/test/CLI_INTERFACE.md](../test/CLI_INTERFACE.md)
- Related docs:
  - [docs/spec/cli/README.md](cli/README.md)
  - [packages/cli/README.md](../../packages/cli/README.md)
  - [docs/test/README.md](../test/README.md)
  - [docs/spec/PROJECT_INITIALIZER.md](PROJECT_INITIALIZER.md)
  - [docs/spec/CONFIG_COMMAND.md](CONFIG_COMMAND.md)
  - [docs/spec/VALIDATION_CONFIG.md](VALIDATION_CONFIG.md)
  - [docs/spec/REFERENCE_EXPANSION.md](REFERENCE_EXPANSION.md)
  - [docs/spec/MEMORY_AREA_CONFIG.md](MEMORY_AREA_CONFIG.md)

<!-- dotdotgod:traceability-links:end -->

```json dotdotgod
{"kind":"spec","implementedBy":["docs/spec/cli/DISCOVERY.md","docs/spec/cli/ADAPTER.md","docs/spec/cli/GRAPH_IMPACT.md","docs/spec/cli/TRACEABILITY_LINKS.md"],"verifiedBy":["docs/test/CLI_INTERFACE.md"],"relatedDocs":["docs/spec/cli/README.md","packages/cli/README.md","docs/test/README.md","docs/spec/PROJECT_INITIALIZER.md","docs/spec/CONFIG_COMMAND.md","docs/spec/VALIDATION_CONFIG.md","docs/spec/REFERENCE_EXPANSION.md","docs/spec/MEMORY_AREA_CONFIG.md"],"designDecisions":[]}
```
