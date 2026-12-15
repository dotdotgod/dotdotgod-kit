import { isAbsolute, relative, resolve, sep } from "node:path";
// @ts-expect-error The CLI memory subpath exports JavaScript without declarations.
import { joinDocRoot } from "@dotdotgod/cli/memory/paths";
import { classifyEditPath, type EditPathClassification } from "../execution-evidence.ts";
import { canonicalPath } from "../policy/markdown.ts";
import { ARCHIVE_DIRECTORY, DOCUMENTATION_ROOT, PLAN_DIRECTORY } from "./paths.ts";

const controlChars = /[\x00-\x1f\x7f-\x9f]/;
function containedRelative(root: string, path: string): string | undefined {
	const rel = relative(root, path);
	return rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel) ? undefined : rel.split(sep).join("/") || ".";
}

export function normalizeRelativeCwd(cwd: string, rawCwd: string): string | undefined {
	if (controlChars.test(rawCwd)) return undefined;
	const path = rawCwd || ".";
	if (containedRelative(resolve(cwd), resolve(cwd, path)) === undefined) return undefined;
	try {
		return containedRelative(canonicalPath(cwd, "."), canonicalPath(cwd, path));
	} catch {
		return undefined;
	}
}

export function classifyEditTrackingPath(cwd: string, rawPath: string): EditPathClassification {
	const path = rawPath.replace(/^@/, "").replaceAll("\\", "/");
	const invalid = { tracked: false, invalidatesPlanChecks: false, reason: "invalid_or_outside_cwd" } as const;
	if (!path || controlChars.test(path) || /[;&|<>`$!#]/.test(path) || path.split("/").includes("..")) return invalid;
	const lexicalPath = containedRelative(resolve(cwd), resolve(cwd, path));
	const normalizedPath = normalizeRelativeCwd(cwd, path);
	if (!lexicalPath || !normalizedPath || normalizedPath === ".") return invalid;
	return classifyEditPath(lexicalPath, normalizedPath, [PLAN_DIRECTORY, ARCHIVE_DIRECTORY],
		DOCUMENTATION_ROOT ? joinDocRoot(DOCUMENTATION_ROOT, "spec/") : undefined);
}
