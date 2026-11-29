// Applied to pinned tree-sitter-c-sharp 0.23.5 before parser generation.
export function patchCsharpGrammar(source) {
  const before = '    _reserved_identifier: _ => choice(\n';
  if (!source.includes(before)) throw new Error('Unsupported C# grammar source.');
  return source.replace(before, `${before}      'required',\n`);
}

// Applied to pinned tree-sitter-typescript 0.23.2 before parser generation.
export function patchTypescriptGrammar(source) {
  const replacements = [
    ['conflicts: ($, previous) => previous.concat([', 'conflicts: ($, previous) => previous.concat([\n      [$.import, $.import_type],'],
    ['primary_type: $ => choice(', 'primary_type: $ => choice(\n        $.import_type,'],
    ["      type_query: $ => prec.right(seq(\n        'typeof',\n        choice(", "      import_type: $ => prec.right('call', seq(\n        'import', '(', $.string, ')',\n        repeat(seq('.', $._type_identifier)),\n        optional($.type_arguments),\n      )),\n\n      type_query: $ => prec.right(seq(\n        'typeof',\n        choice(\n          $.import_type,"],
  ];
  for (const [before, after] of replacements) {
    if (!source.includes(before)) throw new Error('Unsupported TypeScript grammar source.');
    source = source.replace(before, after);
  }
  return source;
}

function replaceRule(source, before, after) {
  if (source.indexOf(before) < 0 || source.indexOf(before) !== source.lastIndexOf(before)) {
    throw new Error(`Expected one occurrence of ${JSON.stringify(before)} in pinned grammar source.`);
  }
  return source.replace(before, () => after);
}

// The Windows SDK spells these calling conventions as macros in declarations.
export function patchCppGrammar(source) {
  const rule = '    virtual_specifier: _ => choice(';
  return replaceRule(source, rule, `    ms_call_modifier: (_, original) => choice(original, 'WINAPI', 'APIENTRY', 'CALLBACK'),\n\n${rule}`);
}

// Rust permits outer attributes on individual fields of a struct pattern.
export function patchRustGrammar(source) {
  const pattern = '    field_pattern: $ => seq(\n';
  return replaceRule(source, pattern, `${pattern}      repeat($.attribute_item),\n`);
}

// A comma separates unquoted PowerShell command arguments; it cannot start an element.
export function patchPowerShellGrammar(source) {
  const delimiter = String.raw`\s][^\&\s\(\)\}\|;,]*/`;
  source = replaceRule(source, delimiter, delimiter.replace(']', ',]'));
  return replaceRule(source,
    'seq($.command_argument_sep, optional($.generic_token)),',
    "seq($.command_argument_sep, optional(seq($.generic_token, repeat(seq(',', $.generic_token))))),");
}

// Escaped square brackets are literal in Bash's generic pattern scanner.
export function patchBashScanner(source) {
  const original = source.match(/\nregex:\n[\s\S]*?(?=\nextglob_pattern:\n)/)?.[0];
  if (!original) throw new Error('Expected the regex scanner in pinned Bash source.');
  let regex = replaceRule(original,
    "case '\\\\':\n                        state.last_was_escape = true;",
    "case '\\\\':\n                        state.last_was_escape = !valid_symbols[REGEX] || !state.last_was_escape;");
  regex = replaceRule(regex,
    "case '[':\n                        state.bracket_depth++;",
    "case '[':\n                        if (!valid_symbols[REGEX] || !state.last_was_escape) {\n                            state.bracket_depth++;\n                        }");
  regex = replaceRule(regex,
    "case ']':\n                        if (state.bracket_depth == 0) {\n                            state.done = true;\n                        }\n                        state.bracket_depth--;",
    "case ']':\n                        if (!valid_symbols[REGEX] || !state.last_was_escape) {\n                            if (state.bracket_depth == 0) {\n                                state.done = true;\n                            } else {\n                                state.bracket_depth--;\n                            }\n                        }");
  return replaceRule(source, original, regex);
}
