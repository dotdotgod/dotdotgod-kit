import { isAbsolute, normalize } from 'node:path';

export const DEFAULT_PLAN_MODE_POLICY = { commands: [], markdown: { allow: [], deny: [] } };

export function clonePlanModePolicy(policy = DEFAULT_PLAN_MODE_POLICY) {
  return {
    commands: (policy.commands ?? []).map(({ effect, executable, args, cwd }) => ({ effect, executable, args: [...args], cwd })),
    markdown: { allow: [...(policy.markdown?.allow ?? [])], deny: [...(policy.markdown?.deny ?? [])] },
  };
}

export function normalizePlanModePolicy(raw) {
  return clonePlanModePolicy(raw);
}

export function validatePlanModePolicy(policy, { allowAbsolutePaths = false } = {}) {
  const errors = [];
  const add = (field, message) => errors.push({ field, message });
  const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const fields = (value, allowed, prefix) => {
    for (const key of Object.keys(value)) if (!allowed.includes(key)) add(`${prefix}.${key}`, 'Unsupported field.');
  };
  const canonicalPath = value => typeof value === 'string' && value.trim().length > 0
    && !/[\u0000-\u001f\u007f\\*?\[\]{}]/.test(value)
    && normalize(value) === value && (value === '/' || !value.endsWith('/'))
    && !value.split('/').some(part => part === '.' || part === '..')
    && !value.includes('//');
  if (!object(policy)) { add('planMode', 'Expected an object.'); return errors; }
  fields(policy, ['commands', 'markdown'], 'planMode');
  if (policy.commands !== undefined) {
    if (!Array.isArray(policy.commands)) add('planMode.commands', 'Expected an array of command rules.');
    else for (const [index, rule] of policy.commands.entries()) {
      const prefix = `planMode.commands[${index}]`;
      if (!object(rule)) { add(prefix, 'Expected an object.'); continue; }
      fields(rule, ['effect', 'executable', 'args', 'cwd'], prefix);
      if (!['allow', 'deny'].includes(rule.effect)) add(`${prefix}.effect`, 'Expected "allow" or "deny".');
      for (const key of ['executable', 'cwd']) {
        if (!canonicalPath(rule[key]) || !isAbsolute(rule[key])) add(`${prefix}.${key}`, 'Expected a canonical absolute path without glob syntax.');
      }
      if (!Array.isArray(rule.args) || rule.args.some(arg => typeof arg !== 'string')) add(`${prefix}.args`, 'Expected an exact array of strings.');
    }
  }
  if (policy.markdown !== undefined) {
    if (!object(policy.markdown)) add('planMode.markdown', 'Expected an object.');
    else {
      fields(policy.markdown, ['allow', 'deny'], 'planMode.markdown');
      for (const key of ['allow', 'deny']) {
        const values = policy.markdown[key];
        const prefix = `planMode.markdown.${key}`;
        if (values === undefined) continue;
        if (!Array.isArray(values)) { add(prefix, 'Expected an array of path strings.'); continue; }
        for (const [index, value] of values.entries()) {
          const path = typeof value === 'string' && value.endsWith('/**') ? value.slice(0, -3) || '/' : value;
          if (!canonicalPath(path) || /^[A-Za-z]:/.test(path) || (!allowAbsolutePaths && isAbsolute(path))) add(`${prefix}[${index}]`, 'Expected an exact path or terminal /** subtree; absolute paths are user-policy only.');
        }
      }
    }
  }
  return errors;
}
