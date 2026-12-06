# Validation Config Tests

## Purpose

These checks cover configurable markdown validation size budgets and path-specific size-check exclusions.

## Automated Coverage

`packages/cli/test/core.test.mjs` verifies:

- the generated default config template includes `validation.markdown.maxLines`, `maxChars`, and `exclude`
- valid validation config is loaded from `dotdotgod.config.json`
- invalid max-line, max-character, and exclude settings are reported by the shared config validator
- invalid validation config falls back to default policy at runtime
- traceability size stripping excludes the heading and adjacent blank lines regardless of padding, while retaining prose and other sections

`packages/cli/test/e2e.test.mjs` verifies:

- an oversized markdown file fails default validation with `FILE_TOO_LARGE`
- markdown size errors include a repair prompt that names the matched memory area and role and asks the agent to split the document by area/role
- `validation.markdown.exclude` skips only markdown size checks for a matching path
- configured `maxChars` and `maxLines` change validation budgets
- CLI `--max-chars` overrides a configured character budget for one invocation
- `dotdotgod config init` writes validation defaults
- invalid validation config is surfaced by `dotdotgod config` without refreshing `.dotdotgod/`

## Flexible Path Fixtures

```bash
node --test packages/cli/test/flexible-validation.test.mjs
```

- Compare strict checks under the default or nested root with Tier 1 for external files and subtrees, even when the primary is missing.
- At `.`, general workspace Markdown can be lowercase or long but still fails on broken links or shared-to-local references. Strict managed subtrees retain naming, size and README checks; required specs still need traceability. Skipped local and safety-excluded directories do not produce naming errors. Check slugs under resolved plan and archive routes with `--include-local-memory`.
- Check real containment before reading link and anchor targets, including reference links. Assert byte identity for `traceability links --check` and assert `--write` changes only generated links and compact JSON in eligible files. Exclusions, unsafe targets, multiply linked files and alias-only write paths must not be modified.

## Manual Smoke

```bash
node packages/cli/bin/dotdotgod.mjs config . --json
node packages/cli/bin/dotdotgod.mjs validate . --include-local-memory
node packages/cli/bin/dotdotgod.mjs validate . --include-local-memory --max-chars 12000
```

To exempt only the archive map from markdown size checks, add:

```json
{
  "validation": {
    "markdown": {
      "exclude": ["docs/archive/README.md"]
    }
  }
}
```

The exemption should not be used for general docs that can be split into focused files.

For focused behavior contracts, use validation as a structural check only. Review traceability links and verification commands separately to judge whether the behavior is meaningfully covered.
