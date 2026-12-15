import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateMemoryConfigData } from '../src/memory/config.mjs';

test('project config reports diagnostics in policy order, not JSON field order', () => {
  const errors = validateMemoryConfigData({
    memory: { areas: false },
    impactRanking: { semantic: { topKPerFile: -1, enabled: 1 }, connectionCap: 1 },
    referenceExpansion: { fuzzy: { lowSignal: { remove: false, add: false } } },
    planMode: { writablePaths: [], commands: false },
    load: { pinnedBodies: [], pinnedPaths: [], documentationSummary: { exclude: false } },
    validation: { markdown: { maxChars: 0, maxLines: 0 } },
    traceability: { exclude: false, required: false },
    decision: false,
    embedding: false,
    indexing: false,
    documentation: { root: '../docs' },
  }, '.', 'custom.json');
  assert.deepEqual(errors.map(({ message }) => message.match(/^Field "([^"]+)"/u)?.[1]), [
    'documentation.root', 'indexing', 'embedding', 'decision',
    'traceability.required', 'traceability.exclude', 'validation.markdown.maxLines', 'validation.markdown.maxChars',
    'load.pinnedPaths', 'load.pinnedBodies', 'load.documentationSummary.exclude', 'planMode.writablePaths', 'planMode.commands',
    'referenceExpansion.fuzzy.lowSignal.add', 'referenceExpansion.fuzzy.lowSignal.remove',
    'impactRanking.connectionCap', 'impactRanking.semantic.topKPerFile', 'impactRanking.semantic.enabled', 'memory.areas',
  ]);
  assert.ok(errors.every(({ file, message }) => file === 'custom.json' && message.includes('custom.json')));
  assert.match(errors[8].message, /Fix: remove load\.pinnedPaths from custom\.json\.$/u);
  assert.match(errors[15].message, /Fix: remove impactRanking\.connectionCap from custom\.json\.$/u);
});
