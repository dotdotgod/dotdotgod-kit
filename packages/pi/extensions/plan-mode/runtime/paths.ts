import { existsSync } from "node:fs";
import { resolve } from "node:path";
// @ts-expect-error The CLI memory subpaths export JavaScript without declarations.
import { readMemoryConfig, resolvePlanDirectory, resolveArchiveDirectory } from "@dotdotgod/cli/memory/config";
// @ts-expect-error The CLI memory subpaths export JavaScript without declarations.
import { joinDocRoot, normalizeDocumentationRoot, resolveContainedPath } from "@dotdotgod/cli/memory/paths";
import { planWriteTarget } from "../policy/markdown.ts";

export let DOCUMENTATION_ROOT = "docs";
export let PLAN_DIRECTORY = "docs/plan";
export let ARCHIVE_DIRECTORY = "docs/archive";

export function configureDocumentationPaths(documentationRoot = "docs", planDirectory?: string, archiveDirectory?: string): void {
	DOCUMENTATION_ROOT = normalizeDocumentationRoot(documentationRoot) ?? "";
	PLAN_DIRECTORY = planDirectory ?? (DOCUMENTATION_ROOT && joinDocRoot(DOCUMENTATION_ROOT, "plan"));
	ARCHIVE_DIRECTORY = archiveDirectory ?? (DOCUMENTATION_ROOT && joinDocRoot(DOCUMENTATION_ROOT, "archive"));
}

export function readPlanRoutes(cwd: string): { documentationRoot: string; planDirectory: string; archiveDirectory: string } {
	try {
		const config = readMemoryConfig(cwd);
		const { root, rawRoot } = config.documentation;
		const check = (raw: string, canonical: string, allowRoot = false): void => {
			for (const path of new Set([raw, canonical])) {
				const target = resolveContainedPath(cwd, path, { allowRoot, mustExist: false, noSymlinks: true });
				if (target.canonicalId !== canonical || (target.stat && !target.stat.isDirectory())
					|| /[\u00a0\u2000-\u200a\u2028\u2029\u202f\u205f\u3000`]/.test(path)
					|| path.split("/").some(part => part.toLowerCase() === ".pi")) throw new Error("Unsafe documentation route");
			}
		};
		const planDirectory = resolvePlanDirectory(config);
		const archiveDirectory = resolveArchiveDirectory(config);
		check(rawRoot ?? root, root, true);
		check(resolvePlanDirectory(config, { raw: true }), planDirectory);
		check(resolveArchiveDirectory(config, { raw: true }), archiveDirectory);
		if ([planDirectory, archiveDirectory].some((dir, i, dirs) => dir === dirs[1 - i] || dir.startsWith(`${dirs[1 - i]}/`))) throw new Error("Overlapping plan and archive routes");
		return { documentationRoot: root, planDirectory, archiveDirectory };
	} catch {
		return { documentationRoot: "", planDirectory: "", archiveDirectory: "" };
	}
}

export function isActivePlanPath(path: string): boolean {
	return Boolean(PLAN_DIRECTORY && portableToolPath(path).startsWith(`${PLAN_DIRECTORY}/`));
}

export function isArchivePath(path: string): boolean {
	return Boolean(ARCHIVE_DIRECTORY && portableToolPath(path).startsWith(`${ARCHIVE_DIRECTORY}/`));
}

function portableToolPath(path: string): string {
	return normalizeToolPath(path).replaceAll("\\", "/").replace(/^\.\//, "");
}

export function normalizeToolPath(path: string): string {
	return path.replace(/^@/, "");
}

export function isActivePlanMarkdownPath(cwd: string, path: string): boolean {
	try { return Boolean(planWriteTarget(cwd, path, PLAN_DIRECTORY)); }
	catch { return false; }
}

export function planPathExists(cwd: string, path: string): boolean {
	return existsSync(resolve(cwd, path));
}

export function getToolPath(input: unknown): string | undefined {
	if (!input || typeof input !== "object") return undefined;
	const path = (input as { path?: unknown }).path;
	return typeof path === "string" ? path : undefined;
}
