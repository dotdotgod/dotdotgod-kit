import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { projectLoad } from '../src/context/project.mjs';
import { runAntigravityHook } from '../src/context/hooks-antigravity.mjs';
import { ImpactState } from '../src/context/impact-state.mjs';
import { createFixture } from './fixtures/flexible-paths/workspace.mjs';

const configFile = 'dotdotgod.config.json';
function put(root, path, content) {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

async function withMcp({ root, home }, run) {
  const client = new Client({ name: 'flexible-hosts', version: '1' });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL('../bin/dotdotgod.mjs', import.meta.url)), 'mcp'],
    cwd: root, stderr: 'pipe',
    env: { PATH: process.env.PATH, HOME: home, TMPDIR: home, XDG_CONFIG_HOME: home, DOTDOTGOD_PROJECT_ROOT: root },
  });
  // The SDK can return from close() after sending a signal, before the child exits.
  const exited = new Promise(resolve => { transport.onclose = resolve; });
  try {
    await client.connect(transport);
    await run((name, args = {}) => client.callTool({ name, arguments: args }));
  } finally {
    await client.close();
    await exited;
  }
}

function ok(result) {
  assert.notEqual(result.isError, true, JSON.stringify(result.structuredContent));
  assert.equal(result.structuredContent.ok, true, JSON.stringify(result.structuredContent));
  return result.structuredContent;
}

test('MCP initialize: workspace and nested roots, default dry-run, confirmation and omitted root', async t => {
  const fixture = createFixture(t, 'filesystem');
  await withMcp(fixture, async call => {
    for (const documentationRoot of ['.', 'handbook/team']) {
      const root = join(fixture.root, documentationRoot === '.' ? 'at-root' : 'nested');
      mkdirSync(root);
      const args = { root, documentationRoot };
      ok(await call('project_initialize', args));
      assert.deepEqual(readdirSync(root), []);
      assert.equal((await call('project_initialize', { ...args, dryRun: false })).isError, true);
      assert.deepEqual(readdirSync(root), []);
      put(root, 'README.md', 'User bytes\n');
      ok(await call('project_initialize', { ...args, dryRun: false, confirmWrite: true }));
      assert.equal(JSON.parse(readFileSync(join(root, configFile))).documentation.root, documentationRoot);
      assert.equal(readFileSync(join(root, 'README.md'), 'utf8'), 'User bytes\n');
      ok(await call('project_initialize', { root }));
    }
    for (const documentationRoot of ['../outside', 'a/link_out/../docs', '']) {
      const response = await call('project_initialize', { documentationRoot });
      assert.equal(Boolean(response.isError || response.structuredContent?.ok === false), true, documentationRoot);
      assert.equal(existsSync(join(fixture.root, configFile)), false);
    }
  });
});

test('MCP load: root corpus and external areas with missing primary, but not with unsafe primary', async t => {
  const workspace = createFixture(t, 'M4');
  const external = createFixture(t, 'M3');
  await withMcp(workspace, async call => {
    const rootMap = ok(await call('project_load'));
    assert.equal(rootMap.documentationRoot, '.');
    assert.equal(rootMap.documentationTree[0], './');
    assert.deepEqual(rootMap.documentationTree.filter(line => line === '  - README.md'), ['  - README.md']);
    assert.doesNotMatch(rootMap.documentationTree.join('\n'), /PRIVATE\.md|OUTPUT\.md|CamelCase|\.env-local\.md|^  - (?:plan|archive)\//m);
    rmSync(join(external.root, 'handbook'), { recursive: true });
    put(external.root, 'DESIGN.md', '# External\n\nbeacon evidence\n');
    const shared = await projectLoad({ root: external.root, focus: 'beacon', readOnly: true });
    assert.ok(shared.query?.results.some(hit => hit.path === 'DESIGN.md'), JSON.stringify(shared.query));
    for (const map of [ok(await call('project_load', { root: external.root })), shared]) {
      assert.equal(map.ok, true);
      assert.equal(map.documentationRoot, 'handbook');
      assert.match(map.documentationTree.join('\n'), /DESIGN\.md/);
    }
    assert.equal(existsSync(join(external.root, '.dotdotgod')), false);
    symlinkSync(workspace.root, join(external.root, 'handbook'));
    const config = external.fixture.config;
    for (const root of ['handbook', 'handbook/../book', 'missing/../handbook/../book']) {
      put(external.root, configFile, JSON.stringify({ ...config, documentation: { root } }));
      const map = (await call('project_load', { root: external.root })).structuredContent;
      assert.equal(map.mapUnavailable.code, 'MAP_UNAVAILABLE');
      assert.equal((await projectLoad({ root: external.root, readOnly: true })).ok, false);
    }
  });
});

test('MCP impact: canonical code and documentation IDs, safe missing targets, denial before acknowledgement', async t => {
  const fixture = createFixture(t, 'filesystem');
  const { root, base } = fixture;
  put(root, configFile, JSON.stringify({ documentation: { root: '.' } }));
  await withMcp(fixture, async call => {
    const contextSessionId = 'flexible-impact';
    const state = new ImpactState(root, contextSessionId);
    state.mark(['./src/app.ts', 'docs/alias.md', 'src/deleted.ts']);
    for (const bad of ['a/link_out/../README.md', join(base, 'outside/README.md'), 'docs/secret.md', 'a/dangling', 'a/loop']) {
      const rejected = await call('project_impact', { contextSessionId, paths: ['src/app.ts', bad] });
      assert.equal(rejected.isError, true, bad);
      assert.equal(rejected.structuredContent.error, 'Changed paths must be safe targets inside the project.');
      assert.equal(state.status().count, 3);
    }
    const paths = ['./src/app.ts', join(root, 'src/app.ts'), 'docs/code.md', 'docs/alias.md', 'handbook/GUIDE.md', 'a/../src/deleted.ts'];
    const result = ok(await call('project_impact', { contextSessionId, paths }));
    assert.deepEqual(result.checked, ['src/app.ts', 'handbook/GUIDE.md', 'src/deleted.ts']);
    assert.equal(state.status().count, 0);
  });
});

test('Antigravity reminds and suppresses by the resolved plan/archive and preserves raw edit paths', async t => {
  const { root, base } = createFixture(t, 'filesystem');
  const area = (id, role, path) => ({ id, role, paths: [path], scope: 'local', freshness: 'fresh' });
  const config = { documentation: { root: '.handbook' }, memory: { areas: [
    area('active', 'active-task-intent', 'a/../custom/planning/**'),
    area('history', 'historical-memory-map', 'records/README.md'),
  ] } };
  put(root, configFile, JSON.stringify(config));
  const artifactDirectoryPath = join(base, 'artifacts');
  put(artifactDirectoryPath, 'implementation_plan.md', '# Plan');
  const opts = { cwd: root, workspacePaths: [root], conversationId: 'flexible-antigravity', artifactDirectoryPath };
  const edit = Path => runAntigravityHook('posttooluse', { ...opts, toolCall: { name: 'write_file', args: { Path } } });
  const pre = () => runAntigravityHook('preinvocation', opts);
  await edit(join(artifactDirectoryPath, 'implementation_plan.md'));
  assert.match((await pre()).injectSteps[0].systemMessage.systemMessage, /custom\/planning\/<task-slug>/);
  await edit('records/archived.md');
  await edit('a/link_out/../README.md');
  assert.deepEqual(await pre(), {});
  put(artifactDirectoryPath, 'implementation_plan.md', '# Updated plan');
  await edit(join(artifactDirectoryPath, 'implementation_plan.md'));
  await edit('custom/planning/task/README.md');
  assert.deepEqual(await pre(), {});
  put(artifactDirectoryPath, 'implementation_plan.md', '# Another plan');
  await edit(join(artifactDirectoryPath, 'implementation_plan.md'));
  config.memory.areas[0].paths = ['.'];
  put(root, configFile, JSON.stringify(config));
  assert.deepEqual(await pre(), {});
});
