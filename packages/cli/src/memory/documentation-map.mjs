import { existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_DOCUMENTATION_ROOT, defaultMemoryConfig, readMemoryConfig } from './config.mjs';
import { discoverManagedMarkdown, resolveDocumentationDirectory } from './corpus.mjs';

export { isSharedMemoryPath } from './corpus.mjs';

function node() {
  return { directories: new Map(), files: [] };
}

function buildTree(paths) {
  const root = node();
  for (const path of [...new Set(paths)].sort()) {
    const parts = path.split('/');
    let current = root;
    for (const part of parts.slice(0, -1)) {
      if (!current.directories.has(part)) current.directories.set(part, node());
      current = current.directories.get(part);
    }
    current.files.push(parts.at(-1));
  }
  return root;
}

function descendantCounts(current) {
  let directories = 0;
  let files = current.files.length;
  for (const child of current.directories.values()) {
    directories += 1;
    const nested = descendantCounts(child);
    directories += nested.directories;
    files += nested.files;
  }
  return { directories, files };
}

function plural(count, singular, pluralForm = `${singular}s`) {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

export function formatDocumentationTree(paths, documentationRoot = 'docs', maxDepth = 5, { primaryExists = false } = {}) {
  const isPrimary = path => documentationRoot === '.' || path.startsWith(`${documentationRoot}/`);
  const primary = paths.filter(isPrimary);
  const external = paths.filter(path => !isPrimary(path));
  const docs = buildTree(primary.map(path => documentationRoot === '.' ? path : path.slice(documentationRoot.length + 1)));
  const lines = [primary.length || documentationRoot === '.' || (external.length && primaryExists)
    ? `${documentationRoot}/` : `- ${documentationRoot}/: missing`];
  const render = (current, depth, indent) => {
    for (const file of current.files.sort()) lines.push(`${indent}- ${file}`);
    for (const [name, child] of [...current.directories.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      lines.push(`${indent}- ${name}/`);
      if (depth < maxDepth) render(child, depth + 1, `${indent}  `);
      else {
        const counts = descendantCounts(child);
        lines.push(`${indent}  - … ${plural(counts.directories, 'directory', 'directories')}, ${plural(counts.files, 'Markdown file')}`);
      }
    }
  };
  render(docs, 1, '  ');
  if (external.length) render(buildTree(external), 0, '');
  return lines.join('\n');
}

export function checkedDocumentationRoot(root, documentationRoot) {
  return resolveDocumentationDirectory(root, documentationRoot)?.realRoot ?? null;
}

// Compatibility for the pre-corpus retrieval callers, which only inspect regular files.
export function* discoverDocumentation(root, documentationRoot, exclude, options) {
  const config = defaultMemoryConfig({ documentationRoot });
  for (const { canonicalId } of discoverManagedMarkdown(root, config, { ...options, exclude, includeAliases: false })) yield canonicalId;
}

export function buildDocumentationMap(projectRoot = '.', { depth = 5, config, includeLocal = true } = {}) {
  const root = resolve(projectRoot);
  if (!existsSync(root)) return { ok: false, error: { code: 'ROOT_NOT_FOUND', message: `Project root not found: ${root}` } };
  try {
    if (!statSync(root).isDirectory()) return { ok: false, error: { code: 'ROOT_NOT_FOUND', message: `Project root not found: ${root}` } };
  } catch {
    return { ok: false, error: { code: 'ROOT_NOT_FOUND', message: `Project root not found: ${root}` } };
  }
  config ??= readMemoryConfig(root);
  if (config.errors?.length) return { ok: false, error: { code: 'INVALID_CONFIG', message: 'Project configuration is invalid.' } };
  const documentationRoot = config.documentation?.root ?? DEFAULT_DOCUMENTATION_ROOT;
  const exclude = [...(config.load?.documentationSummary?.exclude ?? [])].sort();
  try {
    const paths = Array.from(discoverManagedMarkdown(root, config, { exclude, includeLocal }), entry => entry.canonicalId).sort();
    const primaryExists = paths.length > 0 && checkedDocumentationRoot(root, config.documentation?.rawRoot ?? documentationRoot) !== null;
    const tree = formatDocumentationTree(paths, documentationRoot, depth, { primaryExists });
    return { ok: true, root, documentationRoot, depth, exclude, paths, tree };
  } catch (error) { return { ok: false, error: { code: 'MAP_UNAVAILABLE', message: error.message } }; }
}

export function buildDecisionDocsMap(projectRoot = '.', { config } = {}) {
  const root = resolve(projectRoot);
  const unavailable = (message) => ({ ok: false, error: { code: 'MAP_UNAVAILABLE', message } });
  config ??= readMemoryConfig(root);
  if (config.errors?.length) return unavailable('Project configuration is invalid.');
  const documentationRoot = config.documentation.root;
  const depth = 2;
  const maxBytes = 4 * 1024;
  const paths = [];
  let bytes = 0;
  let tree = formatDocumentationTree(paths, documentationRoot, depth);
  try {
    const primaryExists = checkedDocumentationRoot(root, config.documentation.rawRoot ?? documentationRoot) !== null;
    for (const { canonicalId: path } of discoverManagedMarkdown(root, config, { maxDepth: depth, includeLocal: false })) {
      bytes += Buffer.byteLength(path) + (paths.length ? 1 : 0);
      if (bytes > maxBytes) break;
      const next = formatDocumentationTree([...paths, path], documentationRoot, depth, { primaryExists });
      if (Buffer.byteLength(next) > maxBytes) break;
      paths.push(path);
      tree = next;
      if (paths.length === 100) break;
    }
    if (!primaryExists && !paths.length && !bytes) return unavailable('Configured documentation root does not exist.');
  } catch (error) { return unavailable(error.message); }
  if (Buffer.byteLength(tree) > maxBytes) return unavailable('Documentation map exceeds its byte budget.');
  return { ok: true, root, documentationRoot, depth, paths: paths.sort(), tree };
}
