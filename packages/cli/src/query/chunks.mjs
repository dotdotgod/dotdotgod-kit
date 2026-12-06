import { createHash } from 'node:crypto';
import { readMemoryConfig } from '../memory/config.mjs';
import { discoverManagedMarkdown } from '../memory/corpus.mjs';
import { normalizeDocumentationRoot } from '../memory/paths.mjs';
import { documentationPolicy, inspectDocument } from '../storage/change-detector.mjs';

const MAX_CHUNK_CHARS = 1600;

export function textFingerprint(text) {
  return createHash('sha256').update(text).digest('hex');
}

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

function splitSection(text, maxChars = MAX_CHUNK_CHARS) {
  if (text.length <= maxChars) return [text];
  const paragraphs = text.split(/\n\s*\n/);
  const chunks = [];
  let current = '';
  for (const paragraph of paragraphs) {
    if (current && current.length + paragraph.length + 2 > maxChars) {
      chunks.push(current.trim());
      current = '';
    }
    if (paragraph.length > maxChars) {
      for (let offset = 0; offset < paragraph.length; offset += maxChars) chunks.push(paragraph.slice(offset, offset + maxChars).trim());
    } else current += `${current ? '\n\n' : ''}${paragraph}`;
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks.filter(Boolean);
}

export function chunkMarkdown(path, content, maxChars = MAX_CHUNK_CHARS) {
  const lines = content.split('\n');
  const sections = [];
  let headings = [];
  let body = [];
  const flush = () => {
    const text = body.join('\n').trim();
    if (!text && headings.length === 0) return;
    const heading = headings.length > 0 ? headings.join(' > ') : path;
    const pieces = splitSection(text || heading, maxChars);
    pieces.forEach((piece, index) => {
      const passage = `Path: ${path}\nSection: ${heading}\n\n${piece}`;
      const fingerprint = textFingerprint(passage);
      sections.push({ id: `${path}#${fingerprint.slice(0, 16)}`, path, heading, part: index + 1, text: piece, passage, fingerprint });
    });
  };
  for (const line of lines) {
    const match = /^(#{1,6})\s+(.+?)\s*$/.exec(line);
    if (!match) {
      body.push(line);
      continue;
    }
    flush();
    body = [];
    const level = match[1].length;
    headings = [...headings.slice(0, level - 1), match[2]];
  }
  flush();
  return sections;
}

export function collectDocumentationChunks(root, exclude, documentationRoot) {
  return [...documentationEntries(root, exclude, documentationRoot)].flatMap(entry =>
    chunkMarkdown(entry.canonicalId, inspectDocument(root, entry, null).source));
}
