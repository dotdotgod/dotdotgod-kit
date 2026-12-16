export class QueryVectorCache {
  #entries = new Map();
  #generation = 0;

  constructor({ maxEntries = 64, ttlMs = 5 * 60 * 1000 } = {}) {
    this.maxEntries = maxEntries;
    this.ttlMs = ttlMs;
  }

  static normalizeQuery(query) {
    return query.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
  }

  get generation() { return this.#generation; }

  get(key, dimensions) {
    const entry = this.#entries.get(key);
    if (!entry) return;
    this.#entries.delete(key);
    if (entry.expiresAt <= Date.now() || entry.dimensions !== dimensions) return;
    this.#entries.set(key, entry);
    return entry.vector;
  }

  set(key, vector, generation) {
    if (generation !== this.#generation) return;
    this.#entries.delete(key);
    this.#entries.set(key, { vector, dimensions: vector.length, expiresAt: Date.now() + this.ttlMs });
    if (this.#entries.size > this.maxEntries) this.#entries.delete(this.#entries.keys().next().value);
  }

  clear() {
    this.#generation += 1;
    this.#entries.clear();
  }
}
