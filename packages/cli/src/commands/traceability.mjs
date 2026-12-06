import { closeSync, constants, fstatSync, ftruncateSync, openSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { usage } from '../cli/usage.mjs';
import { extractDotdotgodTraceabilityBlocks, syncTraceabilityLinksInContent, validateTraceabilityBlock, validateTraceabilityLinksRegion } from '../docs/traceability.mjs';
import { matchPathPattern, readMemoryConfig, requiresTraceability } from '../memory/config.mjs';
import { discoverManagedMarkdown, resolveManagedMarkdown } from '../memory/corpus.mjs';
import { prepareContainedWrite, readContainedFile, recheckContainedWrite } from '../memory/paths.mjs';

function writeTraceability(root, entry, expected, content) {
  const fd = openSync(expected.realTarget, constants.O_WRONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const opened = fstatSync(fd, { bigint: true });
    recheckContainedWrite(root, entry.rawPath, expected);
    if (!opened.isFile() || opened.nlink !== 1n || opened.dev !== expected.stat.dev || opened.ino !== expected.stat.ino) {
      throw new Error('Traceability file changed during write verification.');
    }
    writeFileSync(fd, content);
    ftruncateSync(fd, Buffer.byteLength(content));
  } finally { closeSync(fd); }
}

export function parseTraceabilityOptions(argv) {
  const sub = argv[0];
  if (sub !== 'links') usage(sub ? `Unknown traceability command: ${sub}` : 'Missing traceability command.', 'traceability');
  const options = { root: '.', check: false, write: false, json: false };
  for (let i = 1; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--check') options.check = true;
    else if (arg === '--write') options.write = true;
    else if (arg === '--json') options.json = true;
    else if (!arg.startsWith('-')) options.root = arg;
    else usage(`Unknown option: ${arg}`, 'traceability links');
  }
  if (options.check && options.write) usage('Choose only one traceability links mode: --check or --write.', 'traceability links');
  options.check = options.check || !options.write;
  options.root = resolve(options.root);
  return options;
}

export function runTraceability(argv) {
  const options = parseTraceabilityOptions(argv);
  const config = readMemoryConfig(options.root);
  const results = [];
  const errors = [...(config.errors ?? [])];
  const selection = {
    includeLocal: false,
    includeRequiredTraceability: true,
    allowPath: path => !config.traceability.exclude.some(pattern => matchPathPattern(path, pattern)),
  };
  try {
    for (const entry of errors.length ? [] : discoverManagedMarkdown(options.root, config, selection)) {
      const { canonicalId, rawPath } = entry;
      const file = join(options.root, canonicalId);
      try {
        const content = readContainedFile(options.root, rawPath, 'utf8');
        const block = extractDotdotgodTraceabilityBlocks(content).filter(item => !item.error).at(-1);
        const fileErrors = validateTraceabilityLinksRegion(content, options.root, file);
        if (block) fileErrors.push(...validateTraceabilityBlock(block.data, options.root, file, block.line, config, {
          requireSpecKind: requiresTraceability(canonicalId, config),
        }));
        if (fileErrors.length) {
          errors.push(...fileErrors);
          if (options.write) break;
          continue;
        }
        if (!block) continue;
        const result = syncTraceabilityLinksInContent(content, block.data, options.root, file, config);
        if (!result.changed) continue;
        if (options.write) {
          // An alias does not grant write authority; its direct target must be selected independently.
          const direct = entry.isSymlink ? resolveManagedMarkdown(options.root, canonicalId, config, selection) : entry;
          if (!direct || direct.isSymlink) throw new Error('Cannot write through a traceability alias.');
          const expected = prepareContainedWrite(options.root, direct.rawPath);
          if (!expected.stat || expected.stat.dev !== entry.stat.dev || expected.stat.ino !== entry.stat.ino) {
            throw new Error('Traceability file changed since discovery.');
          }
          writeTraceability(options.root, direct, expected, result.content);
        }
        results.push({ file: canonicalId, changed: true });
      } catch (error) {
        errors.push({ file: canonicalId, code: 'TRACEABILITY_FILE_UNAVAILABLE', message: error.message });
        if (options.write) break;
      }
    }
  } catch (error) {
    errors.push({ file: config.documentation.root, code: 'DOCUMENTATION_UNAVAILABLE', message: error.message });
  }
  const ok = errors.length === 0 && (!options.check || results.length === 0);
  const payload = { ok, command: 'traceability links', root: options.root, mode: options.write ? 'write' : 'check', changed: results.length, files: results, errors };
  if (options.json) console.log(JSON.stringify(payload, null, 2));
  else if (errors.length > 0) {
    for (const error of errors) console.log(`${error.line ? `${error.file}:${error.line}` : error.file} [${error.code}] ${error.message}`);
    console.log(`\n❌ ${errors.length} traceability link error(s)`);
  } else if (options.check && results.length > 0) {
    for (const result of results) console.log(`${result.file} [TRACEABILITY_LINKS_STALE] generated traceability links are missing or stale.`);
    console.log(`\n❌ ${results.length} traceability link file(s) need sync`);
  } else if (options.write) console.log(`traceability links: synced ${results.length} file(s)`);
  else console.log('traceability links: all generated sections are up to date');
  process.exit(ok ? 0 : 1);
}
