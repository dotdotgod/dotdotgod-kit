import { homedir } from 'node:os';
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { isLocalSession } from './location.mjs';

const start = 'You are in Plan mode. Discuss the plan with the user directly in the conversation. Do not create or update plan files unless the user explicitly asks you to; when they do, write them only in:\n';
const end = '\nYou remain in Plan mode until the user switches agents. If the user asks you to implement changes, do not do so. Tell them they need to switch agents.';
const mutationRestriction = '\n\nDo not modify any other files or ask a subagent to do so.\n';

export function planGuidance({ base, plan, archive }) {
  return `You are in Plan mode. Discuss the plan with the user and automatically save a concrete implementation plan, without waiting for a separate file-save request, to:\n${join(base, plan, '<task-slug>/README.md')}\nUse a kebab-case task directory and English Markdown. Reuse and update the same task plan as decisions change; do not overwrite an unrelated task. Include scope, executable steps, verification and unresolved decisions. Save drafts with unresolved questions; initial clarification and explanation-only conversations need no file. Saving is not execution approval. Do not modify any other files or ask a subagent to do so. Remain in Plan mode until the user switches agents. If asked to implement, tell the user to switch agents first. Move a completed task to ${archive}/plan/<task-slug>/ only after implementation and verification, outside Plan mode. If saving is denied, report that it was not saved.`;
}

export function rewritePlanReminder(text, routes) {
  const marker = text.indexOf(start);
  if (marker < 0) return { text, replaced: false };
  const finish = text.indexOf(end, marker + start.length);
  if (finish < 0) return { text, replaced: false };
  const section = text.slice(marker + start.length, finish);
  const path = section.endsWith(mutationRestriction) ? section.slice(0, -mutationRestriction.length) : section;
  if (!path.endsWith('/.opencode/plan') || path.includes('\n')) return { text, replaced: false };
  return { text: text.slice(0, marker) + planGuidance(routes) + text.slice(finish + end.length), replaced: true };
}

// Replace the shipped exception in place, not at the end of the rules array.
// Later user/global/agent deny rules must continue to win.
export function redirectPlanPermissions(agent, routes, home = homedir()) {
  if (!routes || !Array.isArray(agent.permissions)) return false;
  const { base, plan } = routes;
  const rules = agent.permissions;
  const index = rules.findIndex((rule, i) => rule.action === 'edit' && rule.effect === 'allow' &&
    rule.resource === join(home, '.opencode/plan/*') && rules[i - 1]?.action === 'edit' &&
    rules[i - 1]?.resource === '*' && rules[i - 1]?.effect === 'deny');
  if (index < 0) return false;
  rules.splice(index, 1, { action: 'edit', resource: join(base, plan, '*'), effect: 'allow' },
    { action: 'edit', resource: `${plan}/*`, effect: 'allow' });
  return true;
}

export async function registerPlan(ctx, root, planRoutes) {
  // Relative permission patterns are safe only for sessions based at this workspace.
  const supported = ctx.app.version.replace(/^v/, '') === '2.1.2';
  const routes = supported ? planRoutes?.(root) : null;
  let redirected = false;
  if (routes && routes.base === realpathSync.native(ctx.location.directory)) await ctx.agent.transform(editor => {
    redirected = false;
    editor.update('plan', agent => { redirected = redirectPlanPermissions(agent, routes); });
  });
  await ctx.session.hook('context', async event => {
    if (event.agent !== 'plan' || !await isLocalSession(ctx, event.sessionID)) return;
    let replaced = false;
    if (redirected) {
      for (const message of event.messages) {
        if (message.role !== 'user') continue;
        if (typeof message.content === 'string') {
          const result = rewritePlanReminder(message.content, routes);
          message.content = result.text; replaced ||= result.replaced;
        } else if (Array.isArray(message.content)) {
          for (const part of message.content) if (part.type === 'text') {
            const result = rewritePlanReminder(part.text, routes);
            part.text = result.text; replaced ||= result.replaced;
          }
        }
      }
    }
    if (replaced) event.system.push({ type: 'text', text: planGuidance(routes) });
    else event.system.push({ type: 'text', text: '[DOTDOTGOD PLAN COMPATIBILITY] Automatic project-plan saving is unavailable for this OpenCode version, reminder, permission layout or project configuration. Tell the user; retain native Plan restrictions and do not claim a plan was saved.' });
  });
}
