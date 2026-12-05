import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { usage } from '../cli/usage.mjs';
import { CACHE_DIR, CACHE_VERSION, rel } from '../primitives.mjs';
import { requiredGitignoreEntries } from '../config/gitignore.mjs';
import { extractAnchors, extractFirstHeading, extractLinks, isKebabCase, isNumberedSeriesFilename, isUpperSnakeMarkdown, suggestFilenameFromHeading } from '../docs/markdown.mjs';
import { extractDotdotgodTraceabilityBlocks, stripTraceabilityLinksRegion, syncTraceabilityLinksInContent, traceabilityExample, validateTraceabilityBlock, validateTraceabilityLinksRegion, validateTraceabilityPlacement } from '../docs/traceability.mjs';
import { DEFAULT_VALIDATION_POLICY, cloneValidationPolicy, isMarkdownSizeExcluded, matchPathPattern, readMemoryConfig, requiresTraceability, resolveMemoryArea } from '../memory/config.mjs';
import { cacheFile } from '../index/files.mjs';
import { verifyIndex } from '../index/cache.mjs';
import { sharedLocalReferences } from './references.mjs';
import { outlineStatus, outlinePath } from '../symbols/store.mjs';
import { indexPath } from '../storage/index-store.mjs';

export function runValidate(argv) {
  const options = { root: '.', includeLocalMemory: false, checkIndex: false, maxLines: null, maxChars: null, linkCheck: true, json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--include-local-memory') options.includeLocalMemory = true;
    else if (arg === '--check-index') options.checkIndex = true;
    else if (arg === '--max-lines') options.maxLines = Number(argv[++i]);
    else if (arg === '--max-chars') options.maxChars = Number(argv[++i]);
    else if (arg === '--no-link-check') options.linkCheck = false;
    else if (arg === '--json') options.json = true;
    else if (!arg.startsWith('-')) options.root = arg;
    else usage(`Unknown option: ${arg}`, 'validate');
  }

  const root = resolve(options.root);
  const memoryConfig = readMemoryConfig(root);
  const documentationRoot = memoryConfig.documentation?.root ?? 'docs';
  const docs = join(root, documentationRoot);
  const errors = [];
  const warnings = [];
  const markdownFiles = [];
  const fileCache = new Map();
  const addError = (file, code, message, line = null, fix = null, prompt = null) => errors.push({ file: rel(root, file), line, code, message: fix ? `${message}\nFix: ${fix}` : message, ...(prompt ? { prompt } : {}) });
  const addWarning = (file, code, message, metadata = {}) => warnings.push({ file: rel(root, file), code, message, ...metadata });
  const shouldSkipDir = (dir) => {
    const path = rel(root, dir);
    if (!path || path === '.') return false;
    if (path.includes('/node_modules') || path === 'node_modules') return true;
    if (path.includes('/.git') || path === '.git') return true;
    if (path === CACHE_DIR || path.startsWith(`${CACHE_DIR}/`)) return true;
    if (!options.includeLocalMemory && (resolveMemoryArea(path, memoryConfig)?.scope === 'local')) return true;
    return false;
  };
  const walk = (dir) => {
    if (!existsSync(dir) || shouldSkipDir(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        const docsRel = rel(docs, path);
        if (docsRel && !docsRel.startsWith('..')) {
          for (const part of docsRel.split('/')) if (part && !isKebabCase(part)) addError(path, 'DIR_NAMING', `Directory must be kebab-case: ${part}`, null, 'rename this docs directory to kebab-case and update any links that reference it.');
        }
        walk(path);
      } else if (entry.isFile() && entry.name.endsWith('.md')) markdownFiles.push(path);
    }
  };

  if (!existsSync(docs)) usage(`docs directory not found: ${docs}`);
  const validationPolicy = cloneValidationPolicy(memoryConfig.validation ?? DEFAULT_VALIDATION_POLICY);
  const maxLines = options.maxLines ?? validationPolicy.markdown.maxLines;
  const maxChars = options.maxChars ?? validationPolicy.markdown.maxChars;
  const markdownSizePrompt = (path) => {
    const area = resolveMemoryArea(path, memoryConfig);
    const clarify = area?.clarify;
    const guidance = [
      clarify?.documentType ? `document type: ${clarify.documentType}` : null,
      clarify?.audience?.length ? `audience: ${clarify.audience.join(', ')}` : null,
      clarify?.clarityGoal ? `clarity goal: ${clarify.clarityGoal}` : null,
      clarify?.editRules?.length ? `edit rules: ${clarify.editRules.join('; ')}` : null,
    ].filter(Boolean);
    const evidence = guidance.length > 0
      ? ` Follow this resolved clarification guidance: ${guidance.join('; ')}.`
      : ' Preserve the document\'s current purpose and established meaning, using its content, links, and nearest README.md as evidence.';
    return `Split ${path} into focused UPPER_SNAKE_CASE markdown files.${evidence} Keep each file focused and update the nearest README.md index with every new file's purpose.`;
  };
  for (const error of memoryConfig.errors ?? []) errors.push(error);
  const FILENAME_QUALITY_AREAS = new Set(
    (memoryConfig.areas ?? [])
      .filter(area => area.scope === 'shared')
      .flatMap(area => area.paths ?? [])
      .map(p => { const prefix = `${documentationRoot}/`; return p.startsWith(prefix) && p.endsWith('/**') ? p.slice(prefix.length, -3) : null; })
      .filter(Boolean)
  );
  const filenameQualityScope = [...FILENAME_QUALITY_AREAS].sort().map(area => `${documentationRoot}/${area}`).join(', ') || 'configured shared documentation areas';
  const FILENAME_QUALITY_PROMPT =
    'Filenames and paths are LLM/agent context signals used for impact ranking, search, and retrieval.\n' +
    `Use meaning-based filenames in ${filenameQualityScope}. A filename should identify its primary endpoint, screen, policy, state, response type, or domain subject. ` +
    'Derive split-document names from headings, API paths, and established domain terms.\n' +
    'Rename numbered or abstract series such as API_1.md, PART_1.md, COMMON.md, or DETAILS.md to subject-specific names. ' +
    'Examples: API_1.md → BIZ_RESERVATIONS_SCHEDULE.md; COMMON.md → BIZ_AUTH_ERROR_CONVENTIONS.md.\n' +
    'README.md directory indexes, clear HTTP-status filenames such as RESPONSE_200_OK.md, and configured filename allowlist entries remain valid.';
  walk(docs);
  const dirSiblingMap = new Map();
  for (const f of markdownFiles) {
    const dir = dirname(f);
    if (!dirSiblingMap.has(dir)) dirSiblingMap.set(dir, []);
    dirSiblingMap.get(dir).push(basename(f));
  }
  for (const file of markdownFiles) {
    const name = basename(file);
    const docsRel = rel(docs, file);
    const rootRel = rel(root, file);
    if (docsRel && !docsRel.startsWith('..') && !isUpperSnakeMarkdown(name)) addError(file, 'FILE_NAMING', `Markdown file must be UPPER_SNAKE_CASE.md or README.md: ${name}`, null, 'rename the markdown file to UPPER_SNAKE_CASE.md or README.md and update any links that reference it.');
    const content = readFileSync(file, 'utf8');
    fileCache.set(file, content);
    const docArea = docsRel?.split('/')[0];
    if (name !== 'README.md' && isUpperSnakeMarkdown(name) && FILENAME_QUALITY_AREAS.has(docArea)) {
      const fp = validationPolicy.markdown?.filename ?? {};
      const allow = fp.allow ?? [];
      if (!allow.some((p) => matchPathPattern(rootRel, p)) && (fp.warnNumberedSeries ?? true)) {
        const siblings = dirSiblingMap.get(dirname(file)) ?? [];
        if (isNumberedSeriesFilename(name, siblings)) {
          const heading = extractFirstHeading(content);
          const suggestion = suggestFilenameFromHeading(heading);
          addWarning(file, 'FILE_NAMING_NUMBERED',
            `Numbered series filename: ${name}. Filenames are LLM context signals; use API path, domain, or subject instead of sequence numbers.`,
            { pattern: 'numbered-series', ...(heading ? { heading } : {}), ...(suggestion ? { suggestion } : {}), prompt: FILENAME_QUALITY_PROMPT }
          );
        }
      }
    }
    const budgetContent = stripTraceabilityLinksRegion(content);
    const lines = budgetContent.split('\n').length;
    const chars = budgetContent.length;
    const path = rootRel;
    const skipSizeChecks = isMarkdownSizeExcluded(path, memoryConfig);
    if (!skipSizeChecks && lines > maxLines) addError(file, 'FILE_TOO_LONG', `Markdown file has ${lines} lines excluding generated traceability links and traceability JSON blocks; max is ${maxLines}`, null, 'split the document into focused markdown files and update the nearest README.md index, or add a narrow validation.markdown.exclude entry if this file is intentionally oversized.', markdownSizePrompt(path));
    if (!skipSizeChecks && chars > maxChars) addError(file, 'FILE_TOO_LARGE', `Markdown file has ${chars} characters excluding generated traceability links and traceability JSON blocks; max is ${maxChars}`, null, 'split the document into focused markdown files and update the nearest README.md index, or add a narrow validation.markdown.exclude entry if this file is intentionally oversized.', markdownSizePrompt(path));
    if (requiresTraceability(rel(root, file), memoryConfig)) {
      const blocks = extractDotdotgodTraceabilityBlocks(content);
      if (blocks.length === 0) addError(file, 'TRACEABILITY_MISSING', `Behavior specs must include a fenced \`json dotdotgod\` traceability block as the final section.\nFix: add a final \`## Traceability\` section with the expected \`json dotdotgod\` block and point it at the relevant source, tests, related docs, and verification commands.\n\n${traceabilityExample()}`);
      else for (const error of validateTraceabilityPlacement(content, root, file)) errors.push(error);
      for (const error of validateTraceabilityLinksRegion(content, root, file)) errors.push(error);
      for (const block of blocks) {
        if (block.error) addError(file, 'TRACEABILITY_INVALID_JSON', `Invalid \`json dotdotgod\` block: ${block.error}\nFix: repair the fenced \`json dotdotgod\` block so it is valid JSON and still matches the expected schema.\n\n${traceabilityExample()}`, block.line);
        else {
          for (const error of validateTraceabilityBlock(block.data, root, file, block.line, memoryConfig)) errors.push(error);
          const synced = syncTraceabilityLinksInContent(content, block.data, root, file, memoryConfig);
          if (synced.ok && synced.changed) addError(file, 'TRACEABILITY_LINKS_STALE', 'Generated traceability links or compact traceability JSON are missing or stale.', block.line, 'run `dotdotgod traceability links <root> --write` to synchronize the generated Markdown links and compact JSON block.');
        }
      }
    }
  }
  const byDir = new Map();
  for (const file of markdownFiles) byDir.set(dirname(file), [...(byDir.get(dirname(file)) ?? []), file]);
  for (const [dir, files] of byDir) {
    if (files.length > 1 && !files.some((file) => basename(file) === 'README.md')) addError(dir, 'MISSING_README', 'Directory with multiple markdown files must include README.md', null, 'add a README.md in this directory that indexes the important markdown files and their purpose.');
  }
  for (const [file, content] of fileCache) {
    for (const item of sharedLocalReferences(content, root, file, memoryConfig)) {
      addError(file, 'SHARED_LOCAL_MEMORY_REFERENCE', `${item.kind} from shared area "${item.sourceArea}" targets local area "${item.targetArea}": ${item.target}`, item.line, 'replace the local reference with shared durable documentation, or remove the dependency. Inline-code directory, glob, and placeholder usage examples are allowed.');
    }
  }
  if (options.linkCheck) {
    for (const [file, content] of fileCache) {
      const fileDir = dirname(file);
      for (const { href, line } of extractLinks(content)) {
        const hashIndex = href.indexOf('#');
        const pathPart = hashIndex === -1 ? href : href.slice(0, hashIndex);
        const anchor = hashIndex === -1 ? '' : href.slice(hashIndex + 1);
        const target = pathPart ? resolve(fileDir, pathPart) : file;
        if (pathPart && !existsSync(target)) {
          addError(file, 'BROKEN_LINK', `Local link target does not exist: ${pathPart}`, line, 'update the link target to an existing local file, create the intended file, or remove the stale link.');
          continue;
        }
        if (anchor && extname(target) === '.md') {
          const targetContent = fileCache.get(target) ?? (existsSync(target) ? readFileSync(target, 'utf8') : '');
          if (targetContent && !extractAnchors(targetContent).has(decodeURIComponent(anchor))) addError(file, 'BROKEN_ANCHOR', `Local anchor target does not exist: ${href}`, line, 'update the fragment to a heading that exists in the target markdown file, or add the missing heading.');
        }
      }
    }
  }
  let indexStatus;
  if (options.checkIndex) {
    let outlines;
    try { outlines = outlineStatus(root); }
    catch (error) { outlines = { ok: false, reason: `inspection-unavailable: ${error instanceof Error ? error.message : String(error)}`, paths: [] }; }
    if (!outlines.ok) addError(existsSync(indexPath(root)) ? indexPath(root) : outlinePath(root), 'OUTLINE_INDEX_STALE', `Outline index: ${outlines.reason}${outlines.paths.length ? ` (${outlines.paths.join(', ')})` : ''}`, null, 'run `dotdotgod index <root>` to refresh outlines and graph metadata; validation does not parse, embed or repair.');
    for (const path of outlines.unsupported ?? []) addWarning(join(root, path), 'OUTLINE_LANGUAGE_UNSUPPORTED', 'Source language is not supported by the current outline extraction matrix.');
    try {
      const { status, changed, removed, indexedPaths, error } = verifyIndex(root, memoryConfig);
      indexStatus = status;
      if (error) throw error;
      const structuralPath = join(root, status.cachePath);
      const fix = 'run `dotdotgod index <root>` to refresh the graph index.';
      if (status.status === 'missing') addError(structuralPath, 'INDEX_MISSING', 'Expected .dotdotgod index cache.', null, 'run `dotdotgod index <root>` to build the graph index.');
      else {
        if (!status.schemaOk) addError(structuralPath, 'INDEX_SCHEMA_MISMATCH', `Index schema is ${String(status.schemaVersion)}; expected ${CACHE_VERSION}.`, null, 'run `dotdotgod index <root>` to rebuild the cache with the current schema.');
        if (['config-changed', 'outline-changed', 'targets-changed'].includes(status.reason)) addError(structuralPath, 'INDEX_STALE', `Graph index: ${status.reason}.`, null, fix);
        for (const path of changed) {
          if (!indexedPaths.has(path)) addError(join(root, path), 'INDEX_MISSING_FILE', 'File is not present in the current graph index.', null, fix);
          else addError(join(root, path), 'INDEX_STALE', 'File fingerprint differs from the current graph index.', null, fix);
        }
        for (const path of removed) addError(join(root, path), 'INDEX_STALE', 'File is no longer eligible for the graph index.', null, fix);
      }
    } catch (error) {
      addError(cacheFile(root), 'INDEX_UNAVAILABLE', `Cannot verify the graph index: ${error.message}`);
    }
  }
  if (options.includeLocalMemory) {
    for (const area of ['plan', 'archive/plan', 'archive/report']) {
      const areaRoot = join(docs, area);
      if (!existsSync(areaRoot)) continue;
      for (const entry of readdirSync(areaRoot, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        if (!isKebabCase(entry.name)) addError(join(areaRoot, entry.name), 'SLUG_NAMING', `Archive/plan/report slug must be kebab-case: ${entry.name}`, null, 'rename the task/report directory to kebab-case and update any README index links that reference it.');
        const readme = join(areaRoot, entry.name, 'README.md');
        if (!existsSync(readme)) addError(readme, 'MISSING_README', `Expected README.md in ${documentationRoot}/${area}/${entry.name}/`, null, 'add a README.md that summarizes the task/report and links any supporting files.');
      }
    }
  }
  const gitignore = join(root, '.gitignore');
  const requiredIgnores = requiredGitignoreEntries(memoryConfig);
  if (!existsSync(gitignore)) addError(gitignore, 'MISSING_GITIGNORE', 'Expected .gitignore', null, `create .gitignore with these entries: ${requiredIgnores.join(', ')}.`);
  else {
    const content = readFileSync(gitignore, 'utf8').split('\n').map((line) => line.trim());
    for (const required of requiredIgnores) if (!content.includes(required)) addError(gitignore, 'MISSING_GITIGNORE_ENTRY', `Expected .gitignore entry: ${required}`, null, `add ${required} to .gitignore so it stays untracked.`);
  }
  if (options.json) console.log(JSON.stringify({ ok: errors.length === 0, errors, warnings, ...(indexStatus ? { indexStatus } : {}) }, null, 2));
  else {
    for (const w of warnings) {
      console.log(`⚠ ${w.file} [${w.code}] ${w.message}`);
      if (w.heading) console.log(`  Heading: "${w.heading}"`);
      if (w.suggestion) console.log(`  Suggestion: rename to ${w.suggestion} and update links`);
      if (w.prompt) console.log(`  Prompt: ${w.prompt}`);
    }
    if (errors.length === 0) {
      const warnNote = warnings.length > 0 ? `, ${warnings.length} warning(s)` : '';
      console.log(`✅ docs validation passed (${markdownFiles.length} markdown files${warnNote})`);
    } else {
      for (const error of errors) console.log(`${error.line ? `${error.file}:${error.line}` : error.file} [${error.code}] ${error.message}${error.prompt ? `\nPrompt: ${error.prompt}` : ''}`);
      console.log(`\n❌ ${errors.length} docs validation error(s)`);
    }
  }
  process.exit(errors.length === 0 ? 0 : 1);
}
