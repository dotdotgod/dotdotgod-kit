# Pinned Parser Grammars

## TypeScript And TSX

TypeScript and TSX WASM are generated from tree-sitter-typescript 0.23.2
(npm integrity sha512-e04JUUKxTT53/x3Uq1zIL45DoYKVfHH4CZqwgZhPg5qYROl5nQjV+85ruFzFGZxu+QeFVbRTPDRnqL9UbU4VeA==),
with tree-sitter-javascript 0.23.1, tree-sitter-cli 0.25.10, and emsdk 4.0.4.
The MIT license is retained as TYPESCRIPT_LICENSE.

The small source patch in ../grammar-patches.mjs adds import types as
primary types and typeof operands with their own conflict/precedence handling.
It fixes generic typeof-import calls and qualified import-type arrays without
changing application text or hiding tree-sitter error nodes.

To regenerate, extract the pinned npm grammar into a disposable directory, install
its exact JavaScript dependency without lifecycle scripts
(`npm install --ignore-scripts --omit=dev --no-package-lock tree-sitter-javascript@0.23.1`), then run from checkout:

```sh
TREE_SITTER_CLI=/path/to/tree-sitter-0.25.10 node scripts/build-typescript-parsers.mjs /path/to/extracted/package --docker
```

## C#

C# WASM is generated from tree-sitter-c-sharp 0.23.5
(npm integrity sha512-xJGOeXPMmld0nES5+080N/06yY6LQi+KWGWV4LfZaZe6srJPtUtfhIbRSN7EZN6IaauzW28v6W4QHFwmeUW6HQ==),
with tree-sitter-cli 0.25.10 and emsdk 4.0.4. Its MIT license is retained as
CSHARP_LICENSE. The source tarball is
https://registry.npmjs.org/tree-sitter-c-sharp/-/tree-sitter-c-sharp-0.23.5.tgz.

This grammar recognizes collection expressions, including empty and spread forms.
The small ../grammar-patches.mjs patch adds required to the grammar's
contextual identifier choice: it remains a member modifier but can also name a
pattern variable used as required[i]. No application text or parse errors are
rewritten. Extract the pinned npm tarball into a fresh disposable directory:

```sh
TREE_SITTER_CLI=/path/to/tree-sitter-0.25.10 node scripts/build-csharp-parser.mjs /path/to/extracted/package --docker
```

## C++, Rust, Bash And PowerShell

These overrides patch the same upstream revisions that VS Code packages in
[@vscode/tree-sitter-wasm 0.3.1](https://github.com/microsoft/vscode-tree-sitter-wasm/blob/v0.3.1/build/main.ts).
This retains stock Rust support for raw references, identifiers named `raw`,
`unsafe extern` and let chains. The bundled MIT licenses include C, which the
C++ grammar inherits. The patches are in [grammar-patches.mjs](../grammar-patches.mjs).

| Grammar | Source | Patch |
| --- | --- | --- |
| [C++](https://github.com/tree-sitter/tree-sitter-cpp) | `12bd6f7e96080d2e70ec51d4068f2f66120dde35`, with tree-sitter-c 0.23.6 | Recognize Windows SDK calling conventions `WINAPI`, `APIENTRY` and `CALLBACK`. |
| [Rust](https://github.com/tree-sitter/tree-sitter-rust) | `261b20226c04ef601adbdf185a800512a5f66291` | Allow outer attributes on struct pattern fields. |
| [Bash](https://www.npmjs.com/package/tree-sitter-bash/v/0.25.0) | npm 0.25.0 | Treat escaped square brackets as literals in shell patterns. |
| [PowerShell](https://github.com/airbus-cert/tree-sitter-powershell) | `9379c77984af1f3d3d7e3cc5e897de3496725280` | Parse comma-separated bare command arguments without accepting empty elements. |

Use fresh disposable checkouts with the revisions above at `cpp`, `rust`, and
`powershell` under a common directory. In `cpp`, install the base grammar with
`npm ci --ignore-scripts --omit=dev`. Unpack the Bash npm tarball at `bash`
under the same directory. Its npm integrity is
`sha512-gZtlj9+qFS81qKxpLfD6H0UssQ3QBc/F0nKkPsiFDyfQF2YBqYvglFJUzchrPpVhZe9kLZTrJ9n2J6lmka69Vg==`.
Build from the kit root with tree-sitter-cli 0.25.10 and emsdk 4.0.4:

```sh
TREE_SITTER_CLI=/path/to/tree-sitter-0.25.10 node scripts/build-platform-parsers.mjs /path/to/disposable/grammars --docker
```

## Runtime And Distribution

Docker builds use emscripten/emsdk:4.0.4. Grammars without overrides and the runtime
remain supplied by @vscode/tree-sitter-wasm 0.3.1. Runtime and grammar hashes
participate in outline cache identity; EXTRACTOR_ID also invalidates legacy JSON
records. The published CLI package includes these overrides and their licenses.

These are syntax grammars, not C# compiler validation. For example, the upstream
grammar accepts a standalone range expression [..] as a collection element even
though the compiler rejects it. Genuine tree-sitter ERROR/missing nodes still
produce partial status; other unsupported/new forms can remain incomplete.
