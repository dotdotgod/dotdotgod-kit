/** Filesystem discovery helpers for project memory loading. */

import { existsSync } from "node:fs";
import { join, posix } from "node:path";
// @ts-expect-error The CLI memory subpaths export JavaScript without declarations.
import { readMemoryConfig, resolvePlanDirectory, resolveArchiveDirectory } from "@dotdotgod/cli/memory/config";
// @ts-expect-error The CLI memory subpaths export JavaScript without declarations.
import { discoverManagedMarkdown, isSharedMemoryPath, resolveDocumentationDirectory } from "@dotdotgod/cli/memory/corpus";
// @ts-expect-error The CLI memory subpaths export JavaScript without declarations.
import { joinDocRoot, matchPathPattern, resolveContainedPath } from "@dotdotgod/cli/memory/paths";

export const MARKER_FILES = [
	"AGENTS.md",
	"CLAUDE.md",
	"CODEX.md",
	"README.md",
	"docs/README.md",
	"docs/spec/README.md",
	"docs/test/README.md",
	"docs/arch/README.md",
];

export const DEFAULT_DOCUMENTATION_SUMMARY_EXCLUDE = ["docs/plan", "docs/archive"];

export interface ProjectMemorySnapshot {
	present: string[];
	missing: string[];
	exclude?: string[];
	documentationRoot?: string;
	documentationPaths?: string[];
	primaryExists?: boolean;
	unavailable?: boolean;
	localMarkers?: ReadonlySet<string>;
}

export function estimateTextMetrics(text: string): { characters: number; words: number; approxTokens: number } {
	const trimmed = text.trim();
	return { characters: text.length, words: trimmed ? trimmed.split(/\s+/).length : 0, approxTokens: Math.ceil(text.length / 4) };
}

export function collectSnapshot(cwd: string, { includeDirectories = true }: { includeDirectories?: boolean } = {}): ProjectMemorySnapshot {
	const config = readMemoryConfig(cwd);
	const documentationRoot: string = config.documentation.root;
	const snapshot: ProjectMemorySnapshot = { present: [], missing: [], exclude: config.load.documentationSummary.exclude, documentationRoot };
	try {
		if (config.errors.length) throw new Error("Invalid documentation config");
		const primaryExists = resolveDocumentationDirectory(cwd, config.documentation.rawRoot ?? documentationRoot) !== null;
		const localMarkers = new Set<string>();
		for (const resolveDirectory of [resolvePlanDirectory, resolveArchiveDirectory]) {
			try {
				const directory = resolveDirectory(config);
				const raw = resolveDirectory(config, { raw: true });
				const target = resolveContainedPath(cwd, raw, { noSymlinks: true, mustExist: false });
				if (target.canonicalId === directory && (!target.stat || target.stat.isDirectory())) localMarkers.add(joinDocRoot(directory, "README.md"));
			} catch { /* Invalid roles never introduce marker paths. */ }
		}
		Object.defineProperties(snapshot, { primaryExists: { value: primaryExists }, localMarkers: { value: localMarkers } });
		const markers = MARKER_FILES.map(marker => marker.startsWith("docs/") ? joinDocRoot(documentationRoot, marker.slice(5)) as string : marker);
		for (const file of new Set([...markers, ...localMarkers])) {
			if (!localMarkers.has(file) && (!isSharedMemoryPath(file, config) || snapshot.exclude?.some(pattern => {
				for (let part = file; part !== "."; part = posix.dirname(part)) if (matchPathPattern(part, pattern)) return true;
				return false;
			}))) continue;
			try {
				const target = resolveContainedPath(cwd, file, { mustExist: false, noSymlinks: true });
				if (!existsSync(join(cwd, file))) snapshot.missing.push(file);
				else if (target.stat?.isFile()) snapshot.present.push(file);
			} catch { /* A marker with an unsafe origin is not part of the snapshot. */ }
		}
		if (!includeDirectories) return snapshot;
		const files = Array.from(discoverManagedMarkdown(cwd, config, { includeLocal: false, exclude: snapshot.exclude }), (entry: { canonicalId: string }) => entry.canonicalId).sort();
		Object.defineProperty(snapshot, "documentationPaths", { value: files });
		return snapshot;
	} catch {
		return Object.defineProperty({ present: [], missing: [], exclude: [] }, "unavailable", { value: true });
	}
}
