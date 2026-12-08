# Advisory Impact State

All six adapters (Pi, OpenCode, Claude Code, Codex, Hermes, and Antigravity)
share non-blocking advisory impact state in `.dotdotgod/context/impact.sqlite`
(schema v3), keyed by validated host session and canonical project-relative
path. Legacy `.dotdotgod/context/runtime/*.json` files are ignored and neither
read nor migrated.

## Scope And Path Attribution

Only observed successful file edits inside an initialized project are tracked.
Paths outside canonical `realpath(root)`, dependency/cache/build directories
(`node_modules`, `.git`, `.dotdotgod`, `dist`, `build`, `coverage`), and
`<docRoot>/(plan|archive)` are excluded; `<docRoot>/post` remains tracked.
`docRoot` is resolved from `dotdotgod.config.json` `documentation.root` when
safe (non-symlink regular file `<= 256 KiB`, relative path without `.`-prefixed
segments, globs, control/bidi characters, or symlink escape), defaulting to
`docs`.

Hook entrypoints validate `sessionId` / `conversationId` strictly against
`validateSessionId` and fail open (`null` / no-op `{}`) when missing or
invalid. `default` is reserved and rejected case-insensitively; there is no
fallback or hash substitution.

## Schema v3 And Delivery Cadence

Node and Hermes require a complete WAL v3 `impact.sqlite` with `load_state`,
`pending`, and `plan_notices`. The first access (including status) upgrades known unversioned
legacy layouts after taking a SQLite backup. Unknown layouts are never repaired
by guessing. See [upgrade and recovery](BREAKING_UPGRADE.md#recover-an-incompatible-store). All three tables use the fixed 24-hour non-sliding
[retention policy](CONTEXT_RETENTION.md).

- `pending(session, path, revision, fingerprint, created_at, expires_at, notified)`:
  records observed edits (`notified = 0` on mark/re-edit).
- `plan_notices(session, fingerprint, notified, created_at, expires_at)`: tracks
  Antigravity native `/plan` artifact hashes for one-time save advisories
  without storing `$HOME` paths.

Node and Hermes share the load-state DDL:

```sql
CREATE TABLE IF NOT EXISTS load_state (
  session TEXT PRIMARY KEY,
  assessed INTEGER NOT NULL DEFAULT 0 CHECK (assessed IN (0,1)),
  loaded INTEGER NOT NULL DEFAULT 0 CHECK (loaded IN (0,1)),
  notified INTEGER NOT NULL DEFAULT 0 CHECK (notified IN (0,1)),
  skip_count INTEGER NOT NULL DEFAULT 0 CHECK (skip_count >= 0),
  last_prompt_hash TEXT,
  inflight_token TEXT,
  inflight_until INTEGER NOT NULL DEFAULT 0 CHECK (inflight_until >= 0),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK (expires_at > created_at)
);
```

Read-only access (`write=false`; `write=False` in Hermes) makes zero WAL or DDL
writes. Write transactions purge expired rows across all three
tables. Load triage uses short transactions to claim and finish an assessment,
with no SQLite lock held during the model request or prefetch. `markLoaded()`
clears the assessment lease without extending an existing expiry. Pi keeps
load state in branch entries; Hermes keeps it in its in-memory `Session`.

Pending state is strictly advisory across all six adapters and NEVER blocks
edits, tests, builds, lint, commits, pushes, publishes, or other tools. Host
permissions and planning restrictions remain independent.

- Pi, OpenCode, Claude Code, Codex, and Hermes emit ephemeral per-turn
  `impactReminder` advisories while `count > 0` (Claude Code and Codex
  `PostToolUse` also emit one transition notice when pending moves `0 -> >0`).
- Antigravity `PreInvocation` claims unnotified rows once via atomic
  `claimUnnotified` (`notified: 0 -> 1`) because Antigravity persists
  `injectSteps` in trajectory.
- Display paths are sanitized (post-JSON `\uXXXX` escaping for C1/line-separator/bidi
  controls, 200-char cap, max 8 shown) and framed as untrusted data.

## Review Clearance And Unbound MCP

- Session-bound MCP adapters (Pi, OpenCode, Hermes): `project_impact` receives
  the session identity (`DOTDOTGOD_SESSION_ID`, `contextSessionId`, or
  `session_resume`) and uses optimistic CAS (`withImpactReview`) to clear only
  successfully reviewed, unchanged revisions. Failed, cancelled, or concurrently
  re-edited paths remain pending. `impact_status` reports `{ ok, count, pending,
  truncated, sessionBound: true }` without running a review.
- Hook-cleared adapters (Claude Code, Codex, Antigravity): successful
  `PostToolUse` for allowlisted `dotdotgod_context` `project_impact` clears
  requested paths via `clearPaths`; failed tool results retain pending state.
- Unbound stdio MCP calls (`sessionBound: false`): `impact_status` and
  `project_impact.impactStatus` return `sessionBound: false` with a single-line
  static `guidance` (`<= 120` chars, no path/session leakage) and do not open or
  create `impact.sqlite`. `guidance` is omitted when `sessionBound: true`.
- Pi registers its context MCP connection with the active session working
  directory as both `cwd` and `DOTDOTGOD_PROJECT_ROOT` so a parent executor's
  root cannot redirect another project's store.

Pending records expire after 24 hours; expiry never proves a review succeeded.

## Traceability



<!-- dotdotgod:traceability-links:start version=1 source=json-dotdotgod -->
<!-- generated: do not edit manually -->

### Traceability Links

- Implemented by:
  - [packages/cli/src/context/impact-path.mjs](../../packages/cli/src/context/impact-path.mjs)
  - [packages/cli/src/context/impact-state.mjs](../../packages/cli/src/context/impact-state.mjs)
  - [packages/cli/src/context/hook-state.mjs](../../packages/cli/src/context/hook-state.mjs)
  - [packages/cli/src/context/hooks.mjs](../../packages/cli/src/context/hooks.mjs)
  - [packages/cli/src/context/hooks-antigravity.mjs](../../packages/cli/src/context/hooks-antigravity.mjs)
  - [packages/cli/src/context/server.mjs](../../packages/cli/src/context/server.mjs)
  - [packages/pi/extensions/context-tools/index.ts](../../packages/pi/extensions/context-tools/index.ts)
  - [packages/cli/assets/adapters/hermes/impact.py](../../packages/cli/assets/adapters/hermes/impact.py)
  - [packages/cli/src/primitives.mjs](../../packages/cli/src/primitives.mjs)
- Verified by:
  - [packages/cli/test/context/impact-state.test.mjs](../../packages/cli/test/context/impact-state.test.mjs)
  - [packages/cli/test/context/hooks.test.mjs](../../packages/cli/test/context/hooks.test.mjs)
  - [packages/cli/test/context/hooks-antigravity.test.mjs](../../packages/cli/test/context/hooks-antigravity.test.mjs)
  - [packages/cli/test/context/mcp.test.mjs](../../packages/cli/test/context/mcp.test.mjs)
  - [packages/pi/test/context-root-isolation.test.ts](../../packages/pi/test/context-root-isolation.test.ts)
  - [packages/pi/test/context-execution-gates.test.ts](../../packages/pi/test/context-execution-gates.test.ts)
  - [packages/cli/test/adapters/hermes/test_runtime.py](../../packages/cli/test/adapters/hermes/test_runtime.py)
- Related docs:
  - [docs/spec/CONTEXT_EXECUTION.md](CONTEXT_EXECUTION.md)
  - [docs/spec/CONTEXT_RETENTION.md](CONTEXT_RETENTION.md)
  - [docs/spec/ANTIGRAVITY_ADAPTER.md](ANTIGRAVITY_ADAPTER.md)
  - [docs/spec/HERMES_ADAPTER.md](HERMES_ADAPTER.md)
  - [docs/spec/DECISION_CONFIG.md](DECISION_CONFIG.md)
- Design decisions:
  - [docs/arch/CONTEXT_EXECUTION_ARCHITECTURE.md](../arch/CONTEXT_EXECUTION_ARCHITECTURE.md)

<!-- dotdotgod:traceability-links:end -->

```json dotdotgod
{"kind":"spec","implementedBy":["packages/cli/src/context/impact-path.mjs","packages/cli/src/context/impact-state.mjs","packages/cli/src/context/hook-state.mjs","packages/cli/src/context/hooks.mjs","packages/cli/src/context/hooks-antigravity.mjs","packages/cli/src/context/server.mjs","packages/pi/extensions/context-tools/index.ts","packages/cli/assets/adapters/hermes/impact.py","packages/cli/src/primitives.mjs"],"verifiedBy":["packages/cli/test/context/impact-state.test.mjs","packages/cli/test/context/hooks.test.mjs","packages/cli/test/context/hooks-antigravity.test.mjs","packages/cli/test/context/mcp.test.mjs","packages/pi/test/context-root-isolation.test.ts","packages/pi/test/context-execution-gates.test.ts","packages/cli/test/adapters/hermes/test_runtime.py"],"relatedDocs":["docs/spec/CONTEXT_EXECUTION.md","docs/spec/CONTEXT_RETENTION.md","docs/spec/ANTIGRAVITY_ADAPTER.md","docs/spec/HERMES_ADAPTER.md","docs/spec/DECISION_CONFIG.md"],"designDecisions":["docs/arch/CONTEXT_EXECUTION_ARCHITECTURE.md"]}
```
