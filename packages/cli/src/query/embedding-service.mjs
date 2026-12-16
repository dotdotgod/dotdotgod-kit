import { resolveEmbeddingProfile } from './embedding-config.mjs';
import { embeddingRuntimeStatus, installEmbeddingRuntimeAsync, MASKED_EMBEDDING_RUNTIME_LOCATION } from './embedding-runtime.mjs';
import { DotdotgodServiceError } from '../memory/service-error.mjs';

export const embeddingInstallDisclosure = 'Installation uses network access and dependency install scripts; the configured model may download on first query.';

export function getEmbeddingStatus(root, options = {}) {
  options.signal?.throwIfAborted();
  let resolved;
  try { resolved = resolveEmbeddingProfile(root, options); }
  catch (error) { throw DotdotgodServiceError.from(error, 'EMBEDDING_STATUS_FAILED'); }
  if (!resolved.profile) return { ok: true, command: 'embedding status', provider: null, required: false, installed: false, installAvailable: false, source: 'not-configured' };
  if (resolved.profile.provider !== 'local') return { ok: true, command: 'embedding status', provider: resolved.profile.provider, required: false, installed: false, installAvailable: false };
  return { ...embeddingRuntimeStatus(options), location: MASKED_EMBEDDING_RUNTIME_LOCATION, command: 'embedding status', provider: 'local', required: true };
}

export function installProfile(status) {
  if (!status.provider) throw new DotdotgodServiceError('EMBEDDING_PROFILE_REQUIRED', 'Configure an explicit local embedding profile before installing its runtime.');
  return { ...status, command: 'embedding install' };
}

export async function installProjectEmbedding(root, options) {
  const status = installProfile(getEmbeddingStatus(root, options));
  if (!status.required) return status;
  return { ...await installEmbeddingRuntimeAsync(options), provider: 'local', required: true, disclosure: embeddingInstallDisclosure };
}
