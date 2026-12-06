import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, rmSync, symlinkSync, linkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { prepareClaudePlans, applyClaudePlans } from '../src/claude-plans.mjs';
import { defaultMemoryConfig } from '../src/memory/config.mjs';

const cli = new URL('../bin/dotdotgod.mjs', import.meta.url);
function init(root, ...args) {
  const result = spawnSync(process.execPath, [cli.pathname, 'init', root, '--json', ...args], { encoding: 'utf8', env: { ...process.env, HOME: root } });
  return { ...result, value: JSON.parse(result.stdout) };
}

test('Claude native plans are opt-in, merged, dry-run safe and idempotent', () => {
  const root = mkdtempSync(join(tmpdir(), 'claude-plans-'));
  try {
    assert.equal(init(root).status, 0);
    const path = join(root, '.claude/settings.json');
    assert.equal(existsSync(path), false);
    mkdirSync(join(root, '.claude'));
    const settings = { permissions: { deny: ['Write(./secrets/**)'] }, model: 'keep' };
    writeFileSync(path, JSON.stringify(settings));
    const dry = init(root, '--claude-plans', '--dry-run');
    assert.equal(dry.status, 0);
    assert.equal(dry.value.actions.at(-1).status, 'would_update');
    assert.deepEqual(JSON.parse(readFileSync(path)), settings);
    assert.equal(init(root, '--claude-plans').status, 0);
    assert.deepEqual(JSON.parse(readFileSync(path)), { ...settings, plansDirectory: 'docs/plan' });
    const previous = readFileSync(path, 'utf8');
    assert.equal(init(root, '--claude-plans').value.actions.at(-1).status, 'skipped');
    assert.equal(readFileSync(path, 'utf8'), previous);
    writeFileSync(path, '{"plansDirectory":"./custom"}');
    assert.equal(init(root, '--claude-plans').value.actions.at(-1).value, './custom');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('invalid settings and symlinks fail before scaffolding; documentation-root is honored', () => {
  const root = mkdtempSync(join(tmpdir(), 'claude-plan-validation-'));
  try {
    mkdirSync(join(root, '.claude'));
    const path = join(root, '.claude/settings.json');
    for (const content of ['{broken', 'null', '[]']) {
      writeFileSync(path, content);
      assert.equal(init(root, '--claude-plans').status, 2);
      assert.equal(existsSync(join(root, 'AGENTS.md')), false);
      assert.equal(readFileSync(path, 'utf8'), content);
    }
    rmSync(path);
    symlinkSync(join(root, 'elsewhere.json'), path);
    assert.equal(init(root, '--claude-plans').status, 2);
    rmSync(path);
    assert.equal(init(root, '--claude-plans', '--documentation-root', 'knowledge').status, 0);
    assert.equal(JSON.parse(readFileSync(path)).plansDirectory, 'knowledge/plan');
    rmSync(path);
    assert.equal(init(root, '--claude-plans').status, 0);
    assert.equal(JSON.parse(readFileSync(path)).plansDirectory, 'knowledge/plan');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('workspace-root and explicit role routes use canonical Claude settings', (t) => {
  const parent = mkdtempSync(join(tmpdir(), 'claude-plan-routes-'));
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  const fresh = join(parent, 'fresh');
  assert.equal(init(fresh, '--claude-plans', '--documentation-root', '.', '--dry-run').status, 0);
  assert.equal(existsSync(fresh), false);
  assert.equal(init(fresh, '--claude-plans', '--documentation-root', '.').status, 0);
  assert.equal(JSON.parse(readFileSync(join(fresh, '.claude/settings.json'))).plansDirectory, 'plan');

  const existing = join(parent, 'existing');
  mkdirSync(existing);
  mkdirSync(join(existing, 'redirect'));
  symlinkSync(parent, join(existing, 'redirect', 'outside'));
  const config = join(existing, 'dotdotgod.config.json');
  const route = path => writeFileSync(config, JSON.stringify({ documentation: { root: '.' }, memory: { areas: [
    { id: 'plans', paths: [path], role: 'active-task-intent', scope: 'local', freshness: 'fresh' },
  ] } }));
  for (const unsafe of ['.', 'redirect/outside/../custom/plans/**']) {
    route(unsafe);
    assert.equal(init(existing, '--claude-plans').status, 2);
    assert.equal(existsSync(join(existing, 'AGENTS.md')), false);
  }
  route('redirect/../custom/plans/**');
  mkdirSync(join(existing, '.claude'));
  const original = join(parent, 'user-settings.json');
  const settings = join(existing, '.claude/settings.json');
  writeFileSync(original, '{}');
  linkSync(original, settings);
  assert.equal(init(existing, '--claude-plans').status, 2);
  assert.equal(readFileSync(original, 'utf8'), '{}');
  assert.equal(existsSync(join(existing, 'AGENTS.md')), false);
  rmSync(settings);
  assert.equal(init(existing, '--claude-plans').status, 0);
  assert.equal(JSON.parse(readFileSync(settings)).plansDirectory, 'custom/plans');
});

test('settings changes between preview and apply are preserved', () => {
  const root = mkdtempSync(join(tmpdir(), 'claude-plan-concurrent-'));
  try {
    mkdirSync(join(root, '.claude'));
    const path = join(root, '.claude/settings.json');
    writeFileSync(path, '{}');
    const prepared = prepareClaudePlans(root, defaultMemoryConfig());
    writeFileSync(path, '{"model":"user edit"}');
    assert.throws(() => applyClaudePlans(prepared, false), /changed during/);
    assert.equal(readFileSync(path, 'utf8'), '{"model":"user edit"}');
  } finally { rmSync(root, { recursive: true, force: true }); }
});
