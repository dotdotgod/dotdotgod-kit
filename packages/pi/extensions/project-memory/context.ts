import { lstatSync } from "node:fs";
import { join } from "node:path";
export { hostClassify, hostComplete, type HostCompletionRequest } from "../shared/host-complete.ts";

export const PROJECT_MEMORY_LOAD_TOOL = "project_memory_load";
export const PROJECT_MEMORY_CONTEXT_TYPE = "project-memory-context";
export const PROJECT_MEMORY_EXPLICIT_LOAD_MARKER = "[PROJECT MEMORY EXPLICIT LOAD]";

export function isInitializedProject(root: string): boolean {
	try {
		if (lstatSync(join(root, "dotdotgod.config.json"), { throwIfNoEntry: false })?.isFile()) return true;
	} catch { /* check .dotdotgod */ }
	try {
		return lstatSync(join(root, ".dotdotgod"), { throwIfNoEntry: false })?.isDirectory() === true;
	} catch { return false; }
}

export function formatProjectMemoryToolOutput(text: string, expanded: boolean, expandHint: string): string {
	if (expanded) return text;
	const lines = text.split(/\r?\n/);
	if (lines.length <= 3) return text;
	return [lines[0], lines[1], `... (${lines.length - 2} more lines, ${expandHint})`].join("\n");
}
