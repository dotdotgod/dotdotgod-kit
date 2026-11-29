import { lstatSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path';

export function canonicalPath(cwd: string, path: string): string {
  let ancestor = resolve(cwd, path);
  const suffix: string[] = [];
  for (;;) {
    try { return resolve(realpathSync(ancestor), ...suffix); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      try {
        if (lstatSync(ancestor).isSymbolicLink()) throw new Error(`Unresolved symlink: ${ancestor}`);
      } catch (statError) {
        if ((statError as NodeJS.ErrnoException).code !== 'ENOENT') throw statError;
      }
      const parent = dirname(ancestor);
      if (parent === ancestor) throw error;
      suffix.unshift(basename(ancestor));
      ancestor = parent;
    }
  }
}

function inside(root: string, target: string): boolean {
  const path = relative(root, target);
  return path === '' || (!isAbsolute(path) && path !== '..' && !path.startsWith(`..${sep}`));
}

export function planWriteTarget(cwd: string, rawPath: string, planDirectory: string): string | undefined {
  const path = rawPath.replace(/^@/, "");
  // Reject aliases the host file tools would expand or normalize differently.
  if (/^[~@]|^file:|[\x00-\x1f\x7f-\x9f\u00a0\u2000-\u200a\u202f\u205f\u3000]/.test(path) || path.includes("\\") || path.split("/").includes("..")) return;
  const base = resolve(cwd, planDirectory);
  const target = resolve(cwd, path);
  if (!inside(cwd, base) || !inside(base, target)) return;
  const parts = relative(base, target).split(sep);
  const file = parts.pop()!;
  if (!parts.length || !parts.every(part => /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(part))
    || !/^[A-Z0-9]+(?:_[A-Z0-9]+)*\.md$/.test(file) || /^(AGENTS|CLAUDE|CODEX)\.md$/.test(file)) return;
  const segments = relative(cwd, target).split(sep);
  if (segments.some(part => [".pi", ".git", "node_modules"].includes(part))) return;
  let canonical = canonicalPath(cwd, ".");
  for (const [index, segment] of segments.entries()) {
    canonical = resolve(canonical, segment);
    try {
      const stat = lstatSync(canonical);
      if (index === segments.length - 1 ? !stat.isFile() || stat.nlink !== 1 : !stat.isDirectory()) return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  return canonical;
}
