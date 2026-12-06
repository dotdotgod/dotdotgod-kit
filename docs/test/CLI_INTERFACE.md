# CLI Interface Verification

## Scope

Verify baseline `dotdotgod` command discovery, version reporting, init/config/map command discovery, plan validation, and invalid `graph impact` guidance. The focused `map` behavior contract is verified through [`CLI_MAP.md`](CLI_MAP.md).

## Automated Coverage

`packages/cli/test/e2e.test.mjs` covers:

- Bare `dotdotgod`, `--help`, `-h`, and `help` print Help to stdout with exit `0`.
- Root Help starts with the AI-agent project-memory purpose, lists every supported command with a concise description, and routes to focused command Help without prescribing a workflow or making a global side-effect claim.
- `--version`, `-v`, and `version` print the package version to stdout with exit `0`.
- Unknown commands, removed graph subcommands such as `graph query`, and invalid options print diagnostics to stderr and exit `2`.
- `graph impact` requires `--changed <path>` and does not create `.dotdotgod/` when the argument is missing.
- Structured missing-argument output uses `ok: false` and `MISSING_CHANGED`; conflicting modes use `OUTPUT_MODE_CONFLICT`. Too many distinct changed paths fail before index refresh.
- Compact graph impact output remains opt-in and smaller than raw JSON.

## Impact And Index Fixtures

Use disposable roots and deterministic local embeddings; never race writers
against a shared cache. From the repository root:

```bash
node --test packages/cli/test/{index-git-freshness,index-cache-fastpath,index-atomic-publish,index-worker-structural}.test.mjs
node --test packages/cli/test/context/{mcp,impact-state}.test.mjs
```

- Freshness fixtures compare hashes and the rebuilt graph with live bytes and check cold materialization and matching-generation graph reuse. On an edited fixture, `status` and `validate --check-index` must detect stale bytes even with matching stat hints. Compare paths and bytes under `.dotdotgod/` before and after: no writes or new sidecars.
- Compare supported Git lookup with independent discovery after staged edits, reverts, local-area changes and symlink retargets. Count path probes, including forced seeds. Unsupported settings must fall back; a clean non-Git file with a matching high-resolution tuple must not be reopened on lazy lookup. Test an unrelated access change separately from loss of read access to a checked Markdown anchor: the latter must invalidate an MCP report hit.
- Publication fixtures exercise v15 ignore-before-build with legacy files untouched, atomic first publication, reader snapshots, writer crashes, lease revocation and input races. Verify corrupt/unsafe databases and siblings stay intact. A structural-only worker edit must publish without retrieval or advisory writes. Run `node --test packages/cli/test/graph-sqlite-*.test.mjs` for store compatibility and unchanged-owner assertions.
- For CLI/MCP parity, use equivalent independent project states and the same ordered seeds. Compare CLI `graph impact --compact` output with the stdio MCP `project_impact` compact summary, normalizing only fixture roots/transport framing. Check candidates, order, explanations, scores, warnings, omissions and semantic status, not the CLI JSON envelope or session fields. Check the first post-edit call reports refreshed and a safe repeated hit reports fresh, not refreshed.
- For clearance on a warmed report cache, exercise two session IDs at one root. Inspect `impact.sqlite` to confirm a hit clears only the caller's unchanged revisions; interleave a re-edit to prove compare-and-swap protects it. Abort on hits and misses, switch roots, and check an unbound call does not open the advisory store. Assert cache and work counters, not just identical summaries.

## Flexible Documentation Paths

Run these fixture suites from the repository root. They use disposable projects; do not rebuild the checkout’s index for these checks.

```bash
node --test packages/cli/test/flexible-{init,corpus,retrieval,hosts,graph}.test.mjs
```

- Init: compare all six bundled templates under `docs`, `docs/team`, `handbook` and `.` between CLI and POSIX fallback. Assert dry-run/no writes, repeat/no changes, byte-exact existing README preservation and root-conflict denial. Use `git check-ignore --no-index` to distinguish `plan/x.md` from `packages/app/plan/x.md`.
- Map and retrieval: compare canonical IDs across cold, prepared and worker refresh paths. Check external discovery with a missing primary, `./` rendering at `.`, policy changes, alias retargeting and unchanged code selection.
- MCP: check `documentationRoot`, dry-run and write confirmation; check canonical impact IDs and ordinary `project_load` selection under configured exclusions. Do not use Pi’s shared-only `/dd:load` as the ordinary MCP map oracle.
- Graph export: verify safe canonical endpoints, local/unsafe omissions and Markdown-only grouping at `.`; run `pnpm --filter @dotdotgod/obsidian run test` for vault payload and graph-path validation.

## Smoke Commands

Successful smoke commands:

```bash
pnpm --filter @dotdotgod/cli test
node packages/cli/bin/dotdotgod.mjs --help
node packages/cli/bin/dotdotgod.mjs --version
node packages/cli/bin/dotdotgod.mjs validate --help
node packages/cli/bin/dotdotgod.mjs init --help
node packages/cli/bin/dotdotgod.mjs config --help
node packages/cli/bin/dotdotgod.mjs config init --help
node packages/cli/bin/dotdotgod.mjs map --help
node packages/cli/bin/dotdotgod.mjs resolve --help
node packages/cli/bin/dotdotgod.mjs expand --help
node packages/cli/bin/dotdotgod.mjs graph impact --help
node packages/cli/bin/dotdotgod.mjs graph impact . --changed packages/cli/src/core.mjs --json
node packages/cli/bin/dotdotgod.mjs graph impact . --changed packages/cli/src/core.mjs --yml
node packages/cli/bin/dotdotgod.mjs graph impact . --changed packages/cli/src/core.mjs --compact
```

Expected-failure smoke command:

```bash
node packages/cli/bin/dotdotgod.mjs graph impact . --json
```

This command intentionally omits `--changed <path>` and should exit `2` with `error.code: "MISSING_CHANGED"` in JSON mode.
