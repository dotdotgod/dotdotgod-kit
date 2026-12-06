import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import cases from './cases.json' with { type: 'json' };

export { cases };

export function createFixture(t, name) {
  const base = mkdtempSync(join(tmpdir(), 'dotdotgod-flexible-paths-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, 'workspace');
  const home = join(base, 'home');
  mkdirSync(root);
  mkdirSync(home);
  const fixture = name === 'filesystem' ? cases.filesystem : cases.matrix[name];
  const put = (directory, path, content = `# Fixture: ${path}\n`) => {
    const target = join(directory, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  };
  for (const path of fixture.directories ?? []) mkdirSync(join(root, path), { recursive: true });
  for (const path of fixture.files) put(root, path);
  for (const path of fixture.outsideFiles ?? []) put(base, path);
  for (const [path, target] of Object.entries(fixture.symlinks ?? {})) symlinkSync(target, join(root, path));
  if (fixture.config) put(root, 'dotdotgod.config.json', JSON.stringify(fixture.config));
  return { root, home, base, fixture };
}
