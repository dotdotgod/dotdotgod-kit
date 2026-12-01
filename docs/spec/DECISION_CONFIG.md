# Decision Config

## Purpose

`decision` configures project-memory triage for initialized repositories (a regular `dotdotgod.config.json` or `.dotdotgod/` directory). Global config alone does not initialize a repo. See [Load Project Memory](LOAD_PROJECT.md), [Cross-Agent Support](CROSS_AGENT_SUPPORT.md), and the separate [embedding config](EMBEDDING_CONFIG.md).

## Resolution (A5)

Resolution is project `dotdotgod.config.json` > `~/.dotdotgod/config.json` > built-in defaults. Profiles replace lower-priority profiles; omitted fields use defaults. Invalid selection does not fall through: load triage gives `advisory` with `config_invalid` (static guidance in Antigravity); Pi Plan Mode intent detection is disabled with `config_invalid`.

`validate` checks project config only. `config <root> [--json]` reports the profile and source (`project`, `global`, `default`, `invalid`). Invalid selection yields a null profile and exit 1. It redacts `apiKey` and reports only the `apiKeyEnv` name. Reads require a regular nonsymlink file ≤256 KiB; JSON errors omit source text.

## Schema

`decision` must be an object containing only these fields:

| Field | Contract |
| --- | --- |
| `mode` | `manual` (default) gives no automatic load guidance; `advisory` opts into non-forcing, local guidance; `always` requests baseline loading (Pi retains its one-time forced-load prompt); `model` enables triage. |
| `provider` | Required in `model` mode: chat providers `ollama`, `openai-compatible`, `host`; classifier providers `system-one`, `host-classifier`. The two host providers require Pi; other adapters use `fallback` with `provider_unsupported_on_host`. |
| `model` | Non-empty string; required for classifier profiles and for Ollama and OpenAI-compatible in `model` mode. Optional for Pi chat `host`, which can use the active model. |
| `baseUrl` | Optional absolute HTTP(S) URL without userinfo, query, or fragment. Trailing slashes are removed. Defaults: `http://127.0.0.1:11434` for Ollama (`/api/chat`); `https://api.openai.com/v1` for OpenAI-compatible (`/chat/completions`); `https://openrouter.ai/api/v1` for System One (`/systemone`). |
| `apiKey` | Optional non-empty literal bearer credential. Prefer `apiKeyEnv` for a trusted profile rather than storing the key in project config. |
| `apiKeyEnv` | Optional environment variable name (`[A-Za-z_][A-Za-z0-9_]*`); mutually exclusive with `apiKey`. If set but unavailable at request time, the request fails open. |
| `delivery` | `advice` (default) recommends a tool call; `prefetch` attaches bounded, read-only load context. Applies to model decisions to load. |
| `fallback` | `advisory` (default), `manual`, or `always`; used on decision failures and at the skip limit. Does not inherit or call another model profile. |
| `timeoutMs` | Integer from 200 to 15000; default 2000. Bounds the provider request; host hooks may impose a separate overall budget. |

Both host providers reject `baseUrl`, `apiKey`, and `apiKeyEnv`. Chat `host` uses Pi's `modelRegistry.streamSimple(...).result()`.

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

## Typed Classifiers

- `system-one` posts `{ model, state, questions }` without chat options. Boolean questions use wire type `noul`; `{ type: "noul", noul }` becomes `{ type: "bool", probability }`. The default remote URL triggers the same project trust warning as an explicit remote URL.
- `host-classifier` uses Pi's typed registry, not the active chat model. Pi tries the first slash as a provider separator (e.g. `openrouter/microsoft/microsoft-decision-1.1`). If that lookup finds a model, that exact model must be available. Otherwise the full ID, which may itself contain slashes, must match exactly one available classifier. No available match yields `host_auth_unavailable`; a bare-ID collision yields `config_invalid`. Availability and `classify` share the request deadline. The host transport is managed by Pi with zero retries; the CLI redirect refusal and byte cap apply only to direct HTTP.
- Both routes require every requested answer, ignoring extra IDs. Choice answers must select an offered label and supply finite probabilities for every offered label and finite confidence, all in [0, 1]. The chosen probability must be within 1e-9 of the highest offered probability. Boolean answers require the route's type and a finite probability in [0, 1]. Invalid answers yield `response_invalid`; routing thresholds use probabilities, not display confidence.

## Remote Profile Threat Model (A2)

Project profiles may send prompt excerpts and bearer values without per-turn approval. Trust both repository and endpoint; config's `decision.warning` is advisory. In untrusted projects use `manual` and keep secrets out of adapter environments.

- Credentials are forbidden over non-loopback `http://`. URL validation blocks literal link-local/unspecified targets, including IP literals used for instance metadata (IMDS). The check is on the configured hostname, not a DNS or network sandbox; use egress controls where needed.
- Direct HTTP uses `redirect: "error"`, no retries, a request deadline, and a 64 KiB streaming response cap. Provider bodies and raw errors are not printed in decision diagnostics.
- Load triage sends a bounded excerpt and shared Markdown paths (depth 2, ≤100 paths and ≤4 KiB). The map excludes `plan`, `archive`, local memory, hidden and secret-like paths even when ordinary exclusions are cleared. No file bodies are sent.
- The excerpt takes at most 4,096 characters before replacing the home directory and redacting recognizable secrets, then limits the result to 2,000 characters. Filtering does not guarantee that secrets pasted directly into a prompt will be detected.

## Triage And Read-Only Prefetch

The model is not called for uninitialized repositories, already-loaded sessions, `manual`/`advisory`, an explicit load command, explicit `[[...]]` references, or request-local `/dd:no-load`, `dd:no-load`, or `/no-load`. Explicit workflow calls remain available. `always` does not call a decision model.

Chat providers return JSON `{ "load": { "action": "skip|focused|full", "focus": "..." }, "refs": [], "reason": "..." }`. One outer code fence is accepted. `focused` needs a non-empty, sanitized focus; the model is asked for English domain keywords. `refs` keeps at most three distinct exact paths from the shared decision map and drops nonmatches. These are non-authoritative routing hints, not replacements for user references or traceability. `reason` is not injected into the agent context.

Classifiers use [typed load triage](LOAD_PROJECT.md#automatic-triage), with the same delivery and session rules as chat.

A `skip` leaves the session unloaded. It records the last prompt hash to suppress a repeat and allows later prompts to be assessed; the fifth recorded skip claims fallback once. `advice` recommends focused or baseline loading without marking it complete. Successful `prefetch` marks the session loaded; failed prefetch leaves explicit loading available.

Prefetch consults the shared map, keyword-only `query --no-write --scope shared`, and `expand --no-write --scope shared` for accepted refs. It reads existing compatible outlines/indexes, never writes caches/files or uses embeddings or downloads. A cold repo may still return keywords and empty expansion. Retrieved data stays local; session state may be recorded separately. Injection is fenced as untrusted data (`instructionAuthority: "none"`), capped at 8,192 UTF-8 bytes (6,144 for Antigravity). See [Reference Expansion](REFERENCE_EXPANSION.md).

## Plan Mode Intent

Idle Pi Plan Mode can check incoming review intent even if there is no saved plan or retained offer. `model` uses its provider and deadline without retries; `advisory`/`always` use the active model (8–15 s); default `manual` and invalid config make no call. Abstention or failure does not itself open review or authorize execution. A recognized review request can reopen a validated retained offer without another planning turn. The classifier is not required for a finished presentation, for `/dd:plan <path>` with an exact saved README, or for the planning assistant to re-present the last offer in ordinary chat.

Input contains redacted user text (raw ≤1,024 chars; sent ≤500), a redacted tail from the latest kept assistant reply (raw prefix ≤16,384; sent ≤600), ≤20 active slugs, current slug, and presence flags. No file bodies or older turns are sent. Verdicts can route review or fresh plan authoring, but never authorize execution. A request about the retained chat proposal can target `chat_proposal`; the latest assistant excerpt is context, not a new eligible proposal. `named` requires an explicit reference to a specific listed plan by slug, path, or topic; a generic request to proceed does not select a slug. `current` requires a current saved plan or a saved plan explicitly presented in the latest reply. See [classifier abstention and target binding](plan-mode/WORKFLOW.md#plan-review-choice). Chat host intent requests use 120 tokens and temperature 0 by default. Reasoning hosts omit temperature and use at least 512 tokens; empty length stops are `response_invalid`.

## Fail-Open Diagnostics

Decision diagnostics contain only `dotdotgod decision: <error_code>` (a branch entry in Pi). Codes: `config_invalid`, `provider_unsupported_on_host`, `host_auth_unavailable`, `missing_api_key`, `request_timeout`, `request_failed`, `response_invalid`, `prefetch_failed`, and `state_error`. `missing_api_key` means the configured `apiKeyEnv` is unset or empty; no request is sent. Diagnostics do not include the variable name, its value, or raw provider errors. Explicit Load and host approval remain available.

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
  - [packages/pi/extensions/shared/host-complete.ts](../../packages/pi/extensions/shared/host-complete.ts)
- Verified by:
  - [packages/cli/test/decision-config.test.mjs](../../packages/cli/test/decision-config.test.mjs)
  - [packages/cli/test/decision-readonly.test.mjs](../../packages/cli/test/decision-readonly.test.mjs)
  - [packages/cli/test/context/decision.test.mjs](../../packages/cli/test/context/decision.test.mjs)
  - [packages/cli/test/context/impact-state.test.mjs](../../packages/cli/test/context/impact-state.test.mjs)
  - [packages/pi/test/project-memory-extension.test.ts](../../packages/pi/test/project-memory-extension.test.ts)
  - [packages/cli/test/decision-transport.test.mjs](../../packages/cli/test/decision-transport.test.mjs)
  - [packages/pi/test/plan-mode-execution-intent.test.ts](../../packages/pi/test/plan-mode-execution-intent.test.ts)
- Related docs:
  - [docs/spec/LOAD_PROJECT.md](LOAD_PROJECT.md)
  - [docs/spec/CROSS_AGENT_SUPPORT.md](CROSS_AGENT_SUPPORT.md)
  - [docs/spec/REFERENCE_EXPANSION.md](REFERENCE_EXPANSION.md)
  - [docs/spec/EMBEDDING_CONFIG.md](EMBEDDING_CONFIG.md)
  - [docs/spec/plan-mode/WORKFLOW.md](plan-mode/WORKFLOW.md)
- Design decisions:
  - [docs/arch/NATURAL_LANGUAGE_BOUNDARIES.md](../arch/NATURAL_LANGUAGE_BOUNDARIES.md)

<!-- dotdotgod:traceability-links:end -->

```json dotdotgod
{"kind":"spec","implementedBy":["packages/cli/src/decision/config.mjs","packages/cli/src/commands/config.mjs","packages/cli/src/memory/documentation-map.mjs","packages/cli/src/commands/query.mjs","packages/cli/src/reference/resolve.mjs","packages/cli/src/context/decision.mjs","packages/cli/src/context/project.mjs","packages/cli/src/context/impact-state.mjs","packages/cli/src/decision/transport.mjs","packages/pi/extensions/shared/host-complete.ts"],"verifiedBy":["packages/cli/test/decision-config.test.mjs","packages/cli/test/decision-readonly.test.mjs","packages/cli/test/context/decision.test.mjs","packages/cli/test/context/impact-state.test.mjs","packages/pi/test/project-memory-extension.test.ts","packages/cli/test/decision-transport.test.mjs","packages/pi/test/plan-mode-execution-intent.test.ts"],"relatedDocs":["docs/spec/LOAD_PROJECT.md","docs/spec/CROSS_AGENT_SUPPORT.md","docs/spec/REFERENCE_EXPANSION.md","docs/spec/EMBEDDING_CONFIG.md","docs/spec/plan-mode/WORKFLOW.md"],"designDecisions":["docs/arch/NATURAL_LANGUAGE_BOUNDARIES.md"]}
```
