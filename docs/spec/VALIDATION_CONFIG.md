# Validation Config

## Purpose

The dotdotgod CLI supports project-level configuration for markdown validation size budgets. Projects can keep the default 200-line and 10,000-character limits, raise or lower them, or exempt explicit paths from size checks when an index or generated reference is intentionally large.

This config controls only the size-budget checks. Exempted files remain subject to naming, traceability, link, anchor, README, plan/archive shape, gitignore, and optional stale-index checks.

## Validation Tiers

- **Tier 1:** all selected managed Markdown receives link and anchor checks (when enabled) and shared-to-local reference checks. Targets are checked using raw path segments and real workspace containment before reading. Unsafe paths are not followed.
- **Tier 2:** adds directory/file naming, numbered-series guidance where applicable, size budgets, and README index checks. With `docs` or a nested root, strict checks apply under that root, not to external exact files or subtrees. At `.`, they apply inside selected managed `dir/**` areas such as `spec/**`, not to general root/package Markdown merely included by the catch-all.

Safety exclusions and skipped local subtrees are pruned before naming checks. `--include-local-memory` adds local docs and checks task slugs under the resolved plan and archive routes. Eligible files explicitly required for traceability can be selected even without that flag. Required traceability is independent of tier: by default it covers the root's `spec/**`, except README indexes. Explicit `traceability.required` and `traceability.exclude` control that requirement.

## Config File

Validation policy lives in the optional root `dotdotgod.config.json` file alongside memory, traceability, and impact ranking policy. Use `dotdotgod config <root>` to inspect the resolved policy or `dotdotgod config init <root>` to create an editable default config.

## Config Shape

```json
{
  "validation": {
    "markdown": {
      "maxLines": 200,
      "maxChars": 10000,
      "exclude": []
    }
  }
}
```

Fields:

- `maxLines`: positive integer line budget for markdown files. Default: `200`.
- `maxChars`: positive integer character budget for markdown files. Default: `10000`.
- `exclude`: array of exact repository-relative paths, `/**` subtree patterns, or `**/suffix` patterns that skip only `FILE_TOO_LONG` and `FILE_TOO_LARGE` checks.

All path fields are arrays. Scalar path settings are invalid and validation should report them for repair.

## Behavior

- If `validation` is absent, the CLI uses `maxLines: 200`, `maxChars: 10000`, and no size-check excludes.
- If `validation.markdown` is absent, markdown validation uses those same defaults.
- `dotdotgod validate --max-lines <n>` and `--max-chars <n>` override configured numeric budgets for that invocation.
- `validation.markdown.exclude` applies when CLI numeric overrides are used.
- Invalid config is reported by `dotdotgod validate` and `dotdotgod config`. Runtime commands fall back to the default policy so graph, Load, and query routing remain usable.
- Generated traceability-link regions and canonical `json dotdotgod` blocks are excluded before line and character budgets are measured. When metadata is present, `## Traceability` headings and adjacent blank lines are also excluded; surrounding prose and other sections remain counted. The preceding body line's newline is preserved.
- `FILE_TOO_LONG` and `FILE_TOO_LARGE` errors include a repair prompt that names the matched memory area and role, and tells agents to split the oversized document into focused files by documentation area and role while updating the nearest README index.
- Markdown size budgets encourage focused specs and test docs, but size validation does not classify micro-specs or enforce semantic coverage.

## Example: Exempt an Archive Index

```json
{
  "validation": {
    "markdown": {
      "maxLines": 200,
      "maxChars": 10000,
      "exclude": ["docs/archive/README.md"]
    }
  }
}
```

This keeps the default markdown budgets for normal docs while allowing the archive history map to grow beyond the default size. The archive README receives all non-size validation checks.

## Traceability



<!-- dotdotgod:traceability-links:start version=1 source=json-dotdotgod -->
<!-- generated: do not edit manually -->

### Traceability Links

- Implemented by:
  - [packages/cli/src/core.mjs](../../packages/cli/src/core.mjs)
  - [packages/cli/src/validate/run.mjs](../../packages/cli/src/validate/run.mjs)
- Verified by:
  - [packages/cli/test/core.test.mjs](../../packages/cli/test/core.test.mjs)
  - [packages/cli/test/e2e.test.mjs](../../packages/cli/test/e2e.test.mjs)
  - [docs/test/VALIDATION_CONFIG.md](../test/VALIDATION_CONFIG.md)
  - [packages/cli/test/flexible-validation.test.mjs](../../packages/cli/test/flexible-validation.test.mjs)
- Related docs:
  - [docs/spec/CONFIG_COMMAND.md](CONFIG_COMMAND.md)
  - [docs/spec/CLI_INTERFACE.md](CLI_INTERFACE.md)
  - [docs/spec/MEMORY_AREA_CONFIG.md](MEMORY_AREA_CONFIG.md)
- Design decisions:
  - [docs/arch/VALIDATION_ARCHITECTURE.md](../arch/VALIDATION_ARCHITECTURE.md)
  - [docs/arch/DOCS_STRUCTURE.md](../arch/DOCS_STRUCTURE.md)

<!-- dotdotgod:traceability-links:end -->

```json dotdotgod
{"kind":"spec","implementedBy":["packages/cli/src/core.mjs","packages/cli/src/validate/run.mjs"],"verifiedBy":["packages/cli/test/core.test.mjs","packages/cli/test/e2e.test.mjs","docs/test/VALIDATION_CONFIG.md","packages/cli/test/flexible-validation.test.mjs"],"relatedDocs":["docs/spec/CONFIG_COMMAND.md","docs/spec/CLI_INTERFACE.md","docs/spec/MEMORY_AREA_CONFIG.md"],"designDecisions":["docs/arch/VALIDATION_ARCHITECTURE.md","docs/arch/DOCS_STRUCTURE.md"]}
```
