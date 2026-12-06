// @ts-expect-error The CLI public API exports JavaScript without declarations.
import { queryProject } from "@dotdotgod/cli";
import type { QueryRunResult } from "./prompt.ts";

export async function runSharedProjectQuery(cwd: string, focus: string, signal?: AbortSignal): Promise<QueryRunResult> {
	try {
		const data = await queryProject(cwd, focus, { limit: 30, scope: "shared", indexPolicy: "prepared-only", signal });
		return { ok: true, command: "shared project query", data };
	} catch {
		signal?.throwIfAborted();
		return { ok: false, error: "Project query is unavailable; use the documentation map and targeted reads." };
	}
}
