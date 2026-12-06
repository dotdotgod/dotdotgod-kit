import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { isAbsolute, join, resolve, sep } from 'node:path';
import { resolveDecisionProfile } from '../decision/config.mjs';
import { evaluateLoadDecision, formatDecisionError, formatDecisionInjection } from './decision.mjs';
import {
  extractHookSessionId, findInitializedRoot, hasFailedToolResult, isDotdotgodMcpTool,
  isInitializedProject, parseHookInput, readArtifactBounded, runHookSafely, selectWorkspaceForPath,
} from './hook-state.mjs';
import { ImpactState, impactReminder } from './impact-state.mjs';
import { isPlanImpactPath, resolveImpactRoutes } from './impact-path.mjs';
import { resolveContainedPath } from '../memory/paths.mjs';

const EDIT_TOOLS = new Set(['write_file', 'edit_file', 'write_to_file', 'replace_file_content', 'multi_replace_file_content']);
const MCP_SERVERS = new Set(['dotdotgod_context', 'dotdotgod-context']);
const MCP_PREFIXES = ['mcp__dotdotgod_context__', 'dotdotgod_context__', 'mcp__dotdotgod-context__'];

function planSyncReminder(planDir) {
  return `[DOTDOTGOD PLAN SYNC — ADVISORY]\nObserved an updated Antigravity native plan artifact (implementation_plan.md).\nWhen workspace write permissions allow, save this concrete plan to\n${planDir}/<task-slug>/README.md and update ${planDir}/README.md using native file\nwrite tools (never via MCP execution or hooks). If writes are restricted or denied, keep\nthe native artifact and save after switching to a write-permitted mode.`;
}

function initializedWorkspaces(input) {
  if (Array.isArray(input?.workspacePaths) && input.workspacePaths.length > 0) {
    const out = new Set();
    for (const entry of input.workspacePaths) {
      if (typeof entry === 'string' && entry.trim() && isInitializedProject(entry)) out.add(resolve(entry));
    }
    return [...out];
  }
  const root = findInitializedRoot(input?.cwd);
  return root ? [root] : [];
}

function activeWorkspace(workspaces, cwd) {
  return selectWorkspaceForPath(workspaces, cwd) ?? (workspaces.length === 1 ? workspaces[0] : null);
}

function resolveTarget(raw, input) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  if (isAbsolute(raw)) return raw;
  if (typeof input?.cwd === 'string' && input.cwd.trim()) return `${resolve(input.cwd)}${sep}${raw}`;
  if (Array.isArray(input?.workspacePaths) && input.workspacePaths.length === 1 && typeof input.workspacePaths[0] === 'string' && input.workspacePaths[0].trim()) {
    return `${resolve(input.workspacePaths[0])}${sep}${raw}`;
  }
  return null;
}

function isPlanArtifactTarget(artifactDir, resolvedTarget) {
  if (typeof artifactDir !== 'string' || !artifactDir.trim()) return false;
  try {
    const target = resolveContainedPath(artifactDir, resolvedTarget, { allowAbsolute: true, noSymlinks: true });
    return target.realTarget === join(realpathSync(artifactDir), 'implementation_plan.md');
  } catch { return false; }
}

function extractImpactCall(name, args) {
  if (name === 'call_mcp_tool') {
    if (!MCP_SERVERS.has(args.ServerName) || args.ToolName !== 'project_impact') return null;
    const mcpArgs = args.Arguments && typeof args.Arguments === 'object' ? args.Arguments : {};
    return { paths: mcpArgs.paths, root: mcpArgs.root };
  }
  return isDotdotgodMcpTool(name, 'project_impact', MCP_PREFIXES) ? { paths: args.paths, root: args.root } : null;
}

function extractLoadCall(name, args) {
  if (name === 'call_mcp_tool') {
    if (!MCP_SERVERS.has(args.ServerName) || args.ToolName !== 'project_load') return null;
    return { root: args.Arguments?.root };
  }
  return isDotdotgodMcpTool(name, 'project_load', MCP_PREFIXES) ? { root: args.root } : null;
}

function handlePostToolUse(input, sessionId) {
  if (hasFailedToolResult(input)) return {};
  const call = input?.toolCall && typeof input.toolCall === 'object' ? input.toolCall : {};
  const name = typeof call.name === 'string' ? call.name : '';
  const args = call.args && typeof call.args === 'object' ? call.args : {};

  const impactCall = extractImpactCall(name, args);
  if (impactCall) {
    const paths = Array.isArray(impactCall.paths) ? impactCall.paths.filter((p) => typeof p === 'string' && p.trim()) : [];
    const workspaces = paths.length ? initializedWorkspaces(input) : [];
    const matched = typeof impactCall.root === 'string' && impactCall.root.trim() ? selectWorkspaceForPath(workspaces, impactCall.root) : null;
    if (matched) {
      const reviewRoot = resolve(impactCall.root);
      new ImpactState(matched, sessionId).clearPaths(paths.map(p => isAbsolute(p) ? p : `${reviewRoot}${sep}${p}`));
    } else if (!impactCall.root) {
      for (const ws of workspaces) new ImpactState(ws, sessionId).clearPaths(paths);
    }
    return {};
  }

  const loadCall = extractLoadCall(name, args);
  if (loadCall) {
    const workspaces = initializedWorkspaces(input);
    const active = activeWorkspace(workspaces, input.cwd);
    const response = input.tool_response ?? input.toolResponse ?? input.tool_result ?? input.toolResult ?? input.result;
    const root = response?.structuredContent?.root ?? response?.root ?? loadCall.root;
    let ws = active;
    if (typeof root === 'string' && root.trim()) {
      const target = isAbsolute(root) ? root : active && resolve(active, root);
      ws = selectWorkspaceForPath(workspaces, target);
    }
    if (ws) new ImpactState(ws, sessionId).markLoaded();
    return {};
  }

  if (!EDIT_TOOLS.has(name)) return {};
  const resolvedTarget = resolveTarget(args.TargetFile ?? args.Path ?? args.path, input);
  if (!resolvedTarget) return {};

  if (isPlanArtifactTarget(input.artifactDirectoryPath, resolvedTarget)) {
    const content = readArtifactBounded(input.artifactDirectoryPath, 'implementation_plan.md');
    if (content) {
      const hash = createHash('sha256').update(content).digest('hex');
      for (const ws of initializedWorkspaces(input)) new ImpactState(ws, sessionId).recordPlanNotice(hash);
    }
    return {};
  }

  const hasList = Array.isArray(input.workspacePaths) && input.workspacePaths.length > 0;
  const ws = hasList ? selectWorkspaceForPath(input.workspacePaths, resolvedTarget) : findInitializedRoot(input.cwd);
  if (!ws || !isInitializedProject(ws)) return {};
  const state = new ImpactState(ws, sessionId);
  if (isPlanImpactPath(ws, resolvedTarget, resolveImpactRoutes(ws))) state.clearPlanNotice();
  else state.mark([resolvedTarget]);
  return {};
}

async function loadDecisionMessage(input, root, sessionId) {
  const { profile } = resolveDecisionProfile(root);
  if (!profile) {
    process.stderr.write(`${formatDecisionError('config_invalid')}\n`);
    return;
  }
  if (profile.mode === 'advisory' || profile.mode === 'manual') return;

  const rawPrompt = typeof input.lastUserInput === 'string' ? input.lastUserInput : '';
  if (profile.mode === 'model' && !rawPrompt.trim()) return;
  const outcome = await evaluateLoadDecision({ root, rawPrompt, sessionId, budgetMs: input.__testBudgetMs ?? 22_000 });
  if (outcome.errorCode) process.stderr.write(`${formatDecisionError(outcome.errorCode)}\n`);
  if (outcome.kind === 'advice' || outcome.kind === 'prefetch') return formatDecisionInjection(outcome, { maxBytes: 6144 });
}

async function handlePreInvocation(input, sessionId) {
  const injectSteps = [];
  const workspaces = initializedWorkspaces(input);
  for (const ws of workspaces) {
    const state = new ImpactState(ws, sessionId);
    const claimed = state.claimUnnotified();
    if (claimed.count > 0) injectSteps.push({ systemMessage: { systemMessage: impactReminder(claimed) } });
    const routes = resolveImpactRoutes(ws);
    if (routes && state.claimPlanNotice()) injectSteps.push({ systemMessage: { systemMessage: planSyncReminder(routes.plan[0]) } });
  }
  const root = activeWorkspace(workspaces, input.cwd);
  const message = root ? await loadDecisionMessage(input, root, sessionId) : undefined;
  if (message) injectSteps.push({ systemMessage: { systemMessage: message } });
  return injectSteps.length ? { injectSteps } : {};
}

export async function runAntigravityHook(event, rawInput) {
  const input = rawInput === undefined ? parseHookInput() : (typeof rawInput === 'string' ? parseHookInput(rawInput) : rawInput);
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('Hook stdin must be a JSON object.');
  const sessionId = extractHookSessionId(input);
  if (!sessionId) return {};
  if (event === 'posttooluse') return handlePostToolUse(input, sessionId);
  if (event === 'preinvocation') return handlePreInvocation(input, sessionId);
  return {};
}

export function hookMain(event) {
  return runHookSafely(() => runAntigravityHook(event));
}
