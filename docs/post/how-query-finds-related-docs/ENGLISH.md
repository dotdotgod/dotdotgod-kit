# How dotdotgod Query Finds Relevant Documents from a Natural-Language Question

When you know the file, open it. When you know only the question, `dotdotgod query` can point you to a document heading or code symbol worth reading.

**Language:** [한국어 원문](README.md)

**Published:** [DEV Community](https://dev.to/dotdotgod/how-dotdotgod-query-finds-relevant-documents-from-a-natural-language-question-43do)

Documents remain the source of project memory. Embeddings and search results are derived retrieval data that connect a question to those sources.

## Start from Meaning When the Path Is Unknown

Consider this question:

> Why does Load exclude old plans from its default context?

The relevant explanation may live in `LOAD_PROJECT.md`, `MEMORY_AREA_CONFIG.md`, or a document about context curation. A filename search may not connect “old plans” from the question with terms such as `archive`, `local memory`, or `stale` in the documents.

Try the question in a checkout of this project:

```bash
dotdotgod query . "Why does Load exclude old plans?" --scope docs --search keyword --limit 5
```

The example limits results to five documentation files. If the results are too broad, try the vocabulary used in the project, such as "archive" or "memory areas". Drop `--scope docs` to include code outlines and documentation comments. The limit then counts files and individual code symbols, not just files. Implementation bodies are not search passages.

## Choose what the search can send

The default mode is hybrid, but without an embedding profile it uses keywords alone. No model download is required. The example explicitly selects keywords so it skips embeddings even if a profile is configured.

With a project or global [embedding profile](../../spec/EMBEDDING_CONFIG.md), hybrid search can combine keyword matches with similarities in meaning. You can use a local model, an OpenAI-compatible endpoint or Ollama. Check where the endpoint runs: a remote service can receive the question, documentation and code metadata such as names, signatures and comments. Selecting the provider authorizes those requests without another prompt. Explicit vector search requires a profile.

## Reuse existing work

Query stores derived search data in SQLite and can reuse vectors when the passage and profile still match. An ordinary query can update the index. For a focused lookup that must not rebuild it, use `--prepared-only`. Without a usable vector snapshot, hybrid search can still return keyword results. A prepared index does not guarantee offline operation: the provider may need to embed the question.

## Follow the result back to the source

A passage about archived work may explain why the policy changed. The [Load specification](../../spec/LOAD_PROJECT.md) tells you what Load does today. Check the path and heading before treating a match as a rule.

Once you know which file you might change, switch to [Graph Impact](../../spec/cli/GRAPH_IMPACT.md) to find connected tests, specifications and implementation files.

## Further Reading

- [The Role of Vector Search in Docs-First Project Memory](../docs-first-project-memory/ENGLISH.md)
- [How dotdotgod Load Turns a Documentation Table of Contents into a Reading Route](../how-load-keeps-ai-context-fresh/ENGLISH.md)
- [How Graph Impact Finds Items to Review from a Changed File](../how-graph-impact-finds-related-docs/ENGLISH.md)
- [Query command specification](../../spec/cli/QUERY.md)
- [Load Project specification](../../spec/LOAD_PROJECT.md)
