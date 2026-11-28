# Decision Config

## Purpose

`decision` configures project-memory triage for initialized repositories (a regular `dotdotgod.config.json` or `.dotdotgod/` directory). Global config alone does not initialize a repo. See [Load Project Memory](LOAD_PROJECT.md), [Cross-Agent Support](CROSS_AGENT_SUPPORT.md), and the separate [embedding config](EMBEDDING_CONFIG.md).

## Resolution (A5)

Resolution is project `dotdotgod.config.json` > `~/.dotdotgod/config.json` > built-in defaults. Profiles replace lower-priority profiles; omitted fields use defaults. Invalid config does not fall through to another profile; load triage uses `advisory` (static rules in Antigravity).

`validate` checks project config only. `config <root> [--json]` reports the profile and source (`project`, `global`, `default`, `invalid`). Invalid selection yields a null profile and exit 1. It redacts `apiKey` and reports only the `apiKeyEnv` name. Reads require a regular nonsymlink file ≤256 KiB; JSON errors omit source text.

## Schema

`decision` must be an object containing only these fields:

| Field | Contract |
| --- | --- |
| `mode` | `advisory` (default) gives non-forcing, local guidance; `manual` gives no automatic load guidance; `always` requests baseline loading (Pi retains its one-time forced-load prompt); `model` enables triage. |
| `provider` | Required in `model` mode: `ollama`, `openai-compatible`, or `host`. `host` uses the Pi model registry; other adapters use `fallback`. |
| `model` | Non-empty string; required for Ollama and OpenAI-compatible in `model` mode. Optional for Pi `host`, which can use the active model. |
| `baseUrl` | Optional absolute HTTP(S) URL without userinfo, query, or fragment. Trailing slashes are removed. Defaults: `http://127.0.0.1:11434` for Ollama (`/api/chat`); `https://api.openai.com/v1` for OpenAI-compatible (`/chat/completions`). |
| `apiKey` | Optional non-empty literal bearer credential. Prefer `apiKeyEnv` for a trusted profile rather than storing the key in project config. |
| `apiKeyEnv` | Optional environment variable name (`[A-Za-z_][A-Za-z0-9_]*`); mutually exclusive with `apiKey`. If set but unavailable at request time, the request fails open. |
| `delivery` | `advice` (default) recommends a tool call; `prefetch` attaches bounded, read-only load context. Applies to model decisions to load. |
| `fallback` | `advisory` (default), `manual`, or `always`; used on decision failures and at the skip limit. Does not inherit or call another model profile. |
| `timeoutMs` | Integer from 200 to 15000; default 2000. Bounds the provider request; host hooks may impose a separate overall budget. |

`host` rejects `baseUrl`, `apiKey`, and `apiKeyEnv` and uses Pi's `modelRegistry.streamSimple(...).result()`.

```json
{
  "decision": {
    "mode": "model",
    "provider": "ollama",
    "model": "qwen3:4b",
    "delivery": "prefetch"
  }
}
```

## Remote Profile Threat Model (A2)

A project profile can send prompt metadata and the configured bearer credential to a remote endpoint without per-turn confirmation. `apiKeyEnv` sends its value, not its name. Trust both the repository and endpoint; `dotdotgod config` reports the endpoint and variable name (`decision.warning` in JSON), but is not an approval gate. In untrusted projects use `manual` and keep sensitive credentials out of adapter environments.

- Credentials are forbidden over non-loopback `http://`. URL validation blocks literal link-local/unspecified targets, including IP literals used for instance metadata (IMDS). The check is on the configured hostname, not a DNS or network sandbox; use egress controls where needed.
- HTTP uses `redirect: "error"`, no retries, a request deadline, and a 64 KiB streaming response cap. Provider bodies and raw errors are not printed in decision diagnostics.
- Load triage sends a bounded excerpt and shared Markdown paths (depth 2, ≤100 paths and ≤4 KiB). The map excludes `plan`, `archive`, local memory, hidden and secret-like paths even when ordinary exclusions are cleared. No file bodies are sent.
- The excerpt takes at most 4,096 characters before replacing the home directory and redacting recognizable secrets, then limits the result to 2,000 characters. Filtering does not guarantee that secrets pasted directly into a prompt will be detected.

## Triage And Read-Only Prefetch

The model is not called for uninitialized repositories, already-loaded sessions, `manual`/`advisory`, an explicit load command, explicit `[[...]]` references, or request-local `/dd:no-load`, `dd:no-load`, or `/no-load`. Explicit workflow calls remain available. `always` does not call a decision model.

The model returns JSON `{ "load": { "action": "skip|focused|full", "focus": "..." }, "refs": [], "reason": "..." }`. One outer code fence is accepted. `focused` needs a non-empty, sanitized focus; the model is asked for English domain keywords. `refs` keeps at most three distinct exact paths from the shared decision map and drops nonmatches. These are non-authoritative routing hints, not replacements for user references or traceability. `reason` is not injected into the agent context.

A `skip` leaves the session unloaded. It records the last prompt hash to suppress a repeat and allows later prompts to be assessed; the fifth recorded skip claims fallback once. `advice` recommends focused or baseline loading without marking it complete. Successful `prefetch` marks the session loaded; failed prefetch leaves explicit loading available.

Prefetch consults the shared map, keyword-only `query --no-write --scope shared`, and `expand --no-write --scope shared` for accepted refs. It reads existing compatible outlines/indexes, never writes caches/files or uses embeddings or downloads. A cold repo may still return keywords and empty expansion. Retrieved data stays local; session state may be recorded separately. Injection is fenced as untrusted data (`instructionAuthority: "none"`), capped at 8,192 UTF-8 bytes (6,144 for Antigravity). See [Reference Expansion](REFERENCE_EXPANSION.md).

## Plan Mode Intent

Idle Plan Mode chat reuses the profile, independently of load triage. `model` uses the configured provider and timeout without cross-provider retries. `advisory`/`always` call Pi’s active model, with an 8–15 s timeout. `manual` or invalid config disables automatic intent calls.

Input includes user text (≤500 characters), the assistant tail (≤600), and up to 20 active plan slugs, including the current one. Shared secret/home redaction applies; pasted content may remain. No plan files or raw model reasons are sent. Intent opens review, not approval.

## Fail-Open Diagnostics

Decision diagnostics contain only `dotdotgod decision: <error_code>` (a branch entry in Pi). Codes: `config_invalid`, `provider_unsupported_on_host`, `host_auth_unavailable`, `request_timeout`, `request_failed`, `response_invalid`, `prefetch_failed`, and `state_error`. Explicit Load and host approval remain available.

## Traceability



<!-- dotdotgod:traceability-links:start version=1 source=json-dotdotgod -->
<!-- generated: do not edit manually -->

### Traceability Links

- Implemented by:
  - [packages/cli/src/decision/config.mjs](../../packages/cli/src/decision/config.mjs)
  - [packages/cli/src/commands/config.mjs](../../packages/cli/src/commands/config.mjs)
  - [packages/cli/src/memory/documentation-map.mjs](../../packages/cli/src/memory/documentation-map.mjs)
  - [packages/cli/src/commands/query.mjs](../../packages/cli/src/commands/query.mjs)
  - [packages/cli/src/reference/resolve.mjs](../../packages/cli/src/reference/resolve.mjs)
  - [packages/cli/src/context/decision.mjs](../../packages/cli/src/context/decision.mjs)
  - [packages/cli/src/context/project.mjs](../../packages/cli/src/context/project.mjs)
  - [packages/cli/src/context/impact-state.mjs](../../packages/cli/src/context/impact-state.mjs)
  - [packages/cli/src/decision/transport.mjs](../../packages/cli/src/decision/transport.mjs)
- Verified by:
  - [packages/cli/test/decision-config.test.mjs](../../packages/cli/test/decision-config.test.mjs)
  - [packages/cli/test/decision-readonly.test.mjs](../../packages/cli/test/decision-readonly.test.mjs)
  - [packages/cli/test/context/decision.test.mjs](../../packages/cli/test/context/decision.test.mjs)
  - [packages/cli/test/context/impact-state.test.mjs](../../packages/cli/test/context/impact-state.test.mjs)
  - [packages/pi/test/project-memory-extension.test.ts](../../packages/pi/test/project-memory-extension.test.ts)
  - [packages/cli/test/decision-transport.test.mjs](../../packages/cli/test/decision-transport.test.mjs)
- Related docs:
  - [docs/spec/LOAD_PROJECT.md](LOAD_PROJECT.md)
  - [docs/spec/CROSS_AGENT_SUPPORT.md](CROSS_AGENT_SUPPORT.md)
  - [docs/spec/REFERENCE_EXPANSION.md](REFERENCE_EXPANSION.md)
  - [docs/spec/EMBEDDING_CONFIG.md](EMBEDDING_CONFIG.md)
- Design decisions:
  - [docs/arch/NATURAL_LANGUAGE_BOUNDARIES.md](../arch/NATURAL_LANGUAGE_BOUNDARIES.md)

<!-- dotdotgod:traceability-links:end -->

```json dotdotgod
{"kind":"spec","implementedBy":["packages/cli/src/decision/config.mjs","packages/cli/src/commands/config.mjs","packages/cli/src/memory/documentation-map.mjs","packages/cli/src/commands/query.mjs","packages/cli/src/reference/resolve.mjs","packages/cli/src/context/decision.mjs","packages/cli/src/context/project.mjs","packages/cli/src/context/impact-state.mjs","packages/cli/src/decision/transport.mjs"],"verifiedBy":["packages/cli/test/decision-config.test.mjs","packages/cli/test/decision-readonly.test.mjs","packages/cli/test/context/decision.test.mjs","packages/cli/test/context/impact-state.test.mjs","packages/pi/test/project-memory-extension.test.ts","packages/cli/test/decision-transport.test.mjs"],"relatedDocs":["docs/spec/LOAD_PROJECT.md","docs/spec/CROSS_AGENT_SUPPORT.md","docs/spec/REFERENCE_EXPANSION.md","docs/spec/EMBEDDING_CONFIG.md"],"designDecisions":["docs/arch/NATURAL_LANGUAGE_BOUNDARIES.md"]}
```
