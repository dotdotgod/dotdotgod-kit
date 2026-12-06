## Goal

Create a non-destructive dotdotgod baseline with canonical agent instructions, thin agent entrypoints, documentation indexes, a project config selected from an appropriate initialization template, and local-memory ignore rules.

## Template Selection

1. Inspect existing agent instructions, the root README, docs indexes, major top-level directories, config, and ignore rules.
2. Discover custom templates as individual JSON files under `~/.dotdotgod/templates/`. Built-in templates are `software`, `research`, `case-and-evidence`, `publication`, `portfolio`, and `policy`.
3. Choose from project evidence:
   - `software`: application, library, or infrastructure projects organized around specs, architecture, source, and tests.
   - `research`: research diaries, dated records, reports, artifacts, and evaluation evidence.
   - `case-and-evidence`: canonical case records, evidence or legal grounds, and case outputs.
   - `publication`: briefs, outlines, chapters, claims, manuscripts, and research sources.
   - `portfolio`: strategy, positions, ledgers, journals, and market research.
   - `policy`: policy sections, integrated proposals, evidence, and submission outputs.
4. Consider custom templates by filename and config contents. A same-name custom template replaces the built-in template completely.
5. Ask the user when multiple choices are plausible and materially change memory areas or traceability. With insufficient evidence, use `~/.dotdotgod/config.json` `defaultTemplate`, then `software`.
6. Report the selected template and a concise reason.

## Workflow

1. Preserve existing files and unrelated user work.
2. Preview with `dotdotgod init <project-root> [--documentation-root PATH] --template <name> --dry-run` when available; otherwise run `{{INIT_SCRIPT_COMMAND}} [--documentation-root PATH] --template <name> --dry-run`. Omit `--dry-run` to apply. `PATH` defaults to `docs` for new projects; `.` puts the documentation scaffold at the project root without replacing its README. An existing config supplies the root unless an explicit option conflicts; init never migrates files. Missing local-memory/cache entries may be appended to `.gitignore`.
3. The POSIX fallback supports bundled templates without Node or Python. If a custom template was selected and the CLI is unavailable, stop and explain that custom templates require the CLI; do not silently substitute another template.
4. Validate the initialized project with `dotdotgod validate <project-root>` when available.
5. Report created and skipped files, the selected template, validation failures, and unresolved instruction conflicts.
