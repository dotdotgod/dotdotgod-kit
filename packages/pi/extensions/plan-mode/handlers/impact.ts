import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { ImpactState, impactReminder } from "@dotdotgod/cli/impact";
import { normalizeImpactPath, shouldTrackImpactPath } from "../impact.ts";
import { collectGitChangedPaths } from "../runtime/dotdotgod-cli.ts";

const impactState = (ctx: ExtensionContext) => new ImpactState(ctx.cwd, ctx.sessionManager.getSessionId());

export function updateImpactStatus(ctx: ExtensionContext): void {
  // Clear any legacy display, including after session restoration.
  ctx.ui.setStatus("impact-check", undefined);
  ctx.ui.setWidget("impact-check", undefined);
}

export function trackPendingImpact(
  ctx: ExtensionContext,
  path: string,
): void {
  const normalized = normalizeImpactPath(ctx.cwd, path);
  if (!normalized || !shouldTrackImpactPath(normalized)) return;
  impactState(ctx).mark([path]);
  updateImpactStatus(ctx);
}

export function buildPendingImpactReminder(ctx: ExtensionContext): string | undefined {
  return impactReminder(impactState(ctx).status());
}

export function registerImpactCommand(pi: ExtensionAPI): void {
  pi.registerCommand("impact-check", {
    description: "Run dotdotgod graph impact for pending and git-changed files",
    handler: async (_args, ctx) => {
      const paths = [...new Set([...impactState(ctx).snapshot().map(item => item.path), ...collectGitChangedPaths(ctx.cwd)])];
      if (paths.length === 0) {
        ctx.ui.notify(
          "No source/config files need dotdotgod impact checks.",
          "info",
        );
        return;
      }
      pi.sendUserMessage(`Run the project_impact tool from the dotdotgod_context MCP server for these paths in batches of at most 20, inspect success and related evidence, and report any pending paths. Do not clear pending state on failure. Paths: ${JSON.stringify(paths)}`, { deliverAs: "followUp" });
    },
  });
}
