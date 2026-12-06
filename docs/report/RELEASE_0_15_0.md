# Release 0.15.0

## Before upgrading

Follow the [breaking upgrade guide](../spec/BREAKING_UPGRADE.md) before restarting any affected host.

- Stop affected processes and back up configuration, sessions, and databases. Migrate pre-v4 `context.sqlite` with a compatible older runtime before upgrading; the new runtime cannot migrate it. Quarantine incompatible derived indexes after backup and rebuild them with `dotdotgod index .`. Do not treat context or advisory databases as rebuildable indexes.
- Remove retired config fields (`load.pinnedPaths`, `load.pinnedBodies`, `planMode.writablePaths`, and obsolete `impactRanking` options), replace `always` in decision settings, and validate the config. Switch CLI callers from `queryDocumentation` to `queryProject` and remove `exportLegacy` calls.
- In Pi, use `/dd:load` instead of `/load`, and reload or review saved plans before resuming work rather than relying on legacy session state. Unregister old standalone integrations through their hosts before installing unified adapters. In Obsidian, enable **Documents only** explicitly if you used `showFiles: false`.

## What’s new

- Set `documentation.root` to a workspace-relative directory such as `docs/team`, or to `.` for the workspace root. The default is still `docs`; paths cannot escape the workspace.
- Repeated graph impact checks do less filesystem work through a Git freshness fast path, SQLite WAL graph updates, and reuse of validated reports and query embeddings.
- `project_load` reduces repeated work through WAL checkpointing and parallel retrieval, and Pi avoids writing duplicate load snapshots.

The minimum Obsidian version remains **1.14.5**.
