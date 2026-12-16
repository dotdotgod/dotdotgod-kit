# Architecture and retrieval baseline

Snapshot of 086199b plus measurement scripts and a Pi regression. Run commands from the workspace root. These are observations, not release thresholds.

## Dependency direction

Run `node scripts/measure-dependencies.mjs`. CLI bin/src, Pi extensions and Obsidian src: 200 modules, 627 static local edges, no unresolved local targets. Excludes lazy imports, declarations, external packages and host assets. Two cyclic groups:

- CLI decision/config reads project config; memory/config imports JSON reading and profile validation back from decision/config. Extract the independent parsing and validation before changing initialization.
- CLI query/chunks inspects documents through storage/change-detector, which imports chunking and fingerprints. Separate pure text processing from collection.

Nine non-command imports into CLI command modules merit review: context/project (4), context/server (2), init, query/embedding-runtime and reference/resolve (1 each). Host entrypoints can legitimately orchestrate commands. Prioritize moving map access below the command layer for query and reference consumers.

## Execution

Run `JITI_FS_CACHE=0 pnpm --dir packages/pi run verify`. The added handler regression uses simulated Pi events and tool results: inline request, saved plan review, explicit approval, edit, failed required check despite completed todos, successful retry, settlement and cleared state. It passed; this is not a live model test.

## Retrieval and elapsed time

Run `node scripts/evaluate-retrieval.mjs --baseline` for the original fixture. Node 22.23.2, macOS arm64, 12 fixture documents, 12 English/Korean direct and paraphrased queries, one expected document each, two rounds. Report unique query hits; latency includes process startup (24 samples per mode). Vector requires cached local assets.

| Search | Hit@1 | Hit@5 | MRR@5 | Median ms | p95 ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| Keyword | 3/12 | 5/12 | 0.319 | 77.65 | 137.24 |
| Local multilingual E5 small | 5/12 | 7/12 | 0.486 | 860.19 | 1210.77 |

Structural indexing took 370 ms cold and 217 ms unchanged. Preparation including first query took 120 ms for keyword and 1367 ms for vector. Korean paraphrase Hit@5 was 0/3 vs 1/3. Expand the dataset before changing defaults; neither hybrid nor large index performance was measured.

## Context cost and retained information

Run `pnpm run measure:context`. Estimated tokens (characters divided by four, rounded up): load 1444, full planning 1230, reminder 586. For graph impact on packages/cli/src/core.mjs, JSON was 13934 vs YML 1014. Comparing exact quoted paths, YML retained the first five JSON results but none of ranks six to ten. Use compact output for triage, not exhaustive review. This does not measure model accuracy or billed tokens.

## Follow-up after service extraction

209 modules and 648 edges; no cycles, reverse command imports or unresolved local targets. Profile validation and Markdown chunking no longer depend on project loading. MCP and command entrypoints consume shared query and graph services. Queue enforcement shares the exported limit. CLI and Hermes share Unicode display cases. Compact impact lists additional ranked IDs before suggesting JSON. The core.mjs YML sample retained all ten top JSON IDs in 4363 characters.

Run `node scripts/evaluate-retrieval.mjs` for the expanded offline benchmark. 30 documents, 48 distinct queries, two rounds per mode, same machine and model. Different fixture: do not compare against the old scores as an improvement.

| Mode | Hit@1 | Hit@5 | MRR@5 | Median ms | p95 ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| Keyword | 17 | 20 | 0.385 | 84 | 148 |
| Vector | 22 | 27 | 0.492 | 834 | 1625 |
| Hybrid | 17 | 27 | 0.424 | 842 | 1472 |

Cross-language Hit@5: 1, 5 and 4 out of 24 respectively. Hybrid fused both channels on all queries. Vector median stage times: CLI startup 52 ms, worker startup 16, runtime import 56, model load 607, inference 8, exact scan 12. Stages are instrumented, not additive. Prioritize measuring warm model reuse before tuning scan speed. This does not measure warm MCP or large ANN workloads.

## Reuse and ranking experiment

Run `node scripts/evaluate-retrieval.mjs --pooled` with cached assets. After preparing the index, a new process ran 48 distinct vector queries through the pooled service, not MCP transport. One model load, 48 inferences. First call 729 ms; subsequent 47 median 20.8 ms, p95 28.0 ms. Independent CLI invocations still start fresh.

Strongest-rank hybrid fusion on the same paired fixture raised Hit@1 from 17 to 20, Hit@5 from 27 to 28 and MRR@5 from 0.424 to 0.477. Cross-language MRR@5 rose from 0.0514 to 0.0583 but Hit@5 remained 4/24 and Hit@1 remained zero. This modest ranking gain is not a recall improvement. No independent holdout was tested.

## Multilingual model and passage experiments

Run `DDG_MODEL_ROOT=/path/to/models node scripts/retrieval-experiments.mjs` with cached E5 and local Xenova/paraphrase-multilingual-MiniLM-L12-v2 (revision 2c4055b12046f11709e9df2c122e59ffbdc2f900; config.json, tokenizer.json, tokenizer_config.json and onnx/model.onnx under that model ID). Both use 384-dimensional fp32 mean-pooled vectors. E5 uses its prefixes; MiniLM uses none. Check skipped models before comparison.

Exact cosine, one chunk per synthetic document. The original 30 documents and 48 queries are separate from 24 new documents and 48 queries on unseen topics. Each set has 24 cross-language queries. Scores below are Hit@1 / Hit@5 / cross-language Hit@5 counts.

| Encoder and input | Original | New topics |
| --- | --- | --- |
| E5 current layout | 22 / 27 / 5 | 26 / 31 / 7 |
| E5 title + body | 21 / 29 / 6 | 23 / 30 / 6 |
| MiniLM current layout | 24 / 37 / 17 | 32 / 43 / 20 |
| MiniLM title + body | 29 / 40 / 19 | 35 / 44 / 20 |
| MiniLM title + body + path | 25 / 37 / 17 | 33 / 41 / 17 |

Rescoring the current top ten using MiniLM title + body matched direct title + body search at both cutoffs. Title-only rescoring reduced overall Hit@5 to 29 and 40. Prefer testing direct title + body before adding a second vector index. MiniLM title + body lost one same-language Hit@5 on the original set vs E5 current layout. No production default changed; verify on real multi-section documents and hybrid retrieval first.

## Stdio session

Run `node scripts/retrieval-mcp.mjs`. One real E5 project_load session, prepared index, 48 distinct queries, 48 inferences and one model load. Startup and handshake 147.8 ms; first load 711.4 ms. Sequential (23): median 22.8 ms, p95 31.5 ms, 41.6 requests/s. Four in flight (24): median 59.6 ms, p95 88.9 ms, 46.0 requests/s. Includes transport, not Pi UI. Disjoint subsets and one run; not a capacity estimate.

## Policy overlap (before extraction)

- CLI context/jobs advertises a pending limit of 100; context/store separately enforces 100. Use one shared constant when updating queue policy.
- CLI context/impact-path and Hermes impact.py cap displayed paths at 200 with an ellipsis. UTF-16 units and Python code points differ for supplementary characters. Test both against shared fixtures before changing truncation.
- Generated adapters passed `pnpm run verify:generated`. Generation checks are not semantic parity tests. This review sampled policies rather than proving equivalence across hosts.
