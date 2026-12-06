## Goal

Create an implementation plan from maintained repository documentation before substantial source or configuration changes.

For substantial, risky, or resumable work, use `<plan-dir>/<task-slug>/README.md`. Resolve the plan and archive directories from the valid project configuration: use the concrete `active-task-intent` and `historical-memory-body` areas (or `historical-memory-map` when no archive body area is set). Without those roles, use `<documentation.root>/plan` and `<documentation.root>/archive`, omitting the `./` prefix for root `.`; the unconfigured defaults are `docs/plan` and `docs/archive`. Keep the plan in chat if the route is invalid or native permissions do not allow saving; do not fall back to another writable directory. Move a completed task to `<archive-dir>/plan/<task-slug>/` only after implementation and verification, outside Plan Mode. Use a short in-chat checklist for smaller work unless the user requests a saved plan.

## Workflow

1. Check for a matching active plan.
2. Reuse loaded memory and the documentation map, then use focused query and README indexes to select maintained docs and verify conclusions in them.
3. Inspect the source needed to confirm targets and constraints.
4. Run impact review on likely changed files and refine targets, risks, and verification. Finish all verifiable codebase, docs, caller, and impact investigation before presenting the plan.
5. For durable work, write and present the task README with scope, targets, executable steps, verification, and required completion gates.
6. Ask only product, UX, or policy questions the user owns, not facts verifiable in the repository. Resolve required decisions and stop until the user asks to execute the plan.

## Quality Rules

- In a saved plan, use advisory `## Evidence` only for material claims that can change scope, safety, compatibility, or verification. Use rows like `- E1 [Confirmed] <claim> | source: <repo-relative locator> | affects: <step/check>`; use `Ruled out` for rejected claims and `Unverified` with `gap:` describing the consequence and next check instead of `source:`. Evidence does not block approval.
- Ruling out one claim does not prove another. User decisions are not proof of technical facts. Do not invent citations or include raw logs, literal secrets, or machine-local paths.
- Keep plans concise, executable, and maintainable.
