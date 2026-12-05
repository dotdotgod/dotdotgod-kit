# Validation Rule Boundaries

The validator owns dotdotgod-specific structure checks:

- Markdown files matched by the resolved traceability policy include valid fenced `json dotdotgod` traceability blocks as the final section. The default policy matches `docs/spec/**` and excludes README files.
- Optional `--check-index` validation verifies eligible file bytes and the committed outline identity against the structural SQLite cache without migration, repair, or new sidecars. A v15-only cache reports `schema-mismatch` so stale graph indexes are visible without running `status` separately.
- `docs/` directory names are kebab-case.
- Markdown files under `docs/` are UPPER_SNAKE_CASE or `README.md`.
- Markdown files stay within configurable line and character budgets unless explicitly excluded; generated traceability-link regions and canonical `json dotdotgod` traceability blocks are ignored for these budgets.
- Directories with multiple markdown files include `README.md`.
- Local markdown links and anchors point to existing targets.
- Ordinary shared-to-local Markdown links and concrete inline-code paths fail scope validation; local sources remain unrestricted by this new rule. Layout examples are allowed in inline code. A dedicated validator helper preserves line offsets without changing graph extraction. See `docs/spec/REFERENCE_SCOPE_VALIDATION.md` for the contract; traceability retains its separate stricter rules.
- Optional config files use valid memory-area, traceability, validation, and impact-ranking settings.
- Active plans, completed plans, and temporary reports use the expected task/report directory shapes.
- `.gitignore` excludes local plan/archive memory and `.dotdotgod`.

The validator does not own general markdown style formatting. Use Prettier or markdownlint separately if a project wants style linting.

Traceability validation is CLI-owned because project docs are user-editable. Errors include block-shape and property guidance. Projects may configure enforced path arrays, but valid traceability blocks share one schema.

Generated Markdown traceability link sections are derived from the canonical fenced `json dotdotgod` block and are identified only by dotdotgod HTML comment sentinels, not by heading text:

- The validator reports malformed sentinel pairs and drift from the canonical JSON block, including stale generated links or non-compact traceability JSON.
- The explicit sync tooling owns insertion, replacement, and compact JSON normalization.

Markdown size validation uses `validation.markdown.maxLines`, `validation.markdown.maxChars`, and `validation.markdown.exclude` from project config. CLI `--max-lines` and `--max-chars` override configured numeric budgets for one run. Size exclusions skip only `FILE_TOO_LONG` and `FILE_TOO_LARGE`; all other validation rules still apply.
