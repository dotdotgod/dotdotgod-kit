# Specs

- `OBSIDIAN_PLUGIN.md`: vault-relative export, desktop plugin behavior, safety, lifecycle, and release contract.

- [`CONTEXT_STORAGE.md`](CONTEXT_STORAGE.md): FTS ingestion, persisted schema, and store recovery.
- [`CONTEXT_ADAPTER_RUNTIME.md`](CONTEXT_ADAPTER_RUNTIME.md): workflow tools, packaged runtime, and hook routing.
- `CONTEXT_RETENTION.md`: fixed 24-hour SQLite content/job/impact (`pending`, `plan_notices`, and `load_state`) lifetime, fast read-only path, supported schemas, and cleanup contract.

Use this area for behavior specs, API contracts, and product requirements.

Start here when you need the behavior contract for a command, adapter workflow, config field, or validation rule. Use `docs/test/` for how behavior is verified and `docs/arch/` for why it is implemented that way.

For projects using the dotdotgod CLI, `docs/spec/**` has two default roles. It is stable shared/fresh project memory through the memory-area policy, and behavior specs under it are validated for fenced `json dotdotgod` traceability blocks as the final section. The default enforced path is `docs/spec/**` except README files, and projects can customize memory classification with `memory.areas` or override traceability enforcement paths with optional traceability config. The CLI owns the schema and prints property-level repair guidance when validation fails.

For traceability, treat the `json dotdotgod` block as the source of truth. Generated Markdown links are a reading aid. `dotdotgod validate` reports generated-link or compact-JSON drift, and `dotdotgod traceability links <root> --write` repairs generated sections and compact JSON.

## Config Overview

Project-level config is optional and lives in `dotdotgod.config.json`. Use `dotdotgod config <root>` to inspect the resolved policy and `dotdotgod config init <root>` to create an editable default file. Focused config specs:

- `MEMORY_AREA_CONFIG.md`: `memory.areas`, including shared/local scope, fresh/stale freshness, priorities, and archive-body inclusion.
- `TRACEABILITY_CONFIG.md`: `traceability.required` and `traceability.exclude` paths for validation enforcement.
- `VALIDATION_CONFIG.md`: `validation.markdown` line/character budgets and size-check excludes.
- `IMPACT_RANKING_CONFIG.md`: fixed weighted-PPR plus memory scoring, strict `impactRanking.semantic` inputs, request-local vector candidates, score diagnostics, and compact text/YML output.
- `REFERENCE_EXPANSION.md`: `referenceExpansion.fuzzy.lowSignal.add/remove` for fuzzy prompt matching.
- `CONFIG_COMMAND.md`: config discovery, JSON output, initialization, invalid-config fallback, and user-facing repair behavior.
- `CONTEXT_EXECUTION.md`: local execution, FTS5 retrieval, MCP `roots/list`, unbound `sessionBound` guidance, output safety, and non-blocking hook routing.
- `TOOL_RESPONSES.md`: Markdown presentation, structured programmatic access, migration, and graph-impact exclusions.
- `PI_CONTEXT_TOOL_SELECTION.md`: host-managed MCP selection, envelopes and bounded results, public SDK tests, and permission boundaries.
- `CONTEXT_SEARCH_RECOVERY.md`: failure diagnostic queries, bounded wildcard browsing, and evidence limits.
- `CONFIG_TEMPLATES.md`: initialization-only built-in/custom templates, global default selection, shadowing, and fallback behavior.
- `EMBEDDING_CONFIG.md`: global/project embedding profiles, local and remote providers, credentials, consent, and cache invalidation.
- `DECISION_CONFIG.md`: optional load triage profiles, remote trust and credentials, and read-only prefetch.

## Index

- [`BREAKING_UPGRADE.md`](BREAKING_UPGRADE.md): upgrade checklist for removed config and APIs, Pi sessions, and safe SQLite recovery.
- [`AGENT_INTEGRATIONS.md`](AGENT_INTEGRATIONS.md): native adapter entrypoints and host-specific behavior.
- [`ADAPTER_PACKAGING.md`](ADAPTER_PACKAGING.md): distribution and installer boundaries.
- [`ADAPTER_MIGRATION.md`](ADAPTER_MIGRATION.md): migration to the unified runtime and approval-gated 0.12.0 retirement runbook.

- `ANTIGRAVITY_ADAPTER.md`: native Antigravity plugin layout, `dotdotgod_context` MCP, non-blocking advisory impact hooks, and Option C-2 `/plan` sync.
- `NATIVE_PLAN_STORAGE.md`: opt-in Claude/Codex native plan storage, Antigravity Option C-2 read-only `/plan` observation, and host permission boundaries.
- `OPENCODE_ADAPTER.md`: OpenCode V2 native planning, MCP and advisory impact contract.
- `ADVISORY_IMPACT.md`: unified all-6-adapter non-blocking `.dotdotgod/context/impact.sqlite` v3 pending/load state, clearance, and unbound MCP guidance.
- `REFERENCE_SCOPE_VALIDATION.md`: shared-to-local Markdown and inline-code dependency errors with layout-example exemptions.
- `README.md`: specs documentation scope and local table of contents.
- `PROJECT_INITIALIZER.md`: project initializer scaffold, CLI options, overwrite policy, and docs contract.
- `PLAN_MODE.md`: compatibility route for Plan Mode behavior docs.
- `plan-mode/README.md`: `/dd:plan`, safe planning restrictions, context shaping, concise plan review choice, and execution tracking.
- `PLAN_MODE_TOOL_SETTINGS.md`: optional Plan Mode extra tool allowlist settings and prompt requirements.
- [`LOAD_PROJECT_ROUTING.md`](LOAD_PROJECT_ROUTING.md): documentation map selection and focused retrieval.
- [`DECISION_CLASSIFIERS.md`](DECISION_CLASSIFIERS.md): typed provider routing and answer validation.
- [`DECISION_TRANSPORT.md`](DECISION_TRANSPORT.md): outbound decision requests and trust boundaries.
- [`ANTIGRAVITY_HOOKS.md`](ANTIGRAVITY_HOOKS.md): advisory hooks, Load, and native plan observation.
- [`HERMES_ADVISORY_IMPACT.md`](HERMES_ADVISORY_IMPACT.md): advisory persistence, review clearance, and delegation.
- `LOAD_PROJECT.md`: advisory project-memory loading, Pi tool lifecycle, and `/dd:load` behavior.
- `MEMORY_AREA_CONFIG.md`: optional config for shared/local and fresh/stale memory-area policy.
- `TRACEABILITY_CONFIG.md`: optional config for traceability enforcement paths, generated-link drift checks, and repair flow.
- `VALIDATION_CONFIG.md`: optional config for markdown validation size budgets and explicit size-check exclusions.
- `IMPACT_RANKING_CONFIG.md`: fixed `graph impact` PPR/memory policy, request-local vector overlay controls, non-blocking compatibility behavior, score breakdowns, and compact text/YML output.
- `CONFIG_COMMAND.md`: CLI behavior for inspecting and initializing project-level dotdotgod config files.
- `cli/README.md`: focused CLI specs for adapter installation, discovery/help, local multilingual query and vector cache, graph impact, traceability links, and plan commands.
- `CLI_INTERFACE.md`: compatibility route for the legacy monolithic CLI interface spec; new behavior belongs under `cli/`.
- `REFERENCE_EXPANSION.md`: CLI reference resolution and prompt-time expansion from the dotdotgod graph/index.
- `CROSS_AGENT_SUPPORT.md`: cross-agent support contract for Pi, OpenCode, Claude Code, Codex, Antigravity, Hermes, and shared docs workflows.
- `HERMES_ADAPTER.md`: native CLI/gateway adapter, per-session MCP routing, Path 1 non-blocking advisory impact, and limits without Plan Mode.
- `WORKSPACE_VERIFICATION.md`: root verification, cache, pre-push, and package verify contract behavior.
