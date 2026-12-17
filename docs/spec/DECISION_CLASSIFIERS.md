# Typed Decision Classifiers

## Typed Classifiers

- `system-one` posts `{ model, state, questions }` without chat options. Boolean questions use wire type `noul`; `{ type: "noul", noul }` becomes `{ type: "bool", probability }`. The default remote URL triggers the same project trust warning as an explicit remote URL.
- `openai-decisions` posts `{ model, input, questions }` to `/decisions`. Input is serialized state. Named choice and predicate questions map back to choice and Boolean answers. This route does not use chat completions.
- `host-classifier` uses Pi's typed registry, not the active chat model. Pi tries the first slash as a provider separator (e.g. `openrouter/microsoft/microsoft-decision-1.1`). If that lookup finds a model, that exact model must be available. Otherwise the full ID, which may itself contain slashes, must match exactly one available classifier. No available match yields `host_auth_unavailable`; a bare-ID collision yields `config_invalid`. Availability and `classify` share the request deadline. The host transport is managed by Pi with zero retries; the CLI redirect refusal and byte cap apply only to direct HTTP.
- All routes require every requested answer, ignoring extra IDs. Choice answers must select an offered label and supply finite probabilities for every offered label and finite confidence, all in [0, 1]. The chosen probability must be within 1e-9 of the highest offered probability. Boolean answers require the route's type and a finite probability in [0, 1]. Invalid answers yield `response_invalid`; routing thresholds use probabilities, not display confidence.


See [decision transport](DECISION_TRANSPORT.md) for outbound payload and trust boundaries.

## Traceability



<!-- dotdotgod:traceability-links:start version=1 source=json-dotdotgod -->
<!-- generated: do not edit manually -->

### Traceability Links

- Implemented by:
  - [packages/cli/src/decision/transport.mjs](../../packages/cli/src/decision/transport.mjs)
  - [packages/cli/src/context/decision.mjs](../../packages/cli/src/context/decision.mjs)
  - [packages/pi/extensions/shared/host-complete.ts](../../packages/pi/extensions/shared/host-complete.ts)
- Verified by:
  - [packages/cli/test/decision-transport.test.mjs](../../packages/cli/test/decision-transport.test.mjs)
  - [packages/cli/test/context/decision.test.mjs](../../packages/cli/test/context/decision.test.mjs)
  - [packages/pi/test/project-memory-extension.test.ts](../../packages/pi/test/project-memory-extension.test.ts)
- Related docs:
  - [docs/spec/DECISION_CONFIG.md](DECISION_CONFIG.md)
  - [docs/spec/DECISION_TRANSPORT.md](DECISION_TRANSPORT.md)
- Design decisions:
  - [docs/arch/NATURAL_LANGUAGE_BOUNDARIES.md](../arch/NATURAL_LANGUAGE_BOUNDARIES.md)

<!-- dotdotgod:traceability-links:end -->

```json dotdotgod
{"kind":"spec","implementedBy":["packages/cli/src/decision/transport.mjs","packages/cli/src/context/decision.mjs","packages/pi/extensions/shared/host-complete.ts"],"verifiedBy":["packages/cli/test/decision-transport.test.mjs","packages/cli/test/context/decision.test.mjs","packages/pi/test/project-memory-extension.test.ts"],"relatedDocs":["docs/spec/DECISION_CONFIG.md","docs/spec/DECISION_TRANSPORT.md"],"designDecisions":["docs/arch/NATURAL_LANGUAGE_BOUNDARIES.md"]}
```
