# dotdotgod

> **Change a file, know what else must be checked.**

Dotdotgod connects code, specs, tests and plans so AI coding agents can pick up work across sessions. Instead of asking a new agent to read the entire repository, give it a map of the docs and a short list of files related to the change.

For example, changing the CLI guide in this repository brings up the top-level README and the command specification. Here’s an excerpt from `graph impact` (rankings depend on your project):

```text
changed files: packages/cli/README.md
top for packages/cli/README.md:
- README.md (22; incoming:links_to, incoming:routes_to)
- docs/spec/CLI_INTERFACE.md (21.8; incoming:links_to, incoming:related_doc, related_doc)
```

Check whether the installation instructions still match the command contract. The ranking suggests where to look; it doesn't run tests or block a commit.

## Quick Start

Use Node.js 22.5.0 or later and npm. No AI agent, embedding model or Obsidian installation is required. From your project root, preview the files first:

```bash
npx @dotdotgod/cli init . --dry-run
```

If the proposed changes look right, create and validate the project map. Then try a search and inspect the impact of changing the docs index:

```bash
npx @dotdotgod/cli init .
npx @dotdotgod/cli validate .
npx @dotdotgod/cli query . "project documentation"
npx @dotdotgod/cli graph impact . --changed docs/README.md --compact
```

A new project has few connections. Link your specs, implementation files and tests to make the results more useful.

## Choose an Installation

| Goal | Start here |
| --- | --- |
| Run the [CLI](packages/cli/README.md) on demand | Use the commands above |
| Use [Pi](packages/pi/README.md) | `pi install npm:@dotdotgod/pi`, then ask Pi to initialize your project |
| Connect Claude Code, Codex, Antigravity, OpenCode or Hermes | `npm install -g @dotdotgod/cli`, then install the host adapter below |
| Explore the graph in a browser | `npx @dotdotgod/cli graph serve .` |
| Use an existing desktop vault | [Optional Obsidian plugin](packages/obsidian/README.md) |

### Claude Code, Codex, Antigravity, OpenCode, and Hermes

From a persistent unified CLI installation, preview the selected host:

```bash
dotdotgod adapter status
dotdotgod adapter install opencode --dry-run
dotdotgod adapter install opencode
```

Replace `opencode` with `claude-code`, `codex`, `antigravity`, or `hermes`
as needed. Follow the printed host activation steps; no host registration is
run for you. OpenCode defaults to project scope; the other hosts use user
scope. `--with-skills` adds `ddg-planning` and `document-clarify`.
`dotdotgod adapter install pi --with-skills` is skills-only; it does not
install the native Pi adapter. See the [installer contract](docs/spec/cli/ADAPTER.md).

## The Working Loop

Every adapter follows the same loop:

1. **init** — create the docs-first project-memory scaffold.
2. **load** — start from a bounded documentation map and focused local query; Pi performs one mode-neutral automatic assessment when baseline context is missing.
3. **plan** — record durable task intent under `docs/plan/` before source edits when the work warrants a saved plan.
4. **impact** — identify related specs, tests, docs, commands, and source before broad verification or handoff.

```mermaid
flowchart LR
  A[Docs index] --> B[Focused context] --> C[Task plan] --> D[Changed files]
  D --> E[Related specs and tests] --> F[Review and update docs]
  F --> A
```

Pi restricts edits in Plan Mode. Other hosts follow their own tool and permission policies. See [cross-agent support](docs/spec/CROSS_AGENT_SUPPORT.md).

## Privacy and Local Storage

- Shared knowledge lives in Markdown. Keep task plans and archives local by default. Check Git tracking before adding private notes: ignore rules do not hide previously committed files.
- Search uses keywords by default. An embedding profile enables hybrid search. Remote providers can receive documentation and code metadata; use `--search keyword` to skip embeddings.
- Indexes and session data live under `.dotdotgod/`. The [local context runtime](docs/spec/CONTEXT_EXECUTION.md) keeps long command results searchable so agents can retrieve excerpts. It is not a sandbox.

## Optional: Obsidian Traceability

Explore connections in the native global graph, filter relations and follow paths between documents. The [plugin guide](packages/obsidian/README.md) covers desktop requirements, export, privacy and limitations of the undocumented renderer APIs.

## Documentation

Start with [`docs/README.md`](docs/README.md), then use the area indexes:

- [Concepts](docs/concept/README.md)
- [Specs](docs/spec/README.md)
- [Tests](docs/test/README.md)
- [Architecture](docs/arch/README.md)
- [Reports](docs/report/README.md)

Common routes:

- [Project initializer](docs/spec/PROJECT_INITIALIZER.md)
- [Plan Mode](docs/spec/PLAN_MODE.md)
- [Project Load](docs/spec/LOAD_PROJECT.md)
- [Cross-agent support](docs/spec/CROSS_AGENT_SUPPORT.md)
- [Documentation structure](docs/arch/DOCS_STRUCTURE.md)

### How it works

- [How a documentation index gives an agent project memory](docs/post/document-directory-as-table-of-contents/ENGLISH.md)
- [How graph impact finds related documents](docs/post/how-graph-impact-finds-related-docs/ENGLISH.md)
- [When vector search helps](docs/post/docs-first-project-memory/ENGLISH.md)

Upgrading? See [adapter migration](docs/spec/ADAPTER_MIGRATION.md) and the [upgrade checklist](docs/spec/BREAKING_UPGRADE.md).

## Develop This Repository

Use source-checkout commands in this repository:

```bash
pnpm install
pnpm run generate
node packages/cli/bin/dotdotgod.mjs index .
node packages/cli/bin/dotdotgod.mjs validate . --include-local-memory --check-index
pnpm run verify
```

Run package dry-runs before release-style handoff:

```bash
pnpm run pack:dry-run
```

Test the Pi adapter from a checkout:

```bash
pi install /path/to/dotdotgod/packages/pi
```

## License

[Elastic License 2.0](LICENSE)
