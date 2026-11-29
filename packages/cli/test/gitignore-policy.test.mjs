import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { requiredGitignoreEntries } from '../src/config/gitignore.mjs';
import { defaultDotdotgodConfigData, readMemoryConfig } from '../src/memory/config.mjs';

const cli = fileURLToPath(new URL('../bin/dotdotgod.mjs', import.meta.url));

function config(root, ...shared) {
  const data = defaultDotdotgodConfigData({ documentationRoot: root });
  for (const area of data.memory.areas) if (shared.includes(area.id)) area.scope = 'shared';
  return data;
}

function checkEntries(data, entries) {
  assert.deepEqual(requiredGitignoreEntries(readMemoryConfig('.', { data, errors: [] })), entries);
}

test('only explicit whole-tree sharing relaxes blanket ignores', () => {
  const data = config('docs', 'active-plan', 'archive-body');
  checkEntries(data, ['docs/archive', '.dotdotgod']); // Archive map is still local.
  data.memory.areas.find(({ id }) => id === 'archive-map').scope = 'shared';
  checkEntries(data, ['.dotdotgod']); // The body excludes README, covered by the earlier map.
  data.memory.areas.unshift({ ...data.memory.areas[0], id: 'private-plan', paths: ['docs/plan/private/**'], scope: 'local' });
  checkEntries(data, ['docs/plan', '.dotdotgod']);
  data.memory.areas = data.memory.areas.filter(({ id }) => id === 'docs');
  checkEntries(data, ['docs/plan', 'docs/archive', '.dotdotgod']); // A shared docs catch-all is not an opt-in.
});

for (const [name, data, local] of [
  ['zero-config defaults', undefined, ['docs/plan', 'docs/archive']],
  ['existing mixed policy with custom docs root', config('handbook', 'active-plan'), ['handbook/archive']],
  ['custom template sharing both areas', config('docs', 'active-plan', 'archive-map', 'archive-body'), []],
]) {
  test(`init and validate agree: ${name}`, (t) => {
    const workspace = mkdtempSync(join(tmpdir(), 'ddg-gitignore-'));
    t.after(() => rmSync(workspace, { recursive: true, force: true }));
    const project = join(workspace, 'project');
    mkdirSync(project);
    const options = { encoding: 'utf8', env: { ...process.env, HOME: workspace } };
    const run = (command, ...args) => {
      const result = spawnSync(process.execPath, [cli, command, project, '--json', ...args], options);
      assert.ok(result.stdout, result.error?.message ?? result.stderr);
      return { status: result.status, report: JSON.parse(result.stdout) };
    };
    const docRoot = data?.documentation.root ?? 'docs';
    const configText = JSON.stringify(data);
    const template = data && local.length === 0;
    const flags = ['--template', template ? 'shared' : 'software'];
    if (template) {
      mkdirSync(join(workspace, '.dotdotgod/templates'), { recursive: true });
      writeFileSync(join(workspace, '.dotdotgod/templates/shared.json'), configText);
    } else if (data) {
      writeFileSync(join(project, 'dotdotgod.config.json'), configText);
    }
    const ignore = join(project, '.gitignore');
    writeFileSync(ignore, '# preserve me\n');
    const entries = [...local, '.dotdotgod'];
    const preview = run('init', '--dry-run', ...flags);
    assert.equal(preview.status, 0, JSON.stringify(preview.report));
    assert.deepEqual(preview.report.actions.filter(({ add }) => add).map(({ add }) => add), entries);
    assert.equal(readFileSync(ignore, 'utf8'), '# preserve me\n');
    assert.equal(run('init', ...flags).status, 0);
    assert.equal(run('init').report.documentationRoot, docRoot);
    assert.equal(readFileSync(ignore, 'utf8'), `# preserve me\n${entries.join('\n')}\n`);
    const validated = run('validate', '--include-local-memory');
    assert.equal(validated.status, 0, JSON.stringify(validated.report));

    const git = (...args) => spawnSync('git', ['-C', project, ...args], options);
    assert.equal(git('init', '-q').status, 0);
    for (const area of ['plan', 'archive']) {
      const dir = `${docRoot}/${area}`;
      assert.equal(git('check-ignore', '--no-index', `${dir}/scratch/README.md`).status, local.includes(dir) ? 0 : 1);
    }
    assert.equal(git('check-ignore', '--no-index', '.dotdotgod/index.sqlite').status, 0);

    writeFileSync(ignore, '# no required entries\n');
    const { status, report } = run('validate');
    assert.equal(status, 1);
    assert.deepEqual(report.errors.map(({ code, message }) => [code, message.split('\n')[0]]), entries.map((entry) => ['MISSING_GITIGNORE_ENTRY', `Expected .gitignore entry: ${entry}`]));
  });
}
