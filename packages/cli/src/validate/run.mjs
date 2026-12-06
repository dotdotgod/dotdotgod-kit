import { existsSync, readdirSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { usage } from '../cli/usage.mjs';
import { CACHE_DIR, CACHE_VERSION, rel } from '../primitives.mjs';
import { requiredGitignoreEntries } from '../config/gitignore.mjs';
import { extractAnchors, extractFirstHeading, isKebabCase, isNumberedSeriesFilename, isUpperSnakeMarkdown, suggestFilenameFromHeading } from '../docs/markdown.mjs';
import { extractDotdotgodTraceabilityBlocks, stripTraceabilityLinksRegion, syncTraceabilityLinksInContent, traceabilityExample, validateTraceabilityBlock, validateTraceabilityLinksRegion, validateTraceabilityPlacement } from '../docs/traceability.mjs';
import { DEFAULT_VALIDATION_POLICY, cloneValidationPolicy, isMarkdownSizeExcluded, matchPathPattern, readMemoryConfig, requiresTraceability, resolveArchiveDirectory, resolveMemoryArea, resolvePlanDirectory } from '../memory/config.mjs';
import { discoverManagedMarkdown, resolveDocumentationDirectory } from '../memory/corpus.mjs';
import { isExcludedPath, joinDocRoot, readContainedFile, resolveContainedPath } from '../memory/paths.mjs';
import { cacheFile } from '../index/files.mjs';
import { verifyIndex } from '../index/cache.mjs';
import { extractMemoryReferences, isExternalReference, rawReferencePath, sharedLocalReferences } from './references.mjs';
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
  const fileCache = new Map();
  const addError = (file, code, message, line = null, fix = null, prompt = null) => errors.push({ file: rel(root, file), line, code, message: fix ? `${message}\nFix: ${fix}` : message, ...(prompt ? { prompt } : {}) });
  const addWarning = (file, code, message, metadata = {}) => warnings.push({ file: rel(root, file), code, message, ...metadata });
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
  const strictSharedAreas = memoryConfig.areas.filter(area => area.scope === 'shared')
    .flatMap(area => area.paths.filter(path => path.endsWith('/**')).map(path => path.slice(0, -3)))
    .filter(path => documentationRoot === '.' || path.startsWith(`${documentationRoot}/`));
  const filenameQualityScope = [...new Set(strictSharedAreas)].sort().join(', ') || 'configured shared documentation areas';
  const FILENAME_QUALITY_PROMPT =
    'Filenames and paths are LLM/agent context signals used for impact ranking, search, and retrieval.\n' +
    `Use meaning-based filenames in ${filenameQualityScope}. A filename should identify its primary endpoint, screen, policy, state, response type, or domain subject. ` +
    'Derive split-document names from headings, API paths, and established domain terms.\n' +
    'Rename numbered or abstract series such as API_1.md, PART_1.md, COMMON.md, or DETAILS.md to subject-specific names. ' +
    'Examples: API_1.md → BIZ_RESERVATIONS_SCHEDULE.md; COMMON.md → BIZ_AUTH_ERROR_CONVENTIONS.md.\n' +
    'README.md directory indexes, clear HTTP-status filenames such as RESPONSE_200_OK.md, and configured filename allowlist entries remain valid.';
  let markdownFiles = [];
  try {
    markdownFiles = [...discoverManagedMarkdown(root, memoryConfig, {
      includeLocal: options.includeLocalMemory,
      includeRequiredTraceability: true,
      onDirectory({ canonicalId, tier }) {
        if (tier !== 2 || canonicalId === documentationRoot) return;
        const name = basename(canonicalId);
        if (!isKebabCase(name)) addError(join(root, canonicalId), 'DIR_NAMING', `Directory must be kebab-case: ${name}`, null, 'rename this docs directory to kebab-case and update any links that reference it.');
      },
    })];
  } catch (error) {
    addError(docs, 'DOCUMENTATION_UNAVAILABLE', error.message);
  }
  const dirSiblingMap = new Map();
  for (const { canonicalId, tier } of markdownFiles) {
    if (tier !== 2) continue;
    const dir = dirname(join(root, canonicalId));
    if (!dirSiblingMap.has(dir)) dirSiblingMap.set(dir, []);
    dirSiblingMap.get(dir).push(basename(canonicalId));
  }
  for (const { canonicalId: rootRel, rawPath, tier, scope } of markdownFiles) {
    const file = join(root, rootRel);
    const name = basename(file);
    if (tier === 2 && !isUpperSnakeMarkdown(name)) addError(file, 'FILE_NAMING', `Markdown file must be UPPER_SNAKE_CASE.md or README.md: ${name}`, null, 'rename the markdown file to UPPER_SNAKE_CASE.md or README.md and update any links that reference it.');
    let content;
    try { content = readContainedFile(root, rawPath, 'utf8'); }
    catch (error) { addError(file, 'DOCUMENTATION_UNAVAILABLE', error.message); continue; }
    fileCache.set(file, content);
    if (scope === 'shared') {
      for (const item of sharedLocalReferences(content, root, file, memoryConfig)) {
        addError(file, 'SHARED_LOCAL_MEMORY_REFERENCE', `${item.kind} from shared area "${item.sourceArea}" targets local area "${item.targetArea}": ${item.target}`, item.line, 'replace the local reference with shared durable documentation, or remove the dependency. Inline-code directory, glob, and placeholder usage examples are allowed.');
      }
    }
    if (tier === 2 && name !== 'README.md' && isUpperSnakeMarkdown(name) && strictSharedAreas.some(dir => rootRel.startsWith(`${dir}/`))) {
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
    if (tier === 2) {
      const budgetContent = stripTraceabilityLinksRegion(content);
      const lines = budgetContent.split('\n').length;
      const chars = budgetContent.length;
      const skipSizeChecks = isMarkdownSizeExcluded(rootRel, memoryConfig);
      if (!skipSizeChecks && lines > maxLines) addError(file, 'FILE_TOO_LONG', `Markdown file has ${lines} lines excluding generated traceability links and traceability JSON blocks; max is ${maxLines}`, null, 'split the document into focused markdown files and update the nearest README.md index, or add a narrow validation.markdown.exclude entry if this file is intentionally oversized.', markdownSizePrompt(rootRel));
      if (!skipSizeChecks && chars > maxChars) addError(file, 'FILE_TOO_LARGE', `Markdown file has ${chars} characters excluding generated traceability links and traceability JSON blocks; max is ${maxChars}`, null, 'split the document into focused markdown files and update the nearest README.md index, or add a narrow validation.markdown.exclude entry if this file is intentionally oversized.', markdownSizePrompt(rootRel));
    }
    if (requiresTraceability(rootRel, memoryConfig)) {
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
  for (const [dir, names] of dirSiblingMap) {
    if (names.length > 1 && !names.includes('README.md')) addError(dir, 'MISSING_README', 'Directory with multiple markdown files must include README.md', null, 'add a README.md in this directory that indexes the important markdown files and their purpose.');
  }
  if (options.linkCheck) {
    for (const [file, content] of fileCache) {
      const sourceId = rel(root, file);
      for (const { href, kind, line } of extractMemoryReferences(content, { includeGeneratedLinks: true })) {
        if (kind !== 'markdown-link' || isExternalReference(href)) continue;
        const hashIndex = href.indexOf('#');
        const pathPart = (hashIndex === -1 ? href : href.slice(0, hashIndex)).split('?')[0];
        const anchor = hashIndex === -1 ? '' : href.slice(hashIndex + 1);
        let targetContent;
        try {
          const raw = pathPart ? rawReferencePath(sourceId, decodeURIComponent(pathPart), true) : sourceId;
          const target = resolveContainedPath(root, raw, { allowRoot: true });
          if (anchor && target.stat.isFile() && /\.md$/i.test(target.canonicalId)) {
            targetContent = fileCache.get(join(root, target.canonicalId)) ?? readContainedFile(root, raw, 'utf8');
          }
        } catch (error) {
          addError(file, 'BROKEN_LINK', `Local link target cannot be accessed: ${pathPart || sourceId} (${error.message})`, line, 'update the link target to an existing local file, create the intended file, or remove the stale link.');
          continue;
        }
        let fragment = anchor;
        try { fragment = decodeURIComponent(anchor); } catch { /* An invalid escape cannot name a heading. */ }
        if (targetContent !== undefined && !extractAnchors(targetContent).has(fragment)) addError(file, 'BROKEN_ANCHOR', `Local anchor target does not exist: ${href}`, line, 'update the fragment to a heading that exists in the target markdown file, or add the missing heading.');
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
  const reportRouteError = (error) => {
    if (!['PLAN_DIRECTORY_UNAVAILABLE', 'ARCHIVE_DIRECTORY_UNAVAILABLE'].includes(error.code)) throw error;
    if (!errors.some(item => item.code === error.code)) addError(join(root, 'dotdotgod.config.json'), error.code, error.message);
  };
  if (options.includeLocalMemory && !memoryConfig.errors?.length) {
    for (const [resolveDirectory, suffixes, code] of [
      [resolvePlanDirectory, [''], 'PLAN_DIRECTORY_UNAVAILABLE'],
      [resolveArchiveDirectory, ['/plan', '/report'], 'ARCHIVE_DIRECTORY_UNAVAILABLE'],
    ]) {
      let route;
      try { route = resolveDirectory(memoryConfig, { raw: true }); }
      catch (error) { reportRouteError(error); continue; }
      for (const suffix of suffixes) {
        let areaRoot;
        try { areaRoot = resolveDocumentationDirectory(root, route + suffix); }
        catch (error) { addError(join(root, route + suffix), code, error.message); continue; }
        if (!areaRoot) continue;
        for (const entry of readdirSync(areaRoot.realTarget, { withFileTypes: true })) {
          if (!entry.isDirectory() || entry.name.startsWith('.') || isExcludedPath(entry.name)) continue;
          const slug = joinDocRoot(areaRoot.canonicalId, entry.name);
          if (!isKebabCase(entry.name)) addError(join(root, slug), 'SLUG_NAMING', `Archive/plan/report slug must be kebab-case: ${entry.name}`, null, 'rename the task/report directory to kebab-case and update any README index links that reference it.');
          const readme = joinDocRoot(slug, 'README.md');
          let present = false;
          try { present = resolveContainedPath(root, readme).stat.isFile(); } catch { /* A missing or unsafe README does not count. */ }
          if (!present) addError(join(root, readme), 'MISSING_README', `Expected README.md in ${slug}/`, null, 'add a README.md that summarizes the task/report and links any supporting files.');
        }
      }
    }
  }
  const gitignore = join(root, '.gitignore');
  let requiredIgnores = [CACHE_DIR];
  try { requiredIgnores = requiredGitignoreEntries(memoryConfig); }
  catch (error) {
    reportRouteError(error);
    // The ignore helper stops at the first unavailable route; report both if necessary.
    if (error.code === 'PLAN_DIRECTORY_UNAVAILABLE') {
      try { resolveArchiveDirectory(memoryConfig); }
      catch (archiveError) { reportRouteError(archiveError); }
    }
  }
  try {
    const content = readContainedFile(root, '.gitignore', 'utf8').split(/\r?\n/);
    for (const required of requiredIgnores) if (!content.includes(required) && !content.some(line => line.trim() === required)) addError(gitignore, 'MISSING_GITIGNORE_ENTRY', `Expected .gitignore entry: ${required}`, null, `add ${required} to .gitignore so it stays untracked.`);
  } catch (error) {
    if (error.code === 'ENOENT') addError(gitignore, 'MISSING_GITIGNORE', 'Expected .gitignore', null, `create .gitignore with these entries: ${requiredIgnores.join(', ')}.`);
    else addError(gitignore, 'GITIGNORE_UNAVAILABLE', error.message);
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
