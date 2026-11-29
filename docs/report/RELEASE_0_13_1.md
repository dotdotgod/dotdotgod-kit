# Release 0.13.1

- Pi Plan Mode still opens review when an active plan README is successfully written or edited in the same turn as an intent-check error. The error alone does not open a review.
- Plan Mode intent detection no longer treats a generic request to proceed as a reference to a named saved plan. It distinguishes replies to chat proposals from references to saved plans.
- HTTP decision providers report `missing_api_key` when the configured API-key environment variable is unset or empty. No request is sent, and diagnostics do not reveal the variable name or value.
- The CLI, Pi adapter, and Obsidian plugin are aligned at `0.13.1`. The minimum Obsidian version remains `1.14.5`.
