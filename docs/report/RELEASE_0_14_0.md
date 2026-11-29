# Release 0.14.0

- Pi Plan Mode reviews presented plans directly without `/dd:review`. Reads do not require a Plan Mode approval. Writes are limited to planning documents; command and path exception grants are no longer available. An ambiguous review request starts a fresh plan without picking an unrelated one.
- The CLI initializer respects explicitly shared plan and archive trees when adding Git ignore rules. Existing ignore rules are not removed.
- Updated C++, Rust, Bash and PowerShell parsers improve code outline coverage. The minimum Obsidian version remains `1.14.5`.
