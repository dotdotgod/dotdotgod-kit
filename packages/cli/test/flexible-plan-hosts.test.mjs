import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { openCodeFiles } from '../src/adapters/hosts/opencode.mjs';
import { setupCodexPlan } from '../src/adapters/codex-plan.mjs';
import { cases, createFixture } from './fixtures/flexible-paths/workspace.mjs';

const configName = 'dotdotgod.config.json';
const area = (role, path) => ({ id: role, role, paths: [path], scope: 'local', freshness: 'fresh' });
const pluginConfig = (plan, archive) => ({ documentation: { root: '.' }, memory: { areas: [
  area('active-task-intent', plan), area('historical-memory-map', archive),
] } });

async function setupFixture(t, name) {
  const fixture = createFixture(t, name);
  // macOS TMPDIR may traverse /var; Codex rejects symlink ancestors on all fixture paths.
  const root = realpathSync(fixture.root);
  const home = realpathSync(fixture.home);
  const base = realpathSync(fixture.base);
  const codex = join(base, 'fake-codex');
  const catalog = join(base, 'models.json');
  const codexHome = join(home, '.codex');
  writeFileSync(catalog, '{"models":[{"slug":"fixture"}]}');
  writeFileSync(codex, `#!${process.execPath}\n` + String.raw`
    const readline = require('node:readline');
    if (process.argv[2] === '--version') console.log('codex-cli 0.163.0');
    else readline.createInterface({ input: process.stdin }).on('line', line => {
      const { id, method } = JSON.parse(line);
      if (id) console.log(JSON.stringify({ id, result: method === 'config/read' ? { config: {} } : {} }));
    });
  `, { mode: 0o700 });
  const ctx = { cwd: root, homeDir: home, coreVersion: 'test', env: { HOME: home, CODEX_HOME: codexHome, TMPDIR: base } };
  const plugin = join(base, 'opencode');
  const cliEntry = realpathSync(new URL('../bin/dotdotgod.mjs', import.meta.url));
  for (const [name, bytes] of openCodeFiles({ mode: 'pinned', nodePath: process.execPath, cliEntry })) {
    const target = join(plugin, name);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes);
  }
  const [{ loadRuntime }, { registerPlan }] = await Promise.all(['runtime', 'plan'].map(name =>
    import(pathToFileURL(join(plugin, 'src', `${name}.mjs`)))));
  const { planRoutes } = await loadRuntime();
  const codexSetup = (target = root) => setupCodexPlan(ctx, { root: target, confirm: true, codex, catalog });
  const setConfig = (data, target = root) => writeFileSync(join(target, configName), JSON.stringify(data));
  return { root, base, planRoutes, codexHome, codexSetup, setConfig, registerPlan };
}

async function openCodePlan(f) {
  const nativeDir = join(homedir(), '.opencode/plan');
  const original = [{ action: 'edit', resource: '*', effect: 'deny' },
    { action: 'edit', resource: join(nativeDir, '*'), effect: 'allow' }];
  const agent = { permissions: structuredClone(original) };
  let hook;
  await f.registerPlan({
    app: { version: '2.1.2' }, location: { directory: f.root },
    agent: { transform: async fn => fn({ update: (_, fn) => fn(agent) }) },
    session: { get: async () => ({ location: { directory: f.root } }), hook: async (_, fn) => { hook = fn; } },
  }, f.root, f.planRoutes);
  const reminder = `You are in Plan mode. Discuss the plan with the user directly in the conversation. Do not create or update plan files unless the user explicitly asks you to; when they do, write them only in:\n${nativeDir}\nYou remain in Plan mode until the user switches agents. If the user asks you to implement changes, do not do so. Tell them they need to switch agents.`;
  const event = { agent: 'plan', sessionID: 'local', messages: [{ role: 'user', content: reminder }], system: [] };
  await hook(event);
  return { original, agent, event, reminder };
}

async function verifyRoutes(f, plan, archive) {
  const { original, agent, event } = await openCodePlan(f);
  assert.deepEqual(agent.permissions, [original[0],
    { action: 'edit', resource: join(f.root, plan, '*'), effect: 'allow' },
    { action: 'edit', resource: `${plan}/*`, effect: 'allow' }]);
  assert.ok(event.system[0].text.includes(join(f.root, plan, '<task-slug>/README.md')));
  assert.ok(event.system[0].text.includes(`${archive}/plan/<task-slug>/`));
  const result = await f.codexSetup();
  assert.equal(result.planDir, join(f.root, plan));
  const profile = readFileSync(result.profilePath, 'utf8');
  assert.match(profile, /extends = ":read-only"/);
  assert.ok(profile.includes(`[permissions.dotdotgod-plan.filesystem.${JSON.stringify(f.root)}]\n"." = "read"\n`));
  assert.deepEqual(profile.split('\n').filter(line => line.endsWith(' = "write"')), [`${JSON.stringify(plan)} = "write"`]);
  const prompt = JSON.parse(readFileSync(result.catalogPath, 'utf8')).models[0].model_messages.collaboration_modes.plan;
  assert.ok(prompt.includes(`outside \`${plan}/\``));
  assert.ok(prompt.includes(`\`${plan}/<task-slug>/README.md\``));
  assert.ok(prompt.includes(`\`${archive}/plan/<task-slug>/\``));
}

for (const [name, { planDirectory, archiveDirectory }] of Object.entries(cases.matrix)) {
  test(`${name}: both native hosts resolve the same active and archive routes`, async t => {
    await verifyRoutes(await setupFixture(t, name), planDirectory, archiveDirectory);
  });
}

test('both native hosts use concrete roles and preserve literal paths and raw containment', async t => {
  const f = await setupFixture(t, 'M1');
  f.setConfig(pluginConfig('./missing/../custom/Team Plans $&/**', 'past/INDEX.md'));
  await verifyRoutes(f, 'custom/Team Plans $&', 'past');
});

test('bad plan routes cause no Codex artifacts and no OpenCode redirect', async t => {
  const f = await setupFixture(t, 'M1');
  const config = join(f.root, configName);
  const rejected = async (root = f.root) => {
    assert.equal(f.planRoutes(root), null);
    await assert.rejects(f.codexSetup(root), { code: /^(?:CONFIG_PARSE_ERROR|SYMLINK_REJECTED|UNSAFE_PATH_CHARS|IO_ERROR)$/ });
    assert.equal(existsSync(f.codexHome), false);
    assert.equal(existsSync(join(root, '.dotdotgod/codex-plan')), false);
  };
  for (const plan of ['', '.', 'a/..', '../outside', '*/plans', 'custom/**/plans', 'bad"quote', "bad'quote", 'bad`quote', 'new\nline', 'bad\ud800']) {
    f.setConfig(pluginConfig(plan, 'past/INDEX.md'));
    await rejected();
  }
  for (const documentationRoot of ['', '/outside', 'hand[book]', 'bad\u202eline']) {
    f.setConfig({ documentation: { root: documentationRoot } });
    await rejected();
  }
  f.setConfig(pluginConfig('custom/plans', '../outside/INDEX.md'));
  await rejected();
  f.setConfig(pluginConfig('README.md', 'past/INDEX.md'));
  await rejected();
  symlinkSync(f.base, join(f.root, 'link'));
  for (const route of ['link/plans', 'link/../custom/plans']) {
    f.setConfig(pluginConfig(route, 'past/INDEX.md'));
    await rejected();
  }
  f.setConfig({ documentation: { root: 'link/..' } });
  await rejected();
  writeFileSync(config, '{');
  await rejected();
  writeFileSync(config, '{}' + ' '.repeat(256 * 1024));
  await rejected();
  rmSync(config);
  const outside = join(f.base, 'outside.json');
  writeFileSync(outside, '{}');
  symlinkSync(outside, config);
  await rejected();

  const { original, agent, event, reminder } = await openCodePlan(f);
  assert.deepEqual(agent.permissions, original);
  assert.equal(event.messages[0].content, reminder);
  assert.match(event.system[0].text, /PLAN COMPATIBILITY/);
});

test('Codex serializes literal workspace roots that OpenCode rejects', async t => {
  const f = await setupFixture(t, 'M1');
  const controlRoot = join(f.base, 'work\nspace');
  mkdirSync(controlRoot);
  assert.equal(f.planRoutes(controlRoot), null);
  await assert.rejects(f.codexSetup(controlRoot), { code: 'UNSAFE_PATH_CHARS' });
  assert.equal(existsSync(f.codexHome), false);
  assert.equal(existsSync(join(controlRoot, '.dotdotgod/codex-plan')), false);

  for (const name of ['work[space]', 'work"space', "work'space"]) {
    const root = join(f.base, name);
    mkdirSync(root);
    assert.equal(f.planRoutes(root), null);
    const { planDir, profilePath, catalogPath } = await f.codexSetup(root);
    assert.equal(planDir, join(root, 'docs/plan'));
    const profile = readFileSync(profilePath, 'utf8');
    assert.ok(profile.includes(`[permissions.dotdotgod-plan.filesystem.${JSON.stringify(root)}]\n"." = "read"\n`));
    assert.ok(profile.includes(`model_catalog_json = ${JSON.stringify(catalogPath)}\n`));
    assert.deepEqual(profile.split('\n').filter(line => line.endsWith(' = "write"')), ['"docs/plan" = "write"']);
  }
});
