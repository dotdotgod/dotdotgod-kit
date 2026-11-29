// Input: disposable pinned grammar checkouts and an unpacked Bash npm package.
// Build with tree-sitter-cli 0.25.10 and emsdk 4.0.4 (or pass --docker).
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { patchCppGrammar, patchRustGrammar, patchBashScanner, patchPowerShellGrammar } from '../packages/cli/src/symbols/grammar-patches.mjs';

const [input, ...flags] = process.argv.slice(2);
if (!input || flags.some((flag) => flag !== '--docker')) {
  throw new Error('Usage: node scripts/build-platform-parsers.mjs <unpacked-grammars-directory> [--docker]');
}
const target = resolve('packages/cli/src/symbols/parsers');
const cli = process.env.TREE_SITTER_CLI ?? 'tree-sitter';
const specs = [
  ['cpp', '12bd6f7e96080d2e70ec51d4068f2f66120dde35', 'grammar.js', patchCppGrammar],
  ['rust', '261b20226c04ef601adbdf185a800512a5f66291', 'grammar.js', patchRustGrammar],
  ['bash', '0.25.0', 'src/scanner.c', patchBashScanner],
  ['powershell', '9379c77984af1f3d3d7e3cc5e897de3496725280', 'grammar.js', patchPowerShellGrammar],
];
for (const [language, pin, path, patch] of specs) {
  const cwd = resolve(input, language);
  const { name, version } = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8'));
  const revision = language === 'bash' ? version : execFileSync('git', ['rev-parse', 'HEAD'], { cwd, encoding: 'utf8' }).trim();
  if (name !== `tree-sitter-${language}` || revision !== pin) {
    throw new Error(`Expected tree-sitter-${language} ${pin}.`);
  }
  if (language === 'cpp') {
    const base = JSON.parse(readFileSync(join(cwd, 'node_modules/tree-sitter-c/package.json'), 'utf8'));
    if (base.version !== '0.23.6') throw new Error('Expected tree-sitter-c 0.23.6.');
  }
  const file = join(cwd, path);
  writeFileSync(file, patch(readFileSync(file, 'utf8')));
  if (path === 'grammar.js') execFileSync(cli, ['generate'], { cwd, stdio: 'inherit' });
  execFileSync(cli, ['build', '--wasm', ...flags], { cwd, stdio: 'inherit' });
}
mkdirSync(target, { recursive: true });
for (const [language] of specs) {
  const wasm = `tree-sitter-${language}.wasm`;
  copyFileSync(resolve(input, language, wasm), join(target, wasm));
  copyFileSync(resolve(input, language, 'LICENSE'), join(target, `${language.toUpperCase()}_LICENSE`));
}
copyFileSync(resolve(input, 'cpp/node_modules/tree-sitter-c/LICENSE'), join(target, 'C_LICENSE'));
