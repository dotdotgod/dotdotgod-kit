#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { execSync } from 'node:child_process';
import { runSharedDocumentationMap } from '../packages/pi/extensions/load-project/map.ts';
import { buildLoadPrompt } from '../packages/pi/extensions/load-project/prompt.ts';
import { collectSnapshot } from '../packages/pi/extensions/load-project/snapshot.ts';
import { buildPlanModeContextPrompt } from '../packages/pi/extensions/plan-mode/prompts.ts';
import { readPlanRoutes } from '../packages/pi/extensions/plan-mode/runtime/paths.ts';

const root = process.cwd();
const args = process.argv.slice(2);
const asJson = args.includes('--json');
const outputIndex = args.indexOf('--output');
const outputPath = outputIndex >= 0 ? args[outputIndex + 1] : undefined;
const outputDirIndex = args.indexOf('--output-dir');
const outputDir = outputDirIndex >= 0 ? args[outputDirIndex + 1] : undefined;
const includeArchive = args.includes('--include-archive');
const impactChangedIndex = args.indexOf('--impact-changed');
const impactChangedPath = impactChangedIndex >= 0 ? args[impactChangedIndex + 1] : 'packages/cli/src/core.mjs';

const markerFiles = ['AGENTS.md','CLAUDE.md','CODEX.md','README.md','docs/README.md','docs/spec/README.md','docs/test/README.md','docs/arch/README.md','docs/plan/README.md','docs/archive/README.md'];
const memoryDirectories = ['docs/spec','docs/test','docs/arch','docs/plan'];

function walkMarkdown(dir, limit = Infinity) {
  const out = [];
  const walk = (current) => {
    if (out.length >= limit || !existsSync(current)) return;
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      if (out.length >= limit) return;
      const full = join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) out.push(relative(root, full));
    }
  };
  walk(join(root, dir));
  return out.sort();
}
function read(path) { try { return readFileSync(join(root, path), 'utf8'); } catch { return ''; } }
function measureFiles(name, files, notes) {
  const existing = [...new Set(files)].filter((f) => existsSync(join(root, f)));
  const text = existing.map(read).join('\n');
  const chars = text.length;
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  return { name, files: existing.length, characters: chars, words, approxTokens: Math.ceil(chars / 4), notes };
}
function git(cmd) { try { return execSync(`git ${cmd}`, { cwd: root, encoding: 'utf8', stdio: ['ignore','pipe','ignore'] }).trim(); } catch { return undefined; } }
function cliJson(args) {
  try { return JSON.parse(execSync(`${process.execPath} packages/cli/bin/dotdotgod.mjs ${args}`, { cwd: root, encoding: 'utf8', stdio: ['ignore','pipe','ignore'] })); }
  catch { return null; }
}
function cliText(args) {
  try { return execSync(`${process.execPath} packages/cli/bin/dotdotgod.mjs ${args}`, { cwd: root, encoding: 'utf8', stdio: ['ignore','pipe','ignore'] }).trim(); }
  catch { return ''; }
}
const docsIndexes = walkMarkdown('docs').filter((f) => f.endsWith('/README.md') || f === 'docs/README.md').filter((f) => includeArchive || !f.startsWith('docs/archive/plan/') && !f.startsWith('docs/archive/report/'));
const defaultDocs = memoryDirectories.flatMap((d) => walkMarkdown(d));
const archiveAll = walkMarkdown('docs/archive');
const archiveIndex = archiveAll.filter((f) => f === 'docs/archive/README.md');
const archiveBody = archiveAll.filter((f) => f !== 'docs/archive/README.md');
const documentationMap = runSharedDocumentationMap(root, 5);
const snapshot = collectSnapshot(root, { includeDirectories: !documentationMap.ok });
const loadPrompt = buildLoadPrompt(root, '', snapshot, undefined, { mode: 'full', documentationMap });
const { documentationRoot, planDirectory } = readPlanRoutes(root);
const planModeFullPrompt = buildPlanModeContextPrompt(false, undefined, documentationRoot, planDirectory);
const planModeCompactPrompt = buildPlanModeContextPrompt(true, undefined, documentationRoot, planDirectory);
const graphImpactSample = impactChangedPath && existsSync(join(root, impactChangedPath)) ? cliJson(`graph impact . --changed ${JSON.stringify(impactChangedPath)} --json`) : null;
const graphImpactText = graphImpactSample ? JSON.stringify(graphImpactSample) : '';
const graphImpactCompactSample = impactChangedPath && existsSync(join(root, impactChangedPath)) ? cliText(`graph impact . --changed ${JSON.stringify(impactChangedPath)} --yml`) : '';
const graphImpactCompactText = graphImpactCompactSample;
const graphImpactRanking = graphImpactSample?.impact?.ranking?.method ?? 'unknown';
const graphImpactScoredItems = graphImpactSample?.related?.filter((item) => typeof item.impactScore === 'number').length ?? 0;
const graphImpactSemanticItems = graphImpactSample?.related?.filter((item) => (item.reasons ?? []).some((reason) => reason.includes('semantic') || reason.includes('mentions_'))).length ?? 0;
const groups = [
  { name: 'Load prompt', files: 1, characters: loadPrompt.length, words: loadPrompt.trim().split(/\s+/).filter(Boolean).length, approxTokens: Math.ceil(loadPrompt.length / 4), notes: 'Generated from current /dd:load prompt shape' },
  { name: 'Graph impact sample', files: graphImpactSample?.related?.length ?? 0, characters: graphImpactText.length, words: graphImpactText.trim().split(/\s+/).filter(Boolean).length, approxTokens: Math.ceil(graphImpactText.length / 4), notes: graphImpactSample ? `dotdotgod graph impact --changed ${impactChangedPath}; ranking=${graphImpactRanking}; scored=${graphImpactScoredItems}; semantic=${graphImpactSemanticItems}; related=${graphImpactSample.related?.length ?? 0}; omitted=${graphImpactSample.impact?.omittedRelated ?? 0}; refreshed=${graphImpactSample.metadata?.cacheRefreshed ?? false}` : `Graph impact unavailable for ${impactChangedPath}` },
  { name: 'Graph impact YML sample', files: graphImpactCompactSample ? 1 : 0, characters: graphImpactCompactText.length, words: graphImpactCompactText.trim().split(/\s+/).filter(Boolean).length, approxTokens: Math.ceil(graphImpactCompactText.length / 4), notes: graphImpactCompactSample ? `dotdotgod graph impact --yml --changed ${impactChangedPath}` : `YML graph impact unavailable for ${impactChangedPath}` },
  { name: 'Plan Mode full prompt', files: 1, characters: planModeFullPrompt.length, words: planModeFullPrompt.trim().split(/\s+/).filter(Boolean).length, approxTokens: Math.ceil(planModeFullPrompt.length / 4), notes: 'First active planning turn after /plan' },
  { name: 'Plan Mode compact reminder', files: 1, characters: planModeCompactPrompt.length, words: planModeCompactPrompt.trim().split(/\s+/).filter(Boolean).length, approxTokens: Math.ceil(planModeCompactPrompt.length / 4), notes: 'Later planning turns after the full prompt was injected' },
  measureFiles('Baseline memory', markerFiles, 'AGENTS/CLAUDE/CODEX/root/docs indexes'),
  measureFiles('Docs indexes', docsIndexes, 'README indexes; archive bodies excluded by default'),
  measureFiles('Default docs surface', defaultDocs, 'spec/arch/test/plan; archive excluded from directory summary'),
  measureFiles('Archive index', archiveIndex, 'Available history map'),
  measureFiles('Full archive', archiveAll, 'Not loaded by default'),
  measureFiles('Archive body excluded', archiveBody, 'Historical memory kept out of default summary'),
];
const measuredAt = new Date().toISOString();
const result = { measuredAt, commit: git('rev-parse --short HEAD') ?? null, dirty: Boolean(git('status --short')), approximation: 'approxTokens = ceil(characters / 4)', includeArchive, impactChangedPath, runtimeGaps: ['tool-call counts', 'post-load file reads', 'archive body reads', 'agent fallback behavior'], groups };
function markdown(r) {
  const rows = r.groups.map((g) => `| ${g.name} | ${g.files} | ${g.characters} | ${g.words} | ${g.approxTokens} | ${g.notes} |`).join('\n');
  return `# Context Measurement Snapshot\n\nMeasured on: ${r.measuredAt}\nCommit: ${r.commit ?? 'unknown'}\nDirty worktree: ${r.dirty ? 'yes' : 'no'}\nApproximation: ${r.approximation}\n\n| Group | Files | Characters | Words | Approx tokens | Notes |\n| --- | ---: | ---: | ---: | ---: | --- |\n${rows}\n`;
}
function datedOutputPath() {
  const stamp = measuredAt.replace(/[-:]/g, '_').replace(/\.\d{3}Z$/, 'Z').replace('T', '_');
  const directory = outputDir ?? 'docs/archive/report/context-metrics';
  return join(directory, `MEASURE_${stamp}.${asJson ? 'json' : 'md'}`);
}

const content = asJson ? JSON.stringify(result, null, 2) + '\n' : markdown(result);
const targetPath = outputPath ?? datedOutputPath();
if (targetPath) { mkdirSync(dirname(targetPath), { recursive: true }); writeFileSync(targetPath, content); process.stdout.write(`${targetPath}\n`); }
else process.stdout.write(content);
