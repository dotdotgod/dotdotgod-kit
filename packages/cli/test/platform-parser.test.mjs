import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { EXTRACTOR_ID, languageForPath } from '../src/symbols/languages.mjs';
import { extractSymbols } from '../src/symbols/parser.mjs';
import { outlinePath, OUTLINE_SCHEMA, readLegacyOutlines } from '../src/symbols/store.mjs';

const cases = [
  {
    path: 'fixture.cpp', name: 'Install',
    signature: '__declspec(dllexport) UINT WINAPI Install(int session)',
    source: 'extern "C" __declspec(dllexport) UINT WINAPI Install(int session) {\n  return session;\n}',
    invalid: 'extern "C" UINT WINAPI Bad(int session) { return +; }',
  },
  {
    path: 'fixture.rs', name: 'launch', signature: 'fn launch(value: Request)',
    source: `fn launch(value: Request) {
    let Request {
        #[cfg(target_os = "macos")]
        #[allow(unused_variables)]
        socket: local_socket,
        #[cfg(unix)] mode,
        ..
    } = value;
}`,
    invalid: 'fn invalid(value: Request) { let Request { #[cfg(unix)] mode: } = value; }',
  },
  {
    path: 'fixture.sh', name: 'trim_suffix', signature: 'trim_suffix()',
    source: [
      'trim_suffix() {',
      '    name=${name#*\\[}',
      '    name=${name%\\]}',
      '    name=${name%[abc]}',
      '    case "$name" in',
      '        libc.so.6) : ;;',
      '    esac',
      '}',
    ].join('\n'),
    invalid: 'missing() { name=${name%\\]; }',
  },
  {
    path: 'fixture.ps1', name: 'Install-Tools', signature: 'function Install-Tools {',
    source: `function Install-Tools {
    New-Item -ItemType Directory -Path source, deps | Out-Null
    Add-Type -AssemblyName System.Security.Cryptography.Pkcs, System.Formats.Asn1
    Add-Type -Path (Join-Path $env:TEMP 'test.cs')
}`,
    invalid: 'function Bad { New-Item -Path source,,deps }',
  },
];

for (const { path, name, signature, source, invalid } of cases) {
  const language = languageForPath(path);
  test(`${language} grammar preserves names and ranges without hiding nearby errors`, async () => {
    const outline = await extractSymbols(path, source, language);
    assert.equal(outline.status, 'parsed');
    assert.equal(outline.symbols.length, 1);
    const [symbol] = outline.symbols;
    assert.equal(symbol.name, name);
    assert.equal(symbol.signature, signature);
    const endLine = source.split('\n').length;
    assert.deepEqual([symbol.startLine, symbol.declarationStartLine, symbol.endLine], [1, 1, endLine]);
    assert.equal(symbol.declarationStartOffset, source.indexOf(signature));
    assert.equal(symbol.declarationEndOffset, source.length);
    if (language === 'powershell') {
      assert.deepEqual([symbol.bodyStartLine, symbol.bodyEndLine], [2, endLine - 1]);
      assert.equal(source.slice(symbol.bodyStartOffset, symbol.bodyEndOffset), source.trim().split('\n').slice(1, -1).join('\n').trim());
    } else {
      assert.deepEqual([symbol.bodyStartLine, symbol.bodyEndLine], [1, endLine]);
      assert.equal(symbol.bodyStartOffset, source.indexOf('{'));
      assert.equal(symbol.bodyEndOffset, source.length);
    }
    assert.equal((await extractSymbols(path, invalid, language)).status, 'partial');
    const adjacent = await extractSymbols(path, `${source}\n${invalid}`, language);
    assert.equal(adjacent.status, 'partial');
    assert.deepEqual(adjacent.symbols.find((item) => item.name === name), symbol);
  });
}

test('Rust keeps the stock grammar support for raw identifiers, unsafe extern and let chains', async () => {
  const source = `unsafe extern "C" {
    fn call_host();
}
fn run(raw: Option<u32>, payload: Packet) {
    let ordinary = &raw;
    let pointer = &raw const raw;
    if let Some(value) = raw
        && let Packet { #[cfg(unix)] field: expected, .. } = payload
    {
        work(value, expected);
    }
}`;
  const outline = await extractSymbols('fixture.rs', source, 'rust');
  assert.equal(outline.status, 'parsed');
  assert.deepEqual(outline.symbols.map((symbol) => symbol.name), ['call_host', 'run']);
  const malformed = `${source}\nunsafe extern "C" { fn missing( ; }`;
  assert.equal((await extractSymbols('fixture.rs', malformed, 'rust')).status, 'partial');
});

test('legacy outlines cannot reuse records from the old parser generation', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'ddg-parser-cache-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, '.dotdotgod'));
  const record = { schema: OUTLINE_SCHEMA, extractor: EXTRACTOR_ID, files: [] };
  writeFileSync(outlinePath(root), JSON.stringify(record));
  assert.deepEqual(readLegacyOutlines(root), record);
  record.extractor = 'outline-v5:vscode-0.3.1:typescript-import-types-1:csharp-0.23.5-contextual-1';
  writeFileSync(outlinePath(root), JSON.stringify(record));
  assert.equal(readLegacyOutlines(root), null);
});
