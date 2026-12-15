# Extension Architecture

## Package Shape

`@dotdotgod/pi` is a Pi package that exposes resources through the `pi` manifest in `package.json`.

```json
{
  "pi": {
    "skills": ["./skills"],
    "extensions": ["./extensions"],
    "prompts": []
  }
}
```

Pi core packages are peer dependencies and are not bundled into the tarball. `@dotdotgod/cli` is the sole runtime dependency; npm/Pi installs resolve it from the declared version rather than embedding another runtime.

## Package Distribution Metadata

The npm package is published as `@dotdotgod/pi`.

Distribution metadata:

- `publishConfig.access` is `public`.
- `pack:dry-run` runs `pnpm pack --dry-run --json`.
- Keywords cover Pi packages, agent memory, documentation, skills, extensions, Plan Mode, and project/context loading.
- Tarballs contain dotdotgod-owned `skills/`, `extensions/`, package metadata, and license files; runtime dependency bodies are installed by the package manager from declared dependencies.
- Pi peer dependencies remain unbundled and are resolved by the host Pi installation.
- `@dotdotgod/cli` is a package dependency used by Pi extensions as a source-checkout, package-local, then global CLI fallback chain.
- Pi resolves `@dotdotgod/cli/bin/dotdotgod.mjs` with the `mcp` argument through the host MCP API, without forwarding aliases or duplicate schemas. Extensions import `@dotdotgod/cli/decision`, `/impact`, and `/memory/config` for in-process policy/state. See [CLI exports](../../packages/cli/README.md#package-exports).
- Subagent tools, skills, prompts, and agent definitions are not supplied by this adapter.



See [Pi extension resources](PI_EXTENSION_RESOURCES.md) for extension responsibilities and generated resources.

## Prompt Layer

Extension prompts act as runtime safety and workflow layers.

They may repeat a small amount of `AGENTS.md` workflow guidance because project docs are user-editable and may be missing or customized.

Plan Mode prompts must match runtime permissions: source/code/config mutation is forbidden, plan/archive markdown updates are allowed, and optional external tools appear only when active.

Prompt content should:

- enforce runtime restrictions where needed
- point the agent to `AGENTS.md`, `docs/README.md`, and relevant docs indexes
- stay generic across project types
- avoid project-specific stack or folder assumptions

## State and Persistence

Plan Mode registers handlers once per extension instance. Input, tool and lifecycle handlers share the same session state. Execution evidence rules interpret observations; the controller owns attempt state and decides when evidence applies.

`plan-mode` persists custom session entries for its authoritative lifecycle state, todos, review-prompt eligibility, prompt tier, active plan path, touched plan/archive paths, latest planning request, pending inline planning request delivery, one-time advisory-context state, pending impact-check files, and recent completed impact-check records. Restored lifecycle snapshots are normalized before Plan Mode-owned tools and status are synchronized; `off` and `executing` never restore planning-only active tools. The global project-memory extension separately persists automatic assessment, hidden-instruction delivery, and pending-load state and restores only the latest state reachable from `ctx.sessionManager.getBranch()`. Discussion-queue state is read from the active plan artifact instead of a sidecar or opaque session object. `decision-wizard.ts` owns ephemeral draft state and batch answer data; `components/decision-wizard.ts` owns keyboard navigation and wrapping/scrolling; `controllers/decision-wizard.ts` owns native editor dialogs, equivalent sequential fallback, and saved-plan snapshot checks. Only final confirmation returns a batch to the agent follow-up, which updates durable markdown. Cancel discards drafts; lifecycle generations, shutdown/branch invalidation, active-plan checks, and exact markdown snapshots reject stale results. The independent execution review also rejects changed plan snapshots.


## Related Behavior and Verification

- Behavior specs: [`docs/spec/PLAN_MODE.md`](../spec/PLAN_MODE.md), [`docs/spec/plan-mode/README.md`](../spec/plan-mode/README.md), [`docs/spec/LOAD_PROJECT.md`](../spec/LOAD_PROJECT.md), and [`docs/spec/CROSS_AGENT_SUPPORT.md`](../spec/CROSS_AGENT_SUPPORT.md).
- Verification docs: [`docs/test/README.md`](../test/README.md), [`docs/test/manual-smoke/PI_ADAPTER.md`](../test/manual-smoke/PI_ADAPTER.md), and [`docs/test/manual-smoke/CROSS_AGENT_ADAPTERS.md`](../test/manual-smoke/CROSS_AGENT_ADAPTERS.md).

## Search Architecture

Load navigation uses the configured documentation map. The shared Load service validates the docs root before map discovery. Focused Load uses the CLI's prepared-only policy: it reads existing outlines, matches committed `.dotdotgod/index.sqlite` vectors to current chunks, and embeds only the focus when that snapshot is ready. It neither refreshes indexes nor waits for writers. The flat exact-scan index is derived routing data, not project truth or part of the deterministic relationship graph.

Potential future additions include explicit search/status commands, graph-entity search, or an LLM-callable search tool. They should reuse the current query contract only when the behavior is stable rather than adding speculative provider or index abstractions.

The initializer should remain a conservative scaffold generator.
