import { readMemoryConfig } from '../memory/config.mjs';
import { discoverManagedMarkdown } from '../memory/corpus.mjs';
import { normalizeDocumentationRoot } from '../memory/paths.mjs';
import { documentationPolicy, inspectDocument } from '../storage/change-detector.mjs';
import { chunkMarkdown } from './markdown-chunks.mjs';

export { chunkMarkdown, textFingerprint } from './markdown-chunks.mjs';

function documentationEntries(root, exclude, documentationRoot) {
  let config = readMemoryConfig(root);
  if (documentationRoot !== undefined) {
    const canonical = normalizeDocumentationRoot(documentationRoot);
    if (canonical === null) throw new Error('Invalid documentation root.');
    config = { ...config, documentation: { root: canonical, rawRoot: documentationRoot } };
  }
  return discoverManagedMarkdown(root, config, { ...documentationPolicy(root, config), ...(exclude && { exclude }) });
}

export function collectDocumentationMarkdown(root, exclude, documentationRoot) {
  return [...documentationEntries(root, exclude, documentationRoot)].map(entry => entry.canonicalId).sort();
}

export function collectDocumentationChunks(root, exclude, documentationRoot) {
  return [...documentationEntries(root, exclude, documentationRoot)].flatMap(entry =>
    chunkMarkdown(entry.canonicalId, inspectDocument(root, entry, null).source));
}
