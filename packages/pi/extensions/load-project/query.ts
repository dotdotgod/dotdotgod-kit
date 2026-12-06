import { spawnSync } from "node:child_process";
import { buildDotdotgodCliCandidates } from "../shared/dotdotgod-cli.ts";
// @ts-expect-error The CLI public API exports JavaScript without declarations.
import { queryProject } from "@dotdotgod/cli";
import type { QueryRunResult } from "./prompt.ts";

// Only surface the CLI's supported error field, never arbitrary stdout or JSON dumps.
export function queryFailureDetail(result: { error?: { message: string }; stdout: string; stderr: string; status: number | null }): string {
	let detail = result.error?.message;
	if (!detail && result.stdout.length <= 64 * 1024) {
		try {
			const payload: unknown = JSON.parse(result.stdout);
			if (payload && typeof payload === "object" && "ok" in payload && payload.ok === false &&
				"error" in payload && typeof payload.error === "string" && payload.error.trim()) detail = payload.error.trim();
		} catch { /* Non-JSON failures use stderr or exit status below. */ }
	}
	detail ??= result.stderr.trim() || `exit ${String(result.status)}`;
	return detail.length > 1000 ? `${detail.slice(0, 1000)}…` : detail;
}

export async function runSharedProjectQuery(cwd: string, focus: string, signal?: AbortSignal): Promise<QueryRunResult> {
	try {
		const data = await queryProject(cwd, focus, { limit: 30, scope: "shared", indexPolicy: "prepared-only", signal });
		return { ok: true, command: "shared project query", data };
	} catch {
		signal?.throwIfAborted();
		return { ok: false, error: "Project query is unavailable; use the documentation map and targeted reads." };
	}
}

export function runDotdotgodQuery(cwd: string, query: string): QueryRunResult {
	const errors: string[] = [];
	for (const candidate of buildDotdotgodCliCandidates(cwd, ["query", cwd, "--limit", "30", "--prepared-only", "--json", "--", query])) {
		const result = spawnSync(candidate.command, candidate.args, { cwd, encoding: "utf8", timeout: 120_000, maxBuffer: 10 * 1024 * 1024 });
		if (result.status === 0) {
			try {
				const data = JSON.parse(result.stdout) as NonNullable<QueryRunResult["data"]>;
				return { ok: true, command: candidate.label, data };
			} catch (error) {
				errors.push(`${candidate.label}: invalid JSON (${error instanceof Error ? error.message : String(error)})`);
			}
		} else {
			const detail = queryFailureDetail(result);
			errors.push(`${candidate.label}: ${detail}`);
		}
	}
	return { ok: false, error: errors.join("; ") || "dotdotgod query failed" };
}
