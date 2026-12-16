// Static runtime imports only; lazy imports do not imply initialization cycles.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { posix, sep } from 'node:path';
import ts from 'typescript';

const { dirname, join } = posix;

function imports(file, source) {
  const js = file.endsWith('.ts') ? ts.transpileModule(source, {
    fileName: file, compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext, verbatimModuleSyntax: true },
  }).outputText : source;
  const paths = new Set();
  function visit(node) {
    const spec = ts.isImportDeclaration(node) || ts.isExportDeclaration(node) ? node.moduleSpecifier
      : ts.isCallExpression(node) && node.expression.text === 'require' ? node.arguments[0] : undefined;
    if (spec && ts.isStringLiteral(spec)) paths.add(spec.text);
    ts.forEachChild(node, visit);
  }
  visit(ts.createSourceFile(file, js, ts.ScriptTarget.Latest));
  return paths;
}

function cycles(graph) {
  const reachable = new Map();
  for (const file of graph.keys()) {
    const seen = new Set(graph.get(file));
    for (const dependency of seen) for (const next of graph.get(dependency)) seen.add(next);
    reachable.set(file, seen);
  }
  const groups = [];
  const grouped = new Set();
  for (const [file, seen] of reachable) {
    if (!seen.has(file) || grouped.has(file)) continue;
    const group = [...seen].filter(other => reachable.get(other).has(file)).sort();
    groups.push(group);
    for (const member of group) grouped.add(member);
  }
  return groups;
}

assert.deepEqual(cycles(new Map([['a', ['b']], ['b', ['a', 'c']], ['c', []]])), [['a', 'b']]);
assert.deepEqual([...imports('a.ts', `import type { X } from './x.ts'; export * from './b.ts'; require('./c');`)], ['./b.ts', './c']);
const roots = ['cli/src', 'cli/bin', 'pi/extensions', 'obsidian/src'];
const graph = new Map();
for (const root of roots) {
  for (const path of readdirSync(join('packages', root), { recursive: true }).sort()) {
    if (/\.(?:[cm]?js|ts)$/.test(path) && !path.endsWith('.d.ts')) graph.set(join(root, path.split(sep).join('/')), new Set());
  }
}
const cli = JSON.parse(readFileSync('packages/cli/package.json')).exports;
function cliTarget(spec) {
  const entry = cli[spec.replace('@dotdotgod/cli', '.')];
  return entry ? join('cli', entry.import ?? entry) : undefined;
}
assert.equal(cliTarget('@dotdotgod/cli/missing'), undefined);
const reverse = [];
const unresolved = [];
let edges = 0;
for (const [file, targets] of graph) {
  for (const spec of imports(file, readFileSync(join('packages', file), 'utf8'))) {
    let target;
    if (spec.startsWith('.')) target = join(dirname(file), spec);
    else if (/^@dotdotgod\/cli(?:\/|$)/.test(spec)) {
      target = cliTarget(spec);
    } else continue;
    if (target && file.endsWith('.ts') && !graph.has(target)) target = target.replace(/\.js$/, '.ts');
    if (!graph.has(target)) { unresolved.push([file, spec]); continue; }
    targets.add(target);
    if ((file.startsWith('cli/') && !target.startsWith('cli/')) ||
        (file.startsWith('cli/src/') && !/^cli\/src\/(commands|cli)\/|^cli\/src\/core\.mjs$/.test(file) && /^cli\/src\/(commands\/|core\.mjs$)/.test(target))) reverse.push([file, target]);
  }
  edges += targets.size;
}
console.log(JSON.stringify({ modules: graph.size, edges, cycles: cycles(graph), reverse, unresolved }, null, 2));
