# Memory Area Config Verification

## Commands

```bash
pnpm --filter @dotdotgod/cli test
node packages/cli/bin/dotdotgod.mjs query . "memory area configuration" --limit 5 --json
node packages/cli/bin/dotdotgod.mjs validate . --include-local-memory
```

## Flexible Path Fixtures

```bash
node --test packages/cli/test/flexible-{paths,corpus}.test.mjs
node --test --experimental-strip-types packages/pi/test/flexible-doc-paths.test.ts
```

| Layout | Expected evidence |
| --- | --- |
| Default `docs` | Legacy `docs/` map and plan/archive defaults. |
| `docs/team` | One root prefix, stable `docs` area ID, nested excludes even with `load: {}`. |
| `handbook` plus external areas | Exact Markdown and subtree files appear even when the primary is missing. |
| Workspace `.` | One root README, Markdown-only catch-all and root-relative `plan`/`archive`. |

Verify safe internal normalization and canonical alias deduplication. Reject escapes, dangling or looping paths, secret/reserved paths, and unsafe raw components even if lexical cancellation would hide them. Verify explicit safe dot-path opt-in does not enable unrelated hidden paths.

## Smoke Checks

- Confirm projects without `dotdotgod.config.json` keep the default shared/local and fresh/stale memory policy, including the final `docs/**` catch-all.
- Confirm ignored files under configured local exact/`/**` roots are discovered directly while disabled archive bodies and broad suffix-only local patterns are not walked.
- Confirm configured fixtures classify shared memory, local memory, fresh memory, stale memory, archive map, and archive body correctly.
- Confirm configured fixtures preserve optional memory-area `description` and `clarify` metadata in resolved config output.
- Confirm invalid config, including malformed fuzzy low-signal add/remove arrays and invalid memory-area clarity metadata, produces validation errors without crashing runtime commands.
- Confirm archive bodies remain excluded from the default graph index, Load tree, and vector corpus under their respective default policies.
- Confirm CLI map, ordinary MCP load and documentation query honor configured exclusions while `config` preserves memory-area and reference-expansion metadata. With explicit `[]`, ordinary MCP can map local docs; Pi `/dd:load` stays shared-only.
- Confirm `load.documentationSummary.exclude` defaults to `docs/plan` and `docs/archive`, remains independent from local-memory areas, accepts an explicit empty list, and rejects invalid objects, non-arrays, absolute paths, traversal paths, and unsupported patterns.
- Confirm Pi recursively discovers sorted shared Markdown; no-argument loads render depth 5, focused loads render depth 3 with unique-file query results, and both omit plan/archive bodies by default.
- Confirm Plan Mode automatic compact loads use empty focus, skip semantic query, and apply the same root documentation-exclusion array and fallback defaults as explicit Pi loads.
- Confirm legacy `planMode.writablePaths` is ignored and absent from normalized config. See [Native Plan Storage Verification](NATIVE_PLAN_STORAGE.md) for Pi write boundaries.
- Confirm arbitrary legacy `load.pinnedPaths`/`load.pinnedBodies` values are non-blocking, normalize to empty arrays, and do not alter full or compact Load output.
