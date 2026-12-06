import { createHash } from 'node:crypto';

export const VECTOR_MODEL = 'Xenova/multilingual-e5-small';
export const VECTOR_DIMENSIONS = 384;

export function profileFingerprint(identity) {
  return createHash('sha256').update(JSON.stringify(identity)).digest('hex');
}

export function isValidNormalizedVectorValues(values, dimensions = VECTOR_DIMENSIONS) {
  if (!Number.isInteger(dimensions) || dimensions < 1 || !values || values.length % dimensions !== 0) return false;
  for (let offset = 0; offset < values.length; offset += dimensions) {
    let squaredNorm = 0;
    for (let index = 0; index < dimensions; index += 1) {
      const value = values[offset + index];
      if (!Number.isFinite(value) || value < -1 || value > 1) return false;
      squaredNorm += value * value;
    }
    if (Math.abs(Math.sqrt(squaredNorm) - 1) > 0.01) return false;
  }
  return true;
}
