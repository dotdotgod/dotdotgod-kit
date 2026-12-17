# Initializer And Publishing Smoke Tests

## Initializer Parity

```bash
node packages/cli/bin/dotdotgod.mjs init <fixture-root> --dry-run --project-name fixture-name
sh packages/pi/skills/project-initializer/scripts/init_project.sh --dry-run --project-name fixture-name <fixture-root>
sh packages/cli/assets/initializer/scripts/init_project.sh --dry-run --project-name fixture-name <fixture-root>
```

Confirm each initializer path reports `docs/plan`, `docs/archive`, and `.dotdotgod` `.gitignore` entries. Confirm only `software` and `research` create `docs/spec`, `docs/arch`, and `docs/test`; other templates list only their domain areas in generated maps. Also confirm adapter guidance does not stop when `dotdotgod` is absent; it should use the bundled shell fallback and still create README indexes needed for manual project-memory loading.

## Published Pi Adapter Install

Use a disposable Pi profile. Install the published default tag with `pi install npm:@dotdotgod/pi`. For a release candidate, use matching CLI and Pi tarballs instead.

Confirm the resolved versions, restart Pi and verify that `/dd:load` appears. For the published package, run `pi uninstall npm:@dotdotgod/pi`, restart Pi and confirm the command disappears. Discard the test profile.

Only after release approval, use `pnpm run publish:all` to publish the CLI before Pi. The root and Obsidian packages are private.

## README Landing Review

Root and package READMEs should lead with dotdotgod value and avoid implying Pi-style runtime enforcement for Claude Code or Codex adapters.
