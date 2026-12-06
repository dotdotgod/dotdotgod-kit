// @ts-expect-error The CLI public API exports JavaScript without declarations.
import { buildDocumentationMap } from "@dotdotgod/cli";

export interface DocumentationMapData {
	ok: true;
	root: string;
	documentationRoot: string;
	depth: number;
	exclude: string[];
	paths: string[];
	tree: string;
}

export interface DocumentationMapRunResult {
	ok: boolean;
	command?: string;
	error?: string;
	data?: DocumentationMapData;
}

export function runSharedDocumentationMap(cwd: string, depth: number): DocumentationMapRunResult {
	const result = buildDocumentationMap(cwd, { depth, includeLocal: false });
	return result.ok ? { ok: true, command: "shared documentation map", data: result } : { ok: false, error: "Configured documentation map is unavailable." };
}
