# @dotdotgod/cli

Find the specs, tests and documentation to review when code changes. Use the CLI on its own or connect it to an AI coding agent.

[![npm version](https://img.shields.io/npm/v/@dotdotgod/cli.svg)](https://www.npmjs.com/package/@dotdotgod/cli) [![GitHub](https://img.shields.io/badge/GitHub-dotdotgod%2Fdotdotgod--kit-181717?logo=github)](https://github.com/dotdotgod/dotdotgod-kit/tree/main/packages/cli) [![License: Elastic 2.0](https://img.shields.io/badge/License-Elastic%202.0-blue.svg)](https://github.com/dotdotgod/dotdotgod-kit/blob/main/LICENSE)

## Quick Start

Use Node.js 22.5.0 or later and npm. Preview the project files before writing them:

```bash
npx @dotdotgod/cli init . --dry-run
```

If the preview looks right, initialize from your project root and try the docs index as your first changed file:

```bash
npx @dotdotgod/cli init .
npx @dotdotgod/cli validate .
npx @dotdotgod/cli query . "project documentation"
npx @dotdotgod/cli graph impact . --changed docs/README.md --compact
```

The impact report ranks related files. A new scaffold may have few links. Replace `docs/README.md` with a path from your change to see what else to check.

For the remaining examples, install the CLI on your PATH:

```bash
npm install -g @dotdotgod/cli
```

Use `dotdotgod --help` for the full command list.

## Which Command Should I Use?

| Need | Command |
| --- | --- |
| Add the dotdotgod scaffold to a repository | `dotdotgod init .` |
| Check docs, links, config, traceability, and optional index freshness | `dotdotgod validate . --check-index` |
| Refresh the local graph/cache | `dotdotgod index .` |
| Search shared project documentation locally | `dotdotgod query . "project documentation"` |
| Resolve `[[...]]` references from a prompt | `dotdotgod expand . "Update [[PLAN_MODE]]"` |
| Repair generated traceability-link sections | `dotdotgod traceability links . --write` |
| See what else to inspect after a change | `dotdotgod graph impact . --changed <path> --compact` |
| Explore project traceability visually | `dotdotgod graph serve .` |

## Host Adapters

A persistent CLI installation provides the stdio server
(`dotdotgod mcp`) and thin host integrations for Claude Code, Codex,
Antigravity, OpenCode, and Hermes.

```bash
dotdotgod adapter status
dotdotgod adapter install opencode --dry-run
dotdotgod adapter install opencode
```

Use the chosen host ID in place of `opencode` and follow the printed
activation steps. Only OpenCode supports project scope (the default for it).
Do not bind adapters to a temporary npx/dlx CLI. Add `--with-skills` for
`ddg-planning` and `document-clarify`. The `pi` target manages only those skills;
use `pi install npm:@dotdotgod/pi` for Pi extensions. Obsidian is a separate
community plugin. See the [installer contract](https://github.com/dotdotgod/dotdotgod-kit/blob/main/docs/spec/cli/ADAPTER.md)
and [upgrade guide](https://github.com/dotdotgod/dotdotgod-kit/blob/main/docs/spec/ADAPTER_MIGRATION.md).

## Changed-File Impact

```bash
dotdotgod graph impact . --changed docs/README.md --compact
```

`graph impact` needs at least one `--changed <path>` and accepts repeated options. Multi-file output preserves input order, deduplicates repeated paths, returns a bounded combined ranking, and includes the top five non-seed results for each changed file. Use `--compact` for short text, `--yml` or `--yaml` for compact structured agent-facing output, and `--json` for machine-readable detail.

The indexed graph is built from maintained project files: Markdown links, README routes, headings, configured traceability relations, package metadata, scripts and packaged resources, dependencies, and memory-area membership. Impact analysis can add request-local vector edges for candidate discovery and PPR without mutating that indexed graph.

## Local Impact Graph Explorer

```bash
dotdotgod graph serve .
```

`graph serve` prints a local URL and binds to `127.0.0.1` by default. Set `--port 4313` for a fixed port. Only loopback hosts are accepted. Use `graph impact --changed <path>` for changed-file ranking; the web command no longer accepts `--changed`. Reload refreshes project config and index data.

The explorer includes only shared indexed nodes structurally connected to a retained changed-file root. Connectivity treats stored structural edges as undirected so incoming evidence remains discoverable, while rendered arrows preserve each relation's original direction. Local-memory nodes, disconnected nodes, and request-local vector edges are excluded from the canvas and search.

Use **Node reveal** for instant, hop-layer, or one-by-one display. Reveal distance affects layout, not impact score.

## Search and Privacy

Without an explicit project or global `embedding` profile, search uses keywords
without loading/downloading models or creating vector indexes. Configured profiles
enable hybrid retrieval; `--search keyword` always skips embeddings and unconfigured
`--search vector` fails with setup guidance. Graph impact follows the same opt-in.

## What It Does

- `init` creates `AGENTS.md`, thin agent entrypoints, docs indexes, active-plan space, archive map, local cache ignores, and the complete editable default config.
- `validate` checks docs/project-memory rules; `--check-index` also checks graph and outline freshness without parsing, embedding or repair.
- `index` publishes the v16 structural graph to `.dotdotgod/graph.sqlite` (no JSON shard mirror). Retrieval and code outlines use a separate database.
- `query` searches Markdown and code outlines/comments, not implementation bodies. Use `--scope docs|code|all` and `--search hybrid|keyword|vector`. Selecting a remote embedding provider authorizes sending documentation and code metadata (names, signatures and comments). See [outline coverage](https://github.com/dotdotgod/dotdotgod-kit/blob/main/docs/spec/cli/CODE_OUTLINES.md).
- `resolve` and `expand` map explicit or high-signal prompt references to project files and can include related impact evidence.
- `graph impact` ranks specs, tests, docs and source paths for each changed file and for the combined request. Optional semantic preparation can fail without losing structural results.
- `graph serve` starts a standalone read-only traceability graph without Obsidian. It uses resolved project configuration, relation filters, document-group colors, and optional weighted line widths.
- `graph export` writes `.dotdotgod/traceability.json` for the desktop Obsidian plugin. Run it in the project/vault, then reload traceability in Obsidian. Exported paths are relative; referenced files must exist in the vault. See [plugin setup](https://github.com/dotdotgod/dotdotgod-kit/blob/main/packages/obsidian/README.md).
- `traceability links` checks or repairs generated Markdown traceability-link sections.

## Validation and Verification Boundaries

| Command | Responsibility |
| --- | --- |
| `dotdotgod validate <root>` | Checks dotdotgod docs/project-memory structure, local links, traceability blocks, generated traceability-link drift, config validity, and optional index freshness. |
| `dotdotgod traceability links <root> --check` | Runs only the generated traceability-link and compact JSON drift check. |
| `dotdotgod traceability links <root> --write` | Repairs generated traceability-link sections and rewrites canonical `json dotdotgod` blocks as compact JSON. |
| `pnpm run verify` | Runs this repository's quality gate: generated-resource checks, package verify contracts, tests, typecheck, and docs validation where each package defines it. |

Most users start with `validate`. Use `traceability links --write` only when generated traceability output needs repair, and use `verify` before release-style handoff in this repository.

## Memory, Specs, and Config

The default scaffold gives docs explicit roles:

- `docs/spec/**`: product behavior and requirements. This path is traceability-enforced by default.
- `docs/arch/**`: architecture rationale, boundaries, conventions, and decisions.
- `docs/test/**`: verification strategy, regression coverage, fixtures, and commands.
- `docs/plan/**`: local active-task intent.
- `docs/archive/README.md`: local archive map included by default.
- `docs/archive/**`: local archive bodies excluded by default unless targeted.

Customize classification with `memory.areas`, traceability with `traceability.*`, Markdown budgets with `validation.markdown`, and fuzzy matching with `referenceExpansion`. Retired ranking and pinning fields do not change scoring.

## Indexing Scope

`dotdotgod index` is gitignore-aware by default. It uses `git ls-files --cached --others --exclude-standard` when possible, then filters to supported text, source, script, config, web, and infrastructure files.

Default exclusions include dependency, generated, cache, and secret-like paths such as `.git/`, `.dotdotgod/`, `node_modules/`, `dist/`, `build/`, `coverage/`, `.next/`, `target/`, `vendor/`, `.venv/`, and `.env`. Example env templates such as `.env.example` remain indexable.

## Package Exports

The package exposes exactly nine entrypoints. Imports use `@dotdotgod/cli`
followed by the subpath below (the root import needs no subpath).

| Export | Role |
| --- | --- |
| `.` | CLI core API |
| `./bin/dotdotgod.mjs` | Executable path for resolution/launch, not a library import |
| `./server` | Stdio MCP server |
| `./hooks`, `./hooks/antigravity` | Shared lifecycle hook handlers |
| `./decision` | Project-memory load decisions |
| `./memory/config` | Project memory configuration |
| `./context` | Context service API |
| `./impact` | Advisory impact state |

Only these paths are package exports; files under `src/` and `assets/`
are not public deep imports.

## Learn More

See the [project guide](https://github.com/dotdotgod/dotdotgod-kit#readme) and [specifications](https://github.com/dotdotgod/dotdotgod-kit/blob/main/docs/spec/README.md).
