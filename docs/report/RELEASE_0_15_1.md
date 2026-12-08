# Release 0.15.1

Node (including Pi) and Hermes now upgrade three known legacy layouts of `impact.sqlite` on first access. No manual command is required. The runtime saves a SQLite backup before converting the schema; existing pending edits, notice flags, and expiry times are preserved. Current stores are not rewritten, and unknown layouts are not migrated.

See the [upgrade guide](../spec/BREAKING_UPGRADE.md#recover-an-incompatible-store) for backup locations and recovery steps. This change does not migrate `context.sqlite`.
