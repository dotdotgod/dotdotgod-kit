import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { graphDbPath, publishStructuralGraph, readStructuralGraph } from '../src/graph/sqlite-store.mjs';

import { getStatus, readFreshIndex, readIndex, verifyIndex, writeIndex } from '../src/index/cache.mjs';
import { openWriter } from '../src/storage/index-store.mjs';

const moduleUrl = new URL('../src/graph/sqlite-store.mjs', import.meta.url).href;
const cli = fileURLToPath(new URL('../bin/dotdotgod.mjs', import.meta.url));
const run = (root, command, ...args) => spawnSync(process.execPath, [cli, command, root, '--json', ...args], { encoding: 'utf8' });
const fixtureInput = (id = 'A', checkInputs = () => true) => ({ files: [], memoryConfig: { id }, memoryConfigHash: id, outlineStateHash: 'none', checkInputs });
function fixture(t) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'graph-compat-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, '.dotdotgod'));
  return root;
}
function legacy(root, layout = 'inline') {
  const graph = { nodes: [{ id: 'file:docs/LEGACY.md', type: 'file', path: 'docs/LEGACY.md' }], edges: [] };
  const generation = layout === 'generation' ? '1723456789012-7fa4aba4-8958-4382-9eab-89213674213a' : undefined;
  let manifest = { version: 15, schemaVersion: 15, graph };
  if (layout !== 'inline') {
    const shards = {};
    const directory = join(root, '.dotdotgod/graph', ...(generation ? ['generations', generation] : []));
    for (const [kind, names] of Object.entries({ nodes: ['docs', 'packages', 'source'], edges: ['docs-links', 'packages', 'other'] })) {
      shards[kind] = {};
      for (const name of names) {
        const path = join(directory, kind, `${name}.json`);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, JSON.stringify(name === 'docs' ? [['file:docs/LEGACY.md', 'file', { path: 'docs/LEGACY.md' }]] : []));
        shards[kind][name] = path.slice(root.length + 1);
      }
    }
    manifest = { ...manifest, generation, graph: { nodes: 1, edges: 0, shards } };
  }
  writeFileSync(join(root, '.dotdotgod/manifest.json'), JSON.stringify(manifest));
}
function snapshot(root) {
  const cache = join(root, '.dotdotgod');
  return readdirSync(cache, { recursive: true }).sort().flatMap((name) => {
    const path = join(cache, name);
    const stat = lstatSync(path, { bigint: true });
    return stat.isFile() ? [[name, stat.ino, stat.mtimeNs, readFileSync(path)]] : [];
  });
}
function childWriter(t, root, id, { pause = false, nonblocking = false } = {}) {
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
    import { publishStructuralGraph } from ${JSON.stringify(moduleUrl)};
    import { readSync, writeSync } from 'node:fs';
    const input = (${fixtureInput.toString()})(${JSON.stringify(id)}, () => {
      if (${pause} && !paused) {
        paused = true;
        writeSync(1, 'staged\\n');
        return readSync(0, Buffer.alloc(1), 0, 1) === 1;
      }
      return true;
    });
    let paused = false;
    const publication = publishStructuralGraph(${JSON.stringify(root)}, () => input, { nonblocking: ${nonblocking} });
    writeSync(1, (publication ? publication.generation : 'deferred') + '\\n');
  `], { stdio: ['pipe', 'pipe', 'pipe'] });
  t.after(() => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); });
  let output = '', errors = '';
  child.stderr.on('data', (data) => { errors += data; });
  child.stdout.on('data', (data) => { output += data; });
  const finished = once(child, 'close').then(([code, signal]) => ({ code, signal, output: output.trim(), errors }));
  const staged = async () => {
    if (!output.includes('staged\n')) await Promise.race([once(child.stdout, 'data'), finished]);
    assert.match(output, /^staged\n/, errors || output);
  };
  return { child, staged, finished };
}

for (const layout of ['inline', 'fixed', 'generation']) test(`ignores v15 ${layout}, then publishes v16 without touching legacy, retrieval or advisory`, (t) => {
  const root = fixture(t);
  assert.equal(readStructuralGraph(root).state, 'missing');
  legacy(root, layout);
  mkdirSync(join(root, '.dotdotgod/context'));
  mkdirSync(join(root, 'docs'));
  writeFileSync(join(root, 'docs/README.md'), '# Current docs\n');
  const retrieval = openWriter(root);
  try { retrieval.setMeta('canary', 'preserve retrieval'); } finally { retrieval.close(); }
  writeFileSync(join(root, '.dotdotgod/context/impact.sqlite'), 'advisory canary');
  const before = snapshot(root);
  const cached = readStructuralGraph(root);
  assert.equal(cached.state, 'missing');
  assert.equal(readIndex(root), null);
  const status = run(root, 'status');
  const validation = run(root, 'validate', '--check-index');
  for (const result of [status, validation]) assert.equal(result.status, 1, result.stderr);
  const verified = JSON.parse(validation.stdout);
  assert.ok(verified.errors.some(({ code, file }) => code === 'INDEX_MISSING' && file === '.dotdotgod/graph.sqlite'));
  assert.deepEqual(verified.indexStatus, JSON.parse(status.stdout));
  assert.deepEqual(verified.indexStatus, getStatus(root));
  assert.deepEqual([verified.indexStatus.structuralEngine, verified.indexStatus.cachePath, verified.indexStatus.schemaVersion,
    verified.indexStatus.expectedSchemaVersion, verified.indexStatus.schemaOk, verified.indexStatus.reason],
  [null, '.dotdotgod/graph.sqlite', null, 16, false, 'missing']);
  assert.deepEqual(snapshot(root), before);
  // Explicit writes ignore detached input and don't open a retrieval/advisory writer.
  const written = writeIndex(root, cached.index);
  assert.equal(written.incremental.refreshReason, 'missing');
  assert.equal(written.indexSizeBytes, lstatSync(graphDbPath(root)).size);
  const published = snapshot(root);
  assert.deepEqual(published.filter(([name]) => name !== 'graph.sqlite'), before);
  const current = readStructuralGraph(root);
  assert.equal(current.state, 'sqlite');
  assert.equal(current.index.version, 16);
  assert.equal(current.index.graphSchemaVersion, 1);
  assert.equal(current.index.shards, null);
  assert.ok(current.index.graph.nodes.some(({ path }) => path === 'docs/README.md'));
  assert.ok(!current.index.graph.nodes.some(({ path }) => path === 'docs/LEGACY.md'));
  assert.equal(readFreshIndex(root).metadata.cacheRefreshed, false);
  assert.equal(verifyIndex(root).status.structuralEngine, 'sqlite-wal');
  assert.deepEqual(snapshot(root), published);
});

test('first writer killed before rename leaves legacy intact and contenders serialize', { timeout: 15000 }, async (t) => {
  const root = fixture(t);
  legacy(root);
  const before = snapshot(root);
  const dead = childWriter(t, root, 'dead', { pause: true });
  await dead.staged();
  assert.equal(readStructuralGraph(root).state, 'missing');
  assert.equal((await childWriter(t, root, 'worker', { nonblocking: true }).finished).output, 'deferred');
  dead.child.kill('SIGKILL');
  assert.equal((await dead.finished).signal, 'SIGKILL');
  assert.equal(readStructuralGraph(root).state, 'missing');
  assert.deepEqual(snapshot(root).filter(([name]) => name === 'manifest.json'), before);
  const first = childWriter(t, root, 'first', { pause: true });
  await first.staged();
  const second = childWriter(t, root, 'second');
  first.child.stdin.end('x');
  assert.equal((await first.finished).code, 0);
  const { code, output, errors } = await second.finished;
  assert.equal(code, 0, errors);
  assert.equal(readStructuralGraph(root).base.generation, output);
  assert.equal(readStructuralGraph(root).index.memoryConfig.id, 'second');
});

test('established WAL snapshot, worker deferral and crash rollback on separate processes', { timeout: 15000 }, async (t) => {
  const root = fixture(t);
  const initial = publishStructuralGraph(root, () => fixtureInput());
  const pinned = new DatabaseSync(graphDbPath(root));
  try {
    pinned.exec('BEGIN');
    const generation = pinned.prepare("SELECT value FROM meta WHERE key='generation'");
    assert.equal(generation.get().value, initial.generation);
    const dead = childWriter(t, root, 'dead', { pause: true });
    await dead.staged();
    const before = snapshot(root);
    assert.equal(readStructuralGraph(root).base.generation, initial.generation);
    // WAL readers can use shared-memory read marks, but never modify main/WAL bytes.
    const notShm = (list) => list.filter(([name]) => name !== 'graph.sqlite-shm');
    assert.deepEqual(notShm(snapshot(root)), notShm(before));
    const worker = await childWriter(t, root, 'worker', { nonblocking: true }).finished;
    assert.equal(worker.code, 0, worker.errors);
    assert.equal(worker.output, 'deferred');
    dead.child.kill('SIGKILL');
    await dead.finished;
    assert.equal(readStructuralGraph(root).base.generation, initial.generation);
    const committed = await childWriter(t, root, 'committed').finished;
    assert.equal(committed.code, 0, committed.errors);
    assert.equal(generation.get().value, initial.generation);
    const latest = readStructuralGraph(root);
    assert.equal(latest.base.generation, committed.output);
    assert.equal(latest.index.memoryConfig.id, 'committed');
  } finally { pinned.close(); }
});

test('input/lease loss and an optimistic base from another instance never publish', (t) => {
  const root = fixture(t), other = fixture(t);
  const first = publishStructuralGraph(root, () => fixtureInput());
  const second = publishStructuralGraph(other, () => fixtureInput());
  const base = readStructuralGraph(root).base;
  assert.equal(publishStructuralGraph(root, () => fixtureInput('B', () => false), { base }), null);
  let ready = true;
  assert.equal(publishStructuralGraph(root, () => fixtureInput('B', () => { ready = false; }), { base, checkReady: () => ready }), null);
  assert.equal(readStructuralGraph(root).base.generation, first.generation);
  copyFileSync(graphDbPath(other), `${graphDbPath(root)}.replacement`);
  renameSync(`${graphDbPath(root)}.replacement`, graphDbPath(root));
  assert.equal(publishStructuralGraph(root, () => assert.fail('stale base accepted'), { base }), null);
  assert.equal(readStructuralGraph(root).base.instance, second.instance);
});

for (const [mode, version] of [['WAL', 0], ['DELETE', 0], ['WAL', 2], ['DELETE', 1]]) test(`rejects established ${mode} schema ${version} untouched`, (t) => {
  const root = fixture(t);
  legacy(root);
  const path = graphDbPath(root);
  if (version === 1) publishStructuralGraph(root, () => fixtureInput());
  const db = new DatabaseSync(path);
  if (version === 1) db.exec('PRAGMA journal_mode=DELETE');
  else db.exec(`PRAGMA journal_mode=${mode}; CREATE TABLE meta(key TEXT PRIMARY KEY,value TEXT);
    INSERT INTO meta VALUES ('app_id','dotdotgod-graph'),('schema_version','${version}'),('cache_version','16'),('instance','existing');
    CREATE TABLE structural_files(old_field TEXT);`);
  db.close();
  const before = snapshot(root);
  const obsolete = readStructuralGraph(root);
  assert.equal(obsolete.state, version === 1 ? 'unavailable' : 'schema-mismatch');
  assert.deepEqual(snapshot(root), before);
  for (const attempt of [() => publishStructuralGraph(root, () => assert.fail('incompatible cache reached caller'), { base: obsolete.base }),
    () => readFreshIndex(root), () => writeIndex(root)]) {
    assert.throws(attempt, { code: 'GRAPH_DB_INCOMPATIBLE' });
    assert.deepEqual(snapshot(root), before);
  }
});

for (const [kind, code] of [['unknown', 'UNRECOGNIZED'], ['corrupt', 'CORRUPT'], ['partial', 'CORRUPT']]) test(`${kind} database never replaced or hidden by legacy`, (t) => {
  const root = fixture(t);
  legacy(root);
  const path = graphDbPath(root);
  writeFileSync(`${path}.backup`, 'must survive');
  if (kind === 'corrupt') writeFileSync(path, 'not a database');
  else if (kind === 'unknown') {
    const db = new DatabaseSync(path);
    db.exec('CREATE TABLE user_data(secret TEXT); INSERT INTO user_data VALUES (\'kept\')');
    db.close();
  } else {
    publishStructuralGraph(root, () => fixtureInput());
    const db = new DatabaseSync(path);
    db.exec('DROP TABLE graph_edges');
    db.close();
  }
  const before = snapshot(root);
  const status = readStructuralGraph(root);
  assert.equal(status.error.code, `GRAPH_DB_${code}`);
  assert.equal(getStatus(root).reason, status.state);
  assert.throws(() => readIndex(root), { code: `GRAPH_DB_${code}` });
  assert.throws(() => readFreshIndex(root), { code: `GRAPH_DB_${code}` });
  assert.throws(() => writeIndex(root), { code: `GRAPH_DB_${code}` });
  assert.throws(() => publishStructuralGraph(root, () => assert.fail('invalid cache reached caller')), { code: `GRAPH_DB_${code}` });
  if (kind === 'partial') {
    // Even a stale writer must reject a malformed current graph during read-only preflight.
    assert.throws(() => publishStructuralGraph(root, () => fixtureInput(), { base: null }), { code: 'GRAPH_DB_CORRUPT' });
  }
  if (code === 'CORRUPT') assert.ok(status.error.message.includes(path) && status.error.message.includes('preserve/quarantine'));
  assert.deepEqual(snapshot(root), before);
});

for (const leaf of ['.dotdotgod', 'graph.sqlite', 'graph.sqlite-wal', 'graph.sqlite-shm', 'graph.sqlite-journal', 'graph.init.lock']) test(`refuses symlink ${leaf}`, (t) => {
  const root = fixture(t);
  const target = join(root, 'unrelated');
  if (leaf === '.dotdotgod') {
    rmSync(join(root, leaf), { recursive: true });
    mkdirSync(target);
    symlinkSync(target, join(root, leaf));
  } else {
    writeFileSync(target, 'keep');
    symlinkSync(target, join(root, '.dotdotgod', leaf));
  }
  if (leaf !== 'graph.init.lock') assert.equal(readStructuralGraph(root).state, 'unsafe');
  assert.throws(() => publishStructuralGraph(root, () => assert.fail('unsafe path reached caller')));
  if (leaf === '.dotdotgod') assert.deepEqual(readdirSync(target), []);
  else assert.equal(readFileSync(target, 'utf8'), 'keep');
});

for (const suffix of ['-wal', '-shm', '-journal']) test(`orphan graph ${suffix} is preserved without creating a database`, (t) => {
  const root = fixture(t);
  const sidecar = graphDbPath(root) + suffix;
  writeFileSync(sidecar, 'preserve');
  const before = snapshot(root);
  assert.throws(() => publishStructuralGraph(root, () => assert.fail('orphan reached caller')), { code: 'GRAPH_DB_SIDECARS' });
  assert.deepEqual(snapshot(root), before);
  rmSync(sidecar);

  // The input callback can race with a sidecar appearing after the init lock is taken.
  assert.throws(() => publishStructuralGraph(root, () => {
    writeFileSync(sidecar, 'late orphan');
    return fixtureInput();
  }), { code: 'GRAPH_DB_SIDECARS' });
  assert.equal(readFileSync(sidecar, 'utf8'), 'late orphan');
  assert.deepEqual(readdirSync(dirname(sidecar)), ['graph.sqlite' + suffix]);
});

test('incomplete WAL and rollback journal are unavailable and never repaired', (t) => {
  const root = fixture(t);
  const path = graphDbPath(root);
  publishStructuralGraph(root, () => fixtureInput());
  for (const sidecar of [`${path}-wal`, `${path}-journal`]) {
    writeFileSync(sidecar, 'preserve');
    const before = snapshot(root);
    const read = readStructuralGraph(root);
    assert.equal(read.state, 'unavailable');
    assert.equal(read.error.code, 'GRAPH_DB_SIDECARS');
    assert.throws(() => publishStructuralGraph(root, () => fixtureInput()), { code: 'GRAPH_DB_SIDECARS' });
    assert.deepEqual(snapshot(root), before);
    rmSync(sidecar);
  }
});
