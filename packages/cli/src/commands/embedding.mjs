import { resolve } from 'node:path';
import { usage } from '../cli/usage.mjs';
import { embeddingRuntimeRoot, installEmbeddingRuntime } from '../query/embedding-runtime.mjs';
import { embeddingInstallDisclosure, getEmbeddingStatus, installProfile } from '../query/embedding-service.mjs';

export { getEmbeddingStatus, installProjectEmbedding } from '../query/embedding-service.mjs';

function parse(argv) {
  const [action = 'status', ...rest] = argv;
  let root = '.'; let json = false; let confirm = false;
  for (const arg of rest) {
    if (arg === '--json') json = true;
    else if (arg === '--confirm') confirm = true;
    else if (!arg.startsWith('-') && root === '.') root = arg;
    else usage(`Unknown embedding option: ${arg}`, `embedding ${action}`);
  }
  return { action, root: resolve(root), json, confirm };
}

export function runEmbedding(argv, options = {}) {
  const parsed = parse(argv);
  if (!['status', 'install'].includes(parsed.action)) usage(`Unknown embedding command: ${parsed.action}`, 'embedding');
  const status = getEmbeddingStatus(parsed.root, options);
  let payload = parsed.action === 'install' ? installProfile(status) : status;
  if (status.required) {
    if (parsed.action === 'install' && !parsed.confirm) usage('embedding install requires --confirm after user approval.', 'embedding install');
    payload = parsed.action === 'status'
      ? { ...status, location: embeddingRuntimeRoot(options) }
      : { ...installEmbeddingRuntime({ ...options, confirm: parsed.confirm }), provider: 'local', required: true, disclosure: embeddingInstallDisclosure };
  }
  const message = !payload.provider ? 'Embedding is not configured; keyword search is used.'
    : !payload.required ? 'Local embedding runtime is not required for the configured remote provider.'
    : payload.installed ? `Embedding runtime installed (${payload.packageVersion}).` : 'Embedding runtime is not installed.';
  console.log(parsed.json ? JSON.stringify(payload, null, 2) : message);
  return payload;
}
