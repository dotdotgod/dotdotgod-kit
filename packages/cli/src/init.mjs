import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { requiredGitignoreEntries } from './config/gitignore.mjs';
import { builtInTemplateData, builtInTemplateScaffold, resolveInitializationTemplate } from './config/templates.mjs';
import { readMemoryConfig, resolveArchiveDirectory, resolvePlanDirectory } from './memory/config.mjs';
import { isValidDocumentationRoot, joinDocRoot, normalizeDocumentationRoot, prepareContainedWrite, recheckContainedWrite, resolveContainedPath } from './memory/paths.mjs';
import { prepareClaudePlans, applyClaudePlans } from './claude-plans.mjs';
import { DotdotgodServiceError } from './memory/service-error.mjs';

function action(status, path, extra = {}) {
  return { status, path, ...extra };
}

function formatAction(item) {
  const extra = item.add ? ` add=${item.add}` : '';
  return `${item.status.padEnd(13)} ${item.path}${extra}`;
}

function parseInitOptions(argv) {
  const options = { root: null, projectName: '', dryRun: false, json: false, template: null, documentationRoot: 'docs', documentationRootExplicit: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--json') options.json = true;
    else if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--claude-plans') options.claudePlans = true;
    else if (arg === '--project-name' || arg === '--template' || arg === '--documentation-root') {
      const value = argv[i + 1];
      if (!value || value.startsWith('-')) throw new Error(`${arg} requires a value`);
      if (arg === '--project-name') options.projectName = value;
      else if (arg === '--template') options.template = value;
      else { options.documentationRoot = value; options.documentationRootExplicit = true; }
      i += 1;
    } else if (!arg.startsWith('-') && !options.root) {
      options.root = arg;
    } else if (!arg.startsWith('-')) {
      throw new Error(`Unexpected argument: ${arg}`);
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  if (!options.root) throw new Error('Missing required argument: <root>');
  if (!isValidDocumentationRoot(options.documentationRoot)) throw new Error('Invalid --documentation-root: expected a safe repository-relative directory');
  options.root = resolve(options.root);
  if (!options.projectName) options.projectName = basename(options.root);
  return options;
}

function initError(options, code, message) {
  if (options?.json) {
    console.log(JSON.stringify({ ok: false, command: 'init', root: options.root, error: { code, message } }, null, 2));
  } else {
    console.error(message);
  }
  process.exit(2);
}

function checkedDirectory(root, path) {
  const target = resolveContainedPath(root, path, { allowRoot: true, mustExist: false, noSymlinks: true });
  if (target.stat && !target.stat.isDirectory()) throw new DotdotgodServiceError('ROOT_NOT_DIRECTORY', `Expected a directory: ${path}`);
  return target;
}

function createInitTarget(root, item, prepared) {
  const { path, type, content } = item;
  const directory = type === 'directory';
  const checked = directory ? checkedDirectory(root, path) : prepareContainedWrite(root, path);
  if (prepared) {
    // Earlier scaffold items may have created closer ancestors, but cannot replace the original ancestor.
    const { stat } = checkedDirectory(root, relative(prepared.realRoot, prepared.ancestor) || '.');
    if (checked.realTarget !== prepared.realTarget || stat?.dev !== prepared.ancestorStat.dev || stat?.ino !== prepared.ancestorStat.ino) throw new Error(`Ancestor changed during initialization: ${path}`);
  }
  if (checked.stat) throw new Error(`Target appeared during initialization: ${path}`);
  if (directory) {
    mkdirSync(checked.realTarget, { recursive: true });
    return;
  }
  mkdirSync(dirname(checked.realTarget), { recursive: true });
  const current = prepareContainedWrite(root, path);
  if (current.realTarget !== checked.realTarget || current.stat) throw new Error(`File changed during initialization: ${path}`);
  writeFileSync(current.realTarget, content.endsWith('\n') ? content : `${content}\n`, { flag: 'wx' });
}

function updateGitignore(root, required, planned, dryRun, actions) {
  const path = '.gitignore';
  const target = join(root, path);
  let current = Buffer.alloc(0);
  if (planned?.stat) {
    const handle = openSync(planned.realTarget, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const opened = fstatSync(handle, { bigint: true });
      recheckContainedWrite(root, path, planned);
      if (opened.dev !== planned.stat.dev || opened.ino !== planned.stat.ino) throw new Error('.gitignore changed during initialization.');
      current = readFileSync(handle);
    } finally { closeSync(handle); }
  }
  const lines = current.toString().split(/\r?\n/);
  const entries = required.filter(entry => !lines.includes(entry));
  for (const [i, entry] of entries.entries()) {
    const existed = !!planned?.stat || (!dryRun && i > 0);
    actions.push(action(dryRun ? (existed ? 'would_update' : 'would_create') : (existed ? 'updated' : 'created'), target, { add: entry }));
  }
  if (dryRun || !entries.length) return;
  const suffix = `${current.length && current.at(-1) !== 10 ? '\n' : ''}${entries.join('\n')}\n`;
  const verified = planned ? recheckContainedWrite(root, path, planned) : prepareContainedWrite(root, path);
  if (!verified.stat) {
    writeFileSync(verified.realTarget, suffix, { flag: 'wx' });
    return;
  }
  if (!planned?.stat) throw new Error('.gitignore appeared during initialization.');
  const fd = openSync(verified.realTarget, constants.O_WRONLY | constants.O_APPEND | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const opened = fstatSync(fd, { bigint: true });
    recheckContainedWrite(root, path, verified);
    if (opened.dev !== verified.stat.dev || opened.ino !== verified.stat.ino || opened.size !== BigInt(current.length)) throw new Error('.gitignore changed during initialization.');
    writeFileSync(fd, suffix);
  } finally { closeSync(fd); }
}

function agentContent(projectName, domainMap, docRoot, plan, archive) {
  const docs = docRoot === '.' ? './' : `${docRoot}/`;
  const example = joinDocRoot(docRoot, '<area>/<domain>/README.md');
  return `# AGENTS.md

Canonical instructions for AI coding agents working in this repository.

## Project

- Name: ${projectName}
- Purpose: TODO: describe the product, service, or library.
- Primary stack: TODO: list runtime, framework, database, and package manager.

## Working Rules

- Read existing code and docs before changing behavior.
- Keep changes scoped to the user's request.
- Preserve user edits and unrelated dirty worktree changes.
- Prefer existing local patterns over introducing new abstractions.
- Update docs when behavior, architecture, or test strategy changes.
- When using the dotdotgod CLI, run \`dotdotgod validate\` after docs changes and follow its traceability guidance.

## dotdotgod

dotdotgod is a project memory CLI for AI agents.

Use \`dotdotgod --help\` to discover available project-memory commands and their usage.

## Commands

Document the project-specific commands here:

\`\`\`bash
# Install dependencies
TODO

# Run tests
TODO

# Run the app
TODO
\`\`\`

## Documentation Map

${domainMap}
- \`${docs}\`: all directories use kebab-case; all markdown file names use UPPER_SNAKE_CASE, including \`README.md\`.
- \`${docs}\`: prefer keeping individual markdown files under the configured markdown validation budgets (default 200 lines and 10,000 characters); split larger docs into focused UPPER_SNAKE_CASE files and keep \`README.md\` as the index/overview unless a narrow size-check exception is configured.
- \`${docs}\`: when adding, renaming, splitting, moving, or archiving docs, update the nearest relevant \`README.md\` index/table of contents in the same change.
- \`${docs}\`: each docs subdirectory \`README.md\` acts as the local table of contents; list important files, task directories, status, and a one-line purpose for each entry.
- \`${docs}\`: start small with a single focused markdown file; when one domain grows into multiple docs, promote it to \`${example}\` plus related UPPER_SNAKE_CASE files in that directory.
- \`${plan}/\`: local active implementation plans. Create one kebab-case directory per task (\`${plan}/<task-slug>/\`), keep the task overview/index in that directory's \`README.md\`, and add supporting UPPER_SNAKE_CASE plan files alongside it. Ignored by git by default.
- \`${archive}/\`: local completed plans, temporary reports, historical notes, payload captures. Move completed plan task directories to \`${archive}/plan/<task-slug>/\`; put temporary reports and investigations under \`${archive}/report/<report-slug>/\`. Ignored by git by default.

## Agent-Specific Entrypoints

- \`CLAUDE.md\` imports this file with \`@AGENTS.md\`.
- \`CODEX.md\` points users to this file.

Keep long-lived instructions here so agent-specific files do not drift.`;
}

function docsReadmeContent(domainMap, docRoot, plan, archive) {
  const docs = docRoot === '.' ? './' : `${docRoot}/`;
  const example = joinDocRoot(docRoot, '<area>/<domain>/README.md');
  const localPath = dir => docRoot !== '.' && dir.startsWith(docs) ? dir.slice(docs.length) : dir;
  const localPlan = localPath(plan);
  const localArchive = localPath(archive);
  return `# Docs

This directory keeps project knowledge close to the code.

## Naming

- All directories under \`${docs}\` use kebab-case.
- All markdown file names under \`${docs}\` use UPPER_SNAKE_CASE, including \`README.md\`.
- Prefer keeping individual markdown files under the configured markdown validation budgets (default 200 lines and 10,000 characters); split larger docs into focused UPPER_SNAKE_CASE files and keep \`README.md\` as the index/overview unless a narrow size-check exception is configured.

## Indexing

- When adding, renaming, splitting, moving, or archiving docs, update the nearest relevant \`README.md\` index/table of contents in the same change.
- Each docs subdirectory \`README.md\` acts as the local table of contents; list important files, task directories, status, and a one-line purpose for each entry.
- Start small with a single focused markdown file; when one domain grows into multiple docs, promote it to \`${example}\` plus related UPPER_SNAKE_CASE files in that directory.

## Map

${docRoot === '.' ? domainMap : domainMap.replaceAll('`' + docs, '`')}
- \`${localPlan}/\`: local active implementation plans. Create one kebab-case directory per task (\`${localPlan}/<task-slug>/\`), keep the task overview/index in that directory's \`README.md\`, and add supporting UPPER_SNAKE_CASE plan files alongside it. Ignored by git by default.
- \`${localArchive}/\`: local completed plans, temporary reports, historical notes, payload captures. Move completed plan task directories to \`${localArchive}/plan/<task-slug>/\`; put temporary reports and investigations under \`${localArchive}/report/<report-slug>/\`. Ignored by git by default.`;
}

function initFiles(options, scaffold, plan, archive) {
  const docRoot = options.documentationRoot;
  const domainMap = scaffold.filter(item => item.type === 'file').map(item => `- \`${item.path.replace(/README\.md$/, '')}\`: ${item.content.split('\n\n')[1]}`).join('\n');
  const files = [
    ['AGENTS.md', agentContent(options.projectName, domainMap, docRoot, plan, archive)],
    ['CLAUDE.md', '# CLAUDE.md\n\n@AGENTS.md'],
    ['CODEX.md', '# CODEX.md\n\nSee [AGENTS.md](./AGENTS.md).'],
    [joinDocRoot(docRoot, 'README.md'), docsReadmeContent(domainMap, docRoot, plan, archive)],
    [joinDocRoot(plan, 'README.md'), `# Plans\n\nUse this area for active implementation plans.\n\n## Naming\n\n- Task directories use kebab-case: \`${plan}/<task-slug>/\`.\n- Markdown file names use UPPER_SNAKE_CASE: \`README.md\`, \`RESEARCH_NOTES.md\`, \`VERIFICATION.md\`.\n\n## Structure\n\n- Create one directory per task: \`${plan}/<task-slug>/\`.\n- Put the task overview, index, scope, status, and main plan in \`${plan}/<task-slug>/README.md\`.\n- Add supporting research, checklists, payload captures, or verification notes as additional UPPER_SNAKE_CASE markdown files in the same task directory.\n- Move completed or superseded task directories to \`${archive}/plan/<task-slug>/\`.\n\nThis directory is local-only and ignored by git by default.`],
    [joinDocRoot(archive, 'README.md'), `# Archive\n\nUse this area for local completed plans, temporary reports, historical notes, payload captures, and investigation notes.\n\n## Naming\n\n- Archived plan task directories preserve their kebab-case task slug.\n- Archived report directories use a focused kebab-case report slug.\n- Markdown file names use UPPER_SNAKE_CASE, including \`README.md\`.\n\n## Structure\n\n- Move completed plan task directories from \`${plan}/<task-slug>/\` to \`${archive}/plan/<task-slug>/\`.\n- Put temporary investigations, reports, payload captures, and historical notes under \`${archive}/report/<report-slug>/\`.\n- Preserve each archive directory\'s \`README.md\` overview/index and supporting UPPER_SNAKE_CASE markdown files.\n- Additional archive categories can be added later as focused kebab-case subdirectories when needed.\n\nThis directory is local-only and ignored by git by default.`],
  ];
  return files.map(([path, content]) => ({ path, content, type: 'file' }));
}

export function initializeProject(root, { projectName = basename(root), documentationRoot, documentationRootExplicit = documentationRoot !== undefined, dryRun = true, ...input } = {}) {
  const options = { ...input, root: resolve(root), projectName, documentationRoot: documentationRoot === undefined ? 'docs' : documentationRoot, documentationRootExplicit, dryRun };
  options.signal?.throwIfAborted();
  try { return populateProject(options); }
  catch (error) { throw DotdotgodServiceError.from(error, 'INITIALIZATION_FAILED'); }
}

function populateProject(options) {
  const { root } = options;
  const rawRequested = options.documentationRoot;
  if (!isValidDocumentationRoot(rawRequested)) throw new DotdotgodServiceError('INVALID_DOCUMENTATION_ROOT', 'Expected a safe repository-relative documentation directory.');
  options.documentationRoot = normalizeDocumentationRoot(rawRequested);

  // A missing project is supported, but no directory is created until preflight succeeds.
  const stat = lstatSync(root, { throwIfNoEntry: false });
  if (stat && !stat.isDirectory()) throw new DotdotgodServiceError('ROOT_NOT_DIRECTORY', `Expected a project directory, not a file or symlink: ${root}`);
  const configPath = 'dotdotgod.config.json';
  const existingConfig = stat && prepareContainedWrite(root, configPath).stat ? readMemoryConfig(root) : null;
  if (existingConfig?.errors.length) throw new DotdotgodServiceError(existingConfig.errors[0].code, existingConfig.errors[0].message);
  if (stat && options.documentationRootExplicit) checkedDirectory(root, rawRequested.trim());
  if (existingConfig) {
    const existingRoot = existingConfig.documentation.root;
    if (options.documentationRootExplicit && existingRoot !== options.documentationRoot) throw new DotdotgodServiceError('DOCUMENTATION_ROOT_CONFLICT', `Existing config uses documentation root ${existingRoot}; initialization does not migrate documentation.`);
    options.documentationRoot = existingRoot;
  }

  let template = existingConfig ? null : resolveInitializationTemplate(options.template);
  if (template && !template.ok) throw new DotdotgodServiceError(template.error.code, template.error.message);
  if (template?.source === 'custom' && normalizeDocumentationRoot(template.data.documentation?.root ?? 'docs') !== options.documentationRoot) throw new DotdotgodServiceError('DOCUMENTATION_ROOT_CONFLICT', 'Custom template documentation.root conflicts with --documentation-root; custom policy paths are never rewritten.');
  if (template?.source === 'bundled') { const data = builtInTemplateData(template.name, { documentationRoot: options.documentationRoot }); template = { ...template, data, text: `${JSON.stringify(data, null, 2)}\n` }; }

  const memoryConfig = existingConfig ?? readMemoryConfig(root, { data: template.data, errors: [] });
  const plan = resolvePlanDirectory(memoryConfig);
  const archive = resolveArchiveDirectory(memoryConfig);
  const required = requiredGitignoreEntries(memoryConfig);
  if (stat) {
    checkedDirectory(root, memoryConfig.documentation.rawRoot ?? memoryConfig.documentation.root);
    checkedDirectory(root, resolvePlanDirectory(memoryConfig, { raw: true }));
    checkedDirectory(root, resolveArchiveDirectory(memoryConfig, { raw: true }));
  }
  let claudePlans;
  if (options.claudePlans) {
    try { claudePlans = prepareClaudePlans(root, memoryConfig); }
    catch (error) { throw new DotdotgodServiceError('CLAUDE_SETTINGS_INVALID', error.message); }
  }

  const scaffold = template?.source === 'bundled' ? builtInTemplateScaffold(template.name, { documentationRoot: options.documentationRoot }) : [];
  const files = [...initFiles(options, scaffold, plan, archive), ...scaffold, { path: configPath, type: 'file', content: template?.text }];
  const targets = [...new Map(files.map(item => [item.path, item])).values()].map(item => ({
    item,
    checked: !stat ? null : item.type === 'directory' ? checkedDirectory(root, item.path) : prepareContainedWrite(root, item.path),
  }));
  const gitignore = stat ? prepareContainedWrite(root, '.gitignore') : null;

  if (!options.dryRun && !stat) mkdirSync(root, { recursive: true });
  const actions = [];
  for (const { item, checked } of targets) {
    const status = checked?.stat ? 'skipped' : options.dryRun ? 'would_create' : 'created';
    if (status === 'created') createInitTarget(root, item, checked);
    actions.push(action(status, join(root, item.path)));
  }
  updateGitignore(root, required, gitignore, options.dryRun, actions);

  if (claudePlans) {
    try { actions.push(applyClaudePlans(claudePlans, options.dryRun)); }
    catch (error) { throw new DotdotgodServiceError('CLAUDE_SETTINGS_CHANGED', error.message); }
  }

  return { ok: true, command: 'init', root: options.root, projectName: options.projectName, documentationRoot: options.documentationRoot, dryRun: options.dryRun, template: template ? { name: template.name, source: template.source, selectedBy: template.selectedBy } : null, actions };
}

export function runInit(argv, usage) {
  let options;
  try { options = parseInitOptions(argv); }
  catch (error) { return usage(error instanceof Error ? error.message : String(error), 'init'); }
  let payload;
  try { payload = initializeProject(options.root, options); }
  catch (error) {
    return initError(options, error.code, error.message);
  }
  const { template, actions } = payload;
  if (options.json) console.log(JSON.stringify(payload, null, 2));
  else {
    if (template) console.log(`template      ${template.source}:${template.name} (${template.selectedBy})`);
    for (const item of actions) console.log(formatAction(item));
  }
}
