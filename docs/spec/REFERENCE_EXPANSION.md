# Reference Expansion

## Purpose

Reference expansion resolves short user-written project-memory references from the dotdotgod graph index.

The feature avoids repeated full-repository `find` or `grep` scans. It reuses the structural graph in `.dotdotgod/graph.sqlite` to turn references such as `[[PLAN_MODE]]` into bounded, ranked project-memory candidates. `expand --no-write` uses only the current SQLite graph when available and never falls back to v15 JSON. Without a usable graph it uses the read-only file fallback.

## Commands

The CLI MUST provide explicit commands:

```bash
dotdotgod resolve <root> <ref> [--json] [--max-results n] [--include-archive]
dotdotgod expand <root> [--json] [--max-results n] [--include-archive] [--with-impact] [--fuzzy] [--no-write] [--scope all|shared] [--] <prompt>
```

`resolve` resolves one reference string. The input MAY include `[[...]]`, but the wrapper is not required.

`expand` scans the prompt for `[[...]]` references and resolves each target independently. If a wiki-style alias is present, such as `[[PLAN_MODE|plan mode]]`, the target before `|` is resolved.

`expand --fuzzy` MAY also extract conservative natural-language references from the prompt as an optional recall helper. Fuzzy extraction is not an authoritative traceability or rigor mechanism; exact `[[...]]` references, traceability blocks, docs indexes, and `graph impact` remain the rigorous paths. Fuzzy extraction MUST be opt-in for the CLI and SHOULD only use high-signal inputs such as uppercase identifiers (`PLAN_MODE`), path-like mentions (`docs/spec/PLAN_MODE.md`), quoted or backticked phrases, or strong aliases already present in indexed graph nodes. Low-signal ordinary words such as `plan`, `test`, `docs`, or `version` MUST NOT produce confident matches by themselves.

Fuzzy low-signal terms MUST be configurable through project config while preserving a built-in default list. The config shape is:

```json
{
  "referenceExpansion": {
    "fuzzy": {
      "lowSignal": {
        "add": ["issue"],
        "remove": ["version"]
      }
    }
  }
}
```

The effective set MUST start with built-in defaults, remove normalized `remove` entries, then add normalized `add` entries. Matching is case-insensitive and de-duplicated. Invalid low-signal config MUST be reported by validation and runtime fuzzy expansion MUST fall back to defaults rather than crash.

Both commands MUST expose help through `--help`, `-h`, and `help` without refreshing the graph cache. In `expand` and `query`, `--` ends option and help-token parsing: later tokens, including literal `help`, `-h`, `--help`, and option-like text, are operands.

## Index Reuse

By default, the commands use the shared dotdotgod index through the lazy-refresh path used by `resolve`, `expand`, and `graph`.

When the index is missing, stale, or schema-mismatched, the command MAY refresh `.dotdotgod/` before returning output. JSON output MUST include refresh metadata so callers can see whether the cache changed.

The resolver MUST NOT create a separate persistent database or require embedding/vector search.

`expand --no-write --scope shared` reads only an existing, schema-compatible graph cache and never builds or refreshes it. `--no-write` cannot be combined with `--with-impact`. A cold repository or incompatible cache returns `ok: true` and `refs: []` in JSON (exit 0). `--scope shared` filters candidates before ranking and excludes local-scope memory, plan/archive paths, hidden entries, and secret-like paths even if `--include-archive` is present.

## Matching

The resolver MUST build candidates from indexed graph nodes rather than scanning all repository files at command time.

Candidate aliases SHOULD include:

- project-relative file path;
- file basename;
- basename without `.md` or source extension;
- path suffixes such as `spec/PLAN_MODE`;
- markdown heading title and anchor aliases when heading nodes are available.

Alias comparison MUST be case-insensitive. It MUST treat spaces, `_`, and `-` as equivalent, and it MUST allow `.md` omission for markdown files.

## Ranking and Ambiguity

Results MUST be bounded by `--max-results`, defaulting to a small agent-facing limit.

Ranking SHOULD prefer:

1. exact path and exact basename matches;
2. normalized alias matches;
3. heading matches;
4. README-routed or curated-index candidates;
5. higher-priority dotdotgod memory areas;
6. current docs/spec, docs/arch, docs/test, and docs/plan files ahead of archive bodies.

If multiple candidates have close scores, output MUST mark the reference as ambiguous rather than imply a single authoritative choice. JSON output MUST include candidate scores and reasons.

## Archive Policy

Archive bodies under `docs/archive/**` MUST be excluded by default, except for the README directly under `docs/archive/` as the archive map. `--include-archive` MAY include archive bodies in the candidate set.

## Output

JSON output MUST include:

- `ok`;
- `command`;
- `root`;
- `status`;
- `metadata`;
- `refs`;
- omitted counts.

Each resolved reference SHOULD include:

- original input;
- normalized query;
- `source` (`explicit` or `fuzzy`) when produced by `expand`;
- fuzzy confidence and reasons when applicable;
- candidates;
- top candidate when present;
- `ambiguous` boolean;
- omitted candidate count.

Human output MUST stay compact and include candidate paths, scores, and ambiguity markers.

## Impact Expansion

`expand --with-impact` MAY attach a compact impact report for the top file candidate of each resolved reference. The impact output MUST remain bounded and MUST use the same archive policy as graph impact reports.

## Adapter Workflow Adoption

Agent load and planning workflows MAY prefer `dotdotgod expand` before broad `grep` or `find` scans when the user prompt contains explicit `[[...]]` project-memory references, and MAY use `expand --fuzzy` for high-signal natural-language references as a convenience recall layer. This preference MUST remain scoped to reference resolution; fuzzy matches MUST NOT replace explicit references or traceability evidence, and `grep` and `find` remain valid fallback and raw source text-search tools.

Pi Plan Mode MAY run `expand --with-impact` during context shaping for explicit `[[...]]` refs and MAY run `expand --fuzzy --with-impact` when nonblank text remains outside explicit references. Pi does not gate retrieval on capitalization, language, or quotes. The CLI selects candidates. Claude Code and Codex hook examples MAY remind users or agents to run `expand`, but hooks MUST remain optional/advisory guardrails and MUST NOT block `grep` or `find`.

Decision-model `refs` are optional, non-authoritative hints: at most three distinct exact paths from the bounded shared decision map, with unsafe or unlisted entries dropped. Prefetch may use them as seeds for read-only shared expansion. They never replace user `[[...]]` references or traceability evidence. See [Decision Config](DECISION_CONFIG.md).

## Traceability



<!-- dotdotgod:traceability-links:start version=1 source=json-dotdotgod -->
<!-- generated: do not edit manually -->

### Traceability Links

- Implemented by:
  - [packages/cli/src/core.mjs](../../packages/cli/src/core.mjs)
  - [packages/pi/extensions/plan-mode/index.ts](../../packages/pi/extensions/plan-mode/index.ts)
  - [packages/pi/extensions/plan-mode/utils.ts](../../packages/pi/extensions/plan-mode/utils.ts)
  - [packages/cli/src/reference/resolve.mjs](../../packages/cli/src/reference/resolve.mjs)
  - [packages/cli/src/context/decision.mjs](../../packages/cli/src/context/decision.mjs)
- Verified by:
  - [packages/cli/test/core.test.mjs](../../packages/cli/test/core.test.mjs)
  - [packages/cli/test/e2e.test.mjs](../../packages/cli/test/e2e.test.mjs)
  - [packages/pi/test/plan-mode-utils.test.ts](../../packages/pi/test/plan-mode-utils.test.ts)
  - [docs/test/REFERENCE_EXPANSION.md](../test/REFERENCE_EXPANSION.md)
  - [packages/cli/test/decision-readonly.test.mjs](../../packages/cli/test/decision-readonly.test.mjs)
  - [packages/cli/test/context/decision.test.mjs](../../packages/cli/test/context/decision.test.mjs)
- Related docs:
  - [docs/spec/CLI_INTERFACE.md](CLI_INTERFACE.md)
  - [docs/spec/LOAD_PROJECT.md](LOAD_PROJECT.md)
  - [docs/concept/CONTEXT_CURATION.md](../concept/CONTEXT_CURATION.md)
  - [docs/spec/DECISION_CONFIG.md](DECISION_CONFIG.md)
- Design decisions:
  - [docs/arch/VALIDATION_ARCHITECTURE.md](../arch/VALIDATION_ARCHITECTURE.md)

<!-- dotdotgod:traceability-links:end -->

```json dotdotgod
{"kind":"spec","implementedBy":["packages/cli/src/core.mjs","packages/pi/extensions/plan-mode/index.ts","packages/pi/extensions/plan-mode/utils.ts","packages/cli/src/reference/resolve.mjs","packages/cli/src/context/decision.mjs"],"verifiedBy":["packages/cli/test/core.test.mjs","packages/cli/test/e2e.test.mjs","packages/pi/test/plan-mode-utils.test.ts","docs/test/REFERENCE_EXPANSION.md","packages/cli/test/decision-readonly.test.mjs","packages/cli/test/context/decision.test.mjs"],"relatedDocs":["docs/spec/CLI_INTERFACE.md","docs/spec/LOAD_PROJECT.md","docs/concept/CONTEXT_CURATION.md","docs/spec/DECISION_CONFIG.md"],"designDecisions":["docs/arch/VALIDATION_ARCHITECTURE.md"]}
```
