import { closeSync, constants, fstatSync, ftruncateSync, lstatSync, mkdirSync, openSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { resolvePlanDirectory } from './memory/config.mjs';
import { prepareContainedWrite, readContainedFile, recheckContainedWrite, resolveContainedPath } from './memory/paths.mjs';

const settingsPath = '.claude/settings.json';

// Preflight before initialization writes anything. Never follow settings symlinks.
export function prepareClaudePlans(root, config) {
  const path = join(root, settingsPath);
  const rootExists = lstatSync(root, { throwIfNoEntry: false });
  const expected = rootExists ? prepareContainedWrite(root, settingsPath) : null;
  const value = resolvePlanDirectory(config);
  if (rootExists) {
    const plan = resolveContainedPath(root, resolvePlanDirectory(config, { raw: true }), { mustExist: false, noSymlinks: true });
    if (plan.stat && !plan.stat.isDirectory()) throw new Error('Expected a Claude plan directory.');
  }
  const current = expected?.stat ? readContainedFile(root, settingsPath, 'utf8') : null;
  const settings = current === null ? {} : JSON.parse(current);
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw new Error('Claude settings must be a JSON object.');
  if (Object.hasOwn(settings, 'plansDirectory')) return {
    status: 'skipped', path, reason: 'Existing plansDirectory preserved.', value: settings.plansDirectory,
  };
  return { status: current === null ? 'created' : 'updated', path, value, root, expected, current,
    content: `${JSON.stringify({ ...settings, plansDirectory: value }, null, 2)}\n` };
}

export function applyClaudePlans(prepared, dryRun) {
  const { content, current, root, expected, ...result } = prepared;
  if (!content) return result;
  if (dryRun) return { ...result, status: `would_${result.status === 'created' ? 'create' : 'update'}` };
  const checked = expected ? recheckContainedWrite(root, settingsPath, expected) : prepareContainedWrite(root, settingsPath);
  if (current === null) {
    if (checked.stat) throw new Error('Claude settings appeared during initialization.');
    mkdirSync(dirname(checked.realTarget), { recursive: true });
    const target = prepareContainedWrite(root, settingsPath);
    if (target.realTarget !== checked.realTarget || target.stat) throw new Error('Claude settings target changed during initialization.');
    writeFileSync(target.realTarget, content, { flag: 'wx' });
    return result;
  }
  if (readContainedFile(root, settingsPath, 'utf8') !== current) throw new Error('Claude settings changed during initialization; retry without overwriting them.');
  const fd = openSync(checked.realTarget, constants.O_WRONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const opened = fstatSync(fd, { bigint: true });
    recheckContainedWrite(root, settingsPath, expected);
    if (opened.dev !== expected.stat.dev || opened.ino !== expected.stat.ino || opened.mtimeNs !== expected.stat.mtimeNs) throw new Error('Claude settings changed during initialization.');
    writeFileSync(fd, content);
    ftruncateSync(fd, Buffer.byteLength(content));
  } finally { closeSync(fd); }
  return result;
}
