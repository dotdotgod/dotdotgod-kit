import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { renderClaudeCodeFiles } from '../../src/adapters/hosts/claude-code.mjs';
import { renderCodexFiles } from '../../src/adapters/hosts/codex.mjs';
import { getAdapterStatus } from '../../src/adapters/index.mjs';

const pathBinding = { mode: 'path', command: 'dotdotgod' };
const pinned = { mode: 'pinned', nodePath: "/path with space/node's bin", cliEntry: '/stable/cli/bin/dotdotgod.mjs' };
const ctx = { coreVersion: '0.11.0' };
const workflows = ['project-load', 'doc-first-planning', 'project-initializer', 'impact-review'];

test('U-7: Claude and Codex render thin local marketplaces, workflows and direct runtime configurations', () => {
  const readJson = (files, path) => JSON.parse(files.get(path));
  for (const binding of [pinned, pathBinding]) {
    const claude = renderClaudeCodeFiles(binding, ctx);
    const codex = renderCodexFiles(binding, ctx);
    const claudeMarket = readJson(claude, '.claude-plugin/marketplace.json');
    const codexMarket = readJson(codex, '.agents/plugins/marketplace.json');
    assert.equal(claudeMarket.name, 'dotdotgod');
    assert.equal(codexMarket.name, 'dotdotgod');
    assert.deepEqual(claudeMarket.plugins, [{ name: 'dotdotgod', source: './plugin' }]);
    assert.deepEqual(codexMarket.plugins[0].source, { source: 'local', path: './plugins/dotdotgod' });
    const claudePlugin = readJson(claude, 'plugin/.claude-plugin/plugin.json');
    const codexPlugin = readJson(codex, 'plugins/dotdotgod/.codex-plugin/plugin.json');
    assert.equal(claudePlugin.version, ctx.coreVersion);
    assert.equal(codexPlugin.version, ctx.coreVersion);
    assert.equal(codexPlugin.mcpServers, './.mcp.json');
    assert.equal(codexPlugin.hooks, './hooks/hooks.json');
    const expected = binding.mode === 'pinned' ? { command: binding.nodePath, args: [binding.cliEntry, 'mcp'] }
      : { command: 'dotdotgod', args: ['mcp'] };
    assert.deepEqual(claudePlugin.mcpServers, { 'dotdotgod-context': expected });
    assert.deepEqual(readJson(codex, 'plugins/dotdotgod/.mcp.json').mcpServers, claudePlugin.mcpServers);
    for (const [host, files, plugin] of [['claude-code', claude, 'plugin'], ['codex', codex, 'plugins/dotdotgod']]) {
      const { hooks } = readJson(files, `${plugin}/hooks/hooks.json`);
      assert.deepEqual(Object.keys(hooks), ['SessionStart', 'UserPromptSubmit', 'PostToolUse']);
      for (const [event, groups] of Object.entries(hooks)) {
        const cmd = groups[0].hooks[0].command;
        const parsed = spawnSync('/bin/sh', ['-c', `printf '%s\\n' ${cmd}`], { cwd: realpathSync(tmpdir()), encoding: 'utf8' });
        assert.equal(parsed.status, 0);
        assert.deepEqual(parsed.stdout.trimEnd().split('\n'), [expected.command, ...expected.args.slice(0, -1), 'hook', host, event.toLowerCase()]);
      }
      for (const skill of workflows) assert.ok(files.has(`${plugin}/skills/${skill}/SKILL.md`));
      for (const initializer of ['scripts/init_project.sh', 'templates/dotdotgod.config.json']) {
        assert.ok(files.has(`${plugin}/skills/project-initializer/${initializer}`));
      }
      for (const [path, bytes] of files) {
        assert.doesNotMatch(path, /(?:^|\/)(?:mcp\/(?:cli|server)\.mjs|hooks\/runtime\.mjs|document-clarify|config\.toml)$/);
        assert.doesNotMatch(bytes.toString(), /\{\{[A-Z_]+\}\}|mcp\/cli\.mjs|mcp\/server\.mjs/);
      }
    }
    for (const workflow of ['load', 'plan', 'init', 'impact']) assert.ok(claude.has(`plugin/commands/dd/${workflow}.md`));
    assert.match(claude.get('plugin/commands/dd/init.md').toString(), /--claude-plans/);
  }
  const assets = new URL('../../assets/adapters/codex/', import.meta.url);
  assert.match(readFileSync(new URL('CODEX_LICENSE', assets), 'utf8'), /Apache License/);
  assert.match(readFileSync(new URL('CODEX_NOTICE', assets), 'utf8'), /OpenAI/);
});

test('U-7: Claude and Codex status ignore old plugin locations outside the managed target', (t) => {
  const homeDir = mkdtempSync(join(realpathSync(tmpdir()), 'ddg-hosts-'));
  t.after(() => rmSync(homeDir, { recursive: true, force: true }));
  const CODEX_HOME = join(homeDir, 'codex override');
  const context = { ...ctx, cwd: homeDir, homeDir, env: { CODEX_HOME } };
  const claudeServer = join(homeDir, '.claude/plugins/cache/dotdotgod/dotdotgod/old/mcp/server.mjs');
  mkdirSync(dirname(claudeServer), { recursive: true });
  writeFileSync(claudeServer, 'legacy');
  const codexPlugin = join(CODEX_HOME, 'plugins/dotdotgod');
  const dangling = join(homeDir, 'dangling');
  mkdirSync(dirname(codexPlugin), { recursive: true });
  symlinkSync(dangling, codexPlugin);
  for (const host of ['claude-code', 'codex']) {
    assert.equal(getAdapterStatus(context, { host }).hosts[0].status, 'not-installed');
  }
  assert.equal(readFileSync(claudeServer, 'utf8'), 'legacy');
  assert.equal(readlinkSync(codexPlugin), dangling);
});
