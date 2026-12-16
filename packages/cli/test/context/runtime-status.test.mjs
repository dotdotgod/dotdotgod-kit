import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

test('status is passive and runtime diagnostics never change index JSON', { skip: process.platform === 'win32' }, async () => {
  const home = mkdtempSync('/tmp/ddg-status-');
  const root = join(home, 'project');
  mkdirSync(root);
  const bin = fileURLToPath(new URL('../../bin/dotdotgod.mjs', import.meta.url));
  const status = (...args) => spawnSync(process.execPath, [bin, 'status', root, ...args], { encoding: 'utf8', env: { ...process.env, HOME: home } });
  const previous = process.env.HOME;
  process.env.HOME = home;
  try {
    const before = status();
    const json = status('--json');
    JSON.parse(json.stdout);
    assert.equal(existsSync(join(home, '.dotdotgod-daemon')), false);
    const { daemonConnection, daemonStatus } = await import('../../src/context/daemon-client.mjs');
    const lease = await daemonConnection(root);
    try {
      const after = status();
      assert.equal(after.status, before.status);
      assert.match(after.stdout, /Shared MCP .*1 clients, 0 projects, [0-9]+ MiB RSS/);
      assert.equal(status('--json').stdout, json.stdout);
    } finally {
      await lease.release();
      process.kill((await daemonStatus()).pid, 'SIGTERM');
    }
  } finally {
    if (previous === undefined) delete process.env.HOME;
    else process.env.HOME = previous;
    rmSync(home, { recursive: true, force: true });
  }
});
