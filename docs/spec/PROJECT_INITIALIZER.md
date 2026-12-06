# Project Initializer

## Purpose

`project-initializer` creates shared agent instructions, documentation indexes, local-memory ignores, and a complete editable project config.

The `dotdotgod init` CLI command and bundled POSIX fallback produce the same baseline file set and canonical config for host workflows that offer a shell fallback; each uses the canonical CLI initializer assets (Pi ships a synchronized copy).

## CLI Contract

```bash
dotdotgod init <project-root> [--project-name NAME] [--template NAME] [--documentation-root PATH] [--claude-plans] [--dry-run] [--json]
```

Fallback script contract, used when `dotdotgod` is unavailable or not executable:

```bash
sh skills/project-initializer/scripts/init_project.sh <project-root> [--project-name NAME] [--template NAME] [--documentation-root PATH] [--dry-run]
```

## Generated Scaffold

The initializer creates a common scaffold when files are missing:

- `AGENTS.md`
- `CLAUDE.md`
- `CODEX.md`
- `dotdotgod.config.json`
- The documentation root’s `README.md` and READMEs under the resolved plan and archive directories

For bundled templates, it also materializes the template's maintained domain areas with focused `README.md` indexes. The `research` template adds `docs/research/README.md`, `docs/record/README.md`, `docs/report/README.md`, and the generated-artifact directory `outputs/`. Other bundled templates likewise create indexes for their directory-based domain areas. File-specific paths are not synthesized, and non-document artifact roots are created as empty runtime directories.

`docs/spec/`, `docs/arch/`, and `docs/test/` belong only to the `software` and `research` bundled scaffolds, not the common baseline. Other bundled templates and custom templates do not create those areas. Generated documentation maps follow the selected bundled scaffold. Initialization does not generate optional documentation-structure or code-convention documents.

Custom templates create the common scaffold and project config only. Their arbitrary path globs are not interpreted as writable filesystem instructions.

### Gitignore Policy

The CLI initializer and validator always require `.dotdotgod` in `.gitignore`. They also require ignores for the resolved plan and archive directories by default, independently of each other. A top-level route is anchored (e.g., `/plan` and `/archive` for `.`); `packages/app/plan/` is not matched by `/plan`.

To share an entire tree, configure its explicit `/**` path as a `shared` area in `memory.areas`. That area must own the directory under first-match precedence. An earlier local declaration that overlaps the tree keeps the blanket ignore required, as does an overlapping exclusion unless it is an exact path covered by an earlier shared area (for example, the archive README). A general documentation catch-all or a shared leaf does not opt a tree in. This policy does not derive Git rules for arbitrary custom areas.

The CLI uses the existing config or the selected template for both dry-run and initialization. Init only adds missing required entries; it does not remove preexisting ignore rules. When switching a tree to shared, remove conflicting Git ignore rules yourself and confirm with `git check-ignore --no-index`.

## CLI Availability Policy

- Adapters use `dotdotgod init` when available and the bundled fallback otherwise.
- Both paths MUST create the same default and bundled-template scaffold, default local-memory `.gitignore` entries, and structurally identical `dotdotgod.config.json` data. Use the CLI to initialize a project with custom shared memory areas; the fallback applies the default local-memory rules.
- The fallback uses generated config templates from the canonical CLI serializer and rebases their path fields for the requested root.

## Default Agent Guidance

Generated `AGENTS.md` includes this stable CLI discovery section:

```md
## dotdotgod

dotdotgod is a project memory CLI for AI agents.

Use `dotdotgod --help` to discover available project-memory commands and their usage.
```

The full command catalog remains owned by CLI Help. `CLAUDE.md` and `CODEX.md` stay thin entrypoints and do not duplicate this section.

## Existing-File Policy

- Scaffold files already present are preserved and skipped. Explicit `--claude-plans` may add a missing `plansDirectory` key to project Claude settings while preserving existing values; see `NATIVE_PLAN_STORAGE.md`.
- `--dry-run` reports intended create and update actions without writing files.
- `--json` is supported by `dotdotgod init` for structured action reporting.

## Config Policy

- New project config is materialized from an explicitly selected template, global `defaultTemplate`, or bundled `software`.
- The initializer skill inspects the project and passes an appropriate template explicitly when evidence is sufficient.
- `dotdotgod.config.json` is the only supported project config filename.
- Existing `dotdotgod.config.json` files follow the normal skip and dry-run rules.
- The CLI packages the canonical generated templates; host workflow renderers reuse those assets and Pi packages a synchronized copy.
- The POSIX fallback supports explicitly selected bundled templates; custom templates require the CLI.

## Project Name

- `--project-name NAME` sets the project name used in generated `AGENTS.md`.
- If omitted, the basename of `<project-root>` is used.

## Documentation Contract

Generated docs follow the [docs structure](../arch/DOCS_STRUCTURE.md): use kebab-case directories, UPPER_SNAKE_CASE Markdown and a README index. Keep individual docs below the default 200-line and 10,000-character budgets; split by topic and update the nearest index when changing the layout. Run `dotdotgod validate` after changes; behavior specs in the required scope end with traceability. Archive completed plans under the resolved archive’s `plan/<task-slug>/` and investigation material under `report/<report-slug>/`.

## Documentation Root

`--documentation-root PATH` defaults to `docs` for a new project. A nested path like `docs/team` nests the scaffold once. At `.` the documentation index is the workspace README: preserve it byte-for-byte if present, otherwise create it. The default plan/archive indexes are `plan/README.md` and `archive/README.md`, with bundled domain indexes at the workspace root. Rebase only built-in template path fields, not IDs or labels.

With existing config, omission uses its resolved root; a conflicting explicit root fails without writes. CLI/service and the synchronized POSIX fallback reject unsafe raw paths before scaffolding, including symlink traversal in root and scaffold paths. Dry-run reports skips and proposed changes; rerunning does not replace scaffold files. MCP `project_initialize` accepts optional `documentationRoot`, defaults to `dryRun: true` and requires `confirmWrite: true` when `dryRun: false`.

Init neither moves existing docs nor rewrites links or removes old ignore rules. It does not infer the stack, create arbitrary custom-template paths, or replace existing agent settings (except the opt-in Claude merge described above).

## Traceability



<!-- dotdotgod:traceability-links:start version=1 source=json-dotdotgod -->
<!-- generated: do not edit manually -->

### Traceability Links

- Implemented by:
  - [packages/cli/src/init.mjs](../../packages/cli/src/init.mjs)
  - [packages/cli/src/core.mjs](../../packages/cli/src/core.mjs)
  - [packages/cli/src/config/templates.mjs](../../packages/cli/src/config/templates.mjs)
  - [packages/cli/assets/initializer/scripts/init_project.sh](../../packages/cli/assets/initializer/scripts/init_project.sh)
  - [packages/cli/assets/workflows/init.md](../../packages/cli/assets/workflows/init.md)
  - [packages/cli/assets/initializer/templates/dotdotgod.config.json](../../packages/cli/assets/initializer/templates/dotdotgod.config.json)
  - [packages/pi/skills/project-initializer/scripts/init_project.sh](../../packages/pi/skills/project-initializer/scripts/init_project.sh)
  - [scripts/generate-adapters.mjs](../../scripts/generate-adapters.mjs)
- Verified by:
  - [packages/cli/test/e2e.test.mjs](../../packages/cli/test/e2e.test.mjs)
  - [docs/test/README.md](../test/README.md)
  - [docs/test/CONFIG_COMMAND.md](../test/CONFIG_COMMAND.md)
  - [docs/test/CONFIG_TEMPLATES.md](../test/CONFIG_TEMPLATES.md)
  - [docs/test/MANUAL_SMOKE.md](../test/MANUAL_SMOKE.md)
  - [packages/cli/test/flexible-init.test.mjs](../../packages/cli/test/flexible-init.test.mjs)
  - [packages/cli/test/flexible-hosts.test.mjs](../../packages/cli/test/flexible-hosts.test.mjs)
- Related docs:
  - [docs/spec/CONFIG_TEMPLATES.md](CONFIG_TEMPLATES.md)
  - [docs/spec/CLI_INTERFACE.md](CLI_INTERFACE.md)
  - [docs/spec/CONFIG_COMMAND.md](CONFIG_COMMAND.md)
- Design decisions:
  - [docs/arch/CONFIG_TEMPLATE_ARCHITECTURE.md](../arch/CONFIG_TEMPLATE_ARCHITECTURE.md)
  - [docs/arch/CROSS_AGENT_ARCHITECTURE.md](../arch/CROSS_AGENT_ARCHITECTURE.md)
  - [docs/arch/DOCS_STRUCTURE.md](../arch/DOCS_STRUCTURE.md)

<!-- dotdotgod:traceability-links:end -->

```json dotdotgod
{"kind":"spec","implementedBy":["packages/cli/src/init.mjs","packages/cli/src/core.mjs","packages/cli/src/config/templates.mjs","packages/cli/assets/initializer/scripts/init_project.sh","packages/cli/assets/workflows/init.md","packages/cli/assets/initializer/templates/dotdotgod.config.json","packages/pi/skills/project-initializer/scripts/init_project.sh","scripts/generate-adapters.mjs"],"verifiedBy":["packages/cli/test/e2e.test.mjs","docs/test/README.md","docs/test/CONFIG_COMMAND.md","docs/test/CONFIG_TEMPLATES.md","docs/test/MANUAL_SMOKE.md","packages/cli/test/flexible-init.test.mjs","packages/cli/test/flexible-hosts.test.mjs"],"relatedDocs":["docs/spec/CONFIG_TEMPLATES.md","docs/spec/CLI_INTERFACE.md","docs/spec/CONFIG_COMMAND.md"],"designDecisions":["docs/arch/CONFIG_TEMPLATE_ARCHITECTURE.md","docs/arch/CROSS_AGENT_ARCHITECTURE.md","docs/arch/DOCS_STRUCTURE.md"]}
```
