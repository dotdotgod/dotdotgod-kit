import { lstatSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path';
// @ts-expect-error The CLI memory subpath exports JavaScript without declarations.
import { isCanonicalFileId, normalizeDocumentationRoot, prepareContainedWrite, resolveContainedPath } from '@dotdotgod/cli/memory/paths';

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

export function preparePlanWrite(cwd: string, rawPath: string, planDirectory: string): PlanWriteBoundary | undefined {
  if (!isCanonicalFileId(planDirectory) || normalizeDocumentationRoot(planDirectory) !== planDirectory) return;
  const path = rawPath.replace(/^@/, "");
  // Reject aliases the host file tools would expand or normalize differently.
  if (/^[~@]|^file:|[\x00-\x1f\x7f-\x9f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069\u00a0\u2000-\u200a\u202f\u205f\u3000]/.test(path) || path.includes("\\") || path.split("/").includes("..")) return;
  const base = resolve(cwd, planDirectory);
  const workspace = resolve(cwd);
  const realRoot = canonicalPath(workspace, ".");
  const absolute = resolve(workspace, path);
  if (!inside(workspace, absolute) && !inside(realRoot, absolute)) return;
  const logical = relative(inside(workspace, absolute) ? workspace : realRoot, absolute);
  const target = resolve(workspace, logical);
  if (!inside(workspace, target) || !inside(base, target)) return;
  const parts = relative(base, target).split(sep);
  const file = parts.pop()!;
  if (!parts.length || !parts.every(part => /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(part))
    || !/^[A-Z0-9]+(?:_[A-Z0-9]+)*\.md$/.test(file) || /^(AGENTS|CLAUDE|CODEX)\.md$/.test(file)) return;
  const segments = relative(cwd, target).split(sep);
  if (segments.some(part => part.toLowerCase() === ".pi")) return;
  const directory = resolveContainedPath(cwd, planDirectory, { mustExist: false, noSymlinks: true });
  const checked = prepareContainedWrite(cwd, logical);
  if ((directory.stat && !directory.stat.isDirectory()) || directory.canonicalId !== planDirectory
    || checked.canonicalId !== segments.join("/") || !inside(directory.realTarget, checked.realTarget)
    || checked.realTarget === directory.realTarget) return;
  return checked;
}

export interface PlanWriteBoundary {
  canonicalId: string;
  realTarget: string;
  ancestor: string;
  ancestorStat: { dev: bigint; ino: bigint };
  stat: { dev: bigint; ino: bigint } | null;
}

export function planWriteTarget(cwd: string, rawPath: string, planDirectory: string): string | undefined {
  try { return preparePlanWrite(cwd, rawPath, planDirectory)?.realTarget; }
  catch { return undefined; }
}
