# Decision Transport

## Remote Profile Threat Model (A2)

Project profiles may send prompt excerpts and bearer values without per-turn approval. Trust both repository and endpoint; config's `decision.warning` is advisory. In untrusted projects use `manual` and keep secrets out of adapter environments.

- Credentials are forbidden over non-loopback `http://`. URL validation blocks literal link-local/unspecified targets, including IP literals used for instance metadata (IMDS). The check is on the configured hostname, not a DNS or network sandbox; use egress controls where needed.
- Direct HTTP uses `redirect: "error"`, no retries, a request deadline, and a 64 KiB streaming response cap. Provider bodies and raw errors are not printed in decision diagnostics.
- Load triage sends a bounded excerpt and shared Markdown paths (depth 2, ≤100 paths and ≤4 KiB). The map excludes `plan`, `archive`, local memory, hidden and secret-like paths even when ordinary exclusions are cleared. No file bodies are sent.
- The excerpt takes at most 4,096 characters before replacing the home directory and redacting recognizable secrets, then limits the result to 2,000 characters. Filtering does not guarantee that secrets pasted directly into a prompt will be detected.

## Traceability



<!-- dotdotgod:traceability-links:start version=1 source=json-dotdotgod -->
<!-- generated: do not edit manually -->

### Traceability Links

- Implemented by:
  - [packages/cli/src/decision/config.mjs](../../packages/cli/src/decision/config.mjs)
  - [packages/cli/src/decision/transport.mjs](../../packages/cli/src/decision/transport.mjs)
  - [packages/cli/src/context/decision.mjs](../../packages/cli/src/context/decision.mjs)
- Verified by:
  - [packages/cli/test/decision-config.test.mjs](../../packages/cli/test/decision-config.test.mjs)
  - [packages/cli/test/decision-transport.test.mjs](../../packages/cli/test/decision-transport.test.mjs)
  - [packages/cli/test/context/decision.test.mjs](../../packages/cli/test/context/decision.test.mjs)
- Related docs:
  - [docs/spec/DECISION_CONFIG.md](DECISION_CONFIG.md)
- Design decisions:
  - [docs/arch/NATURAL_LANGUAGE_BOUNDARIES.md](../arch/NATURAL_LANGUAGE_BOUNDARIES.md)

<!-- dotdotgod:traceability-links:end -->

```json dotdotgod
{"kind":"spec","implementedBy":["packages/cli/src/decision/config.mjs","packages/cli/src/decision/transport.mjs","packages/cli/src/context/decision.mjs"],"verifiedBy":["packages/cli/test/decision-config.test.mjs","packages/cli/test/decision-transport.test.mjs","packages/cli/test/context/decision.test.mjs"],"relatedDocs":["docs/spec/DECISION_CONFIG.md"],"designDecisions":["docs/arch/NATURAL_LANGUAGE_BOUNDARIES.md"]}
```
