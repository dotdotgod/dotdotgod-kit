import { scanMarkdownLines } from "./todos.ts";

export interface PlanEvidenceRow {
	readonly id: string;
	readonly verdict: "confirmed" | "ruled_out" | "unverified";
	readonly claim: string;
	readonly source?: string;
	readonly gap?: string;
	readonly affects: string;
}

export interface PlanEvidenceSummary {
	readonly present: boolean;
	readonly rows: readonly PlanEvidenceRow[];
	readonly unverifiedCount: number;
	readonly unparsedCount: number;
}

const evidenceHeading = /^#{2,6}\s+Evidence\s*$/i;
const fieldNames = new Set(["source", "gap", "affects", "next", "note", "recheck"]);

function parseRow(text: string): PlanEvidenceRow | undefined {
	// Validate before trimming so whitespace controls cannot disappear from a row.
	if (/[\x00-\x1f\x7f-\x9f]/.test(text)) return undefined;
	const [head = "", ...segments] = text.split("|");
	const match = head.match(/^\s*(E[A-Za-z0-9_-]+)\s+\[([^\]]+)\]\s+(.+?)\s*$/i);
	if (!match?.[1] || !match[2] || !match[3]?.trim()) return undefined;
	const [, id, token, claim] = match;
	const label = token.toLowerCase();
	const verdict = label === "confirmed" ? "confirmed"
		: /^ruled[ _-]out$/.test(label) ? "ruled_out"
			: /^unverified(?:[,:;]? blocking)?$/.test(label) ? "unverified" : undefined;
	if (!verdict) return undefined;

	const fields = new Map<string, string>();
	for (const segment of segments) {
		const field = segment.trim().match(/^([A-Za-z][A-Za-z\s-]*):\s*(.*)$/);
		const key = field?.[1]?.trim().toLowerCase();
		const value = field?.[2]?.trim();
		if (!key || !fieldNames.has(key) || fields.has(key) || !value) return undefined;
		fields.set(key, value);
	}
	const affects = fields.get("affects");
	const source = fields.get("source");
	const gap = fields.get("gap");
	if (!affects || (verdict === "unverified" ? !gap : !source)) return undefined;
	return { id, verdict, claim: claim.trim(), affects, ...(source && { source }), ...(gap && { gap }) };
}

export function extractPlanEvidence(markdown: string): PlanEvidenceSummary {
	const rows: PlanEvidenceRow[] = [];
	const ids = new Set<string>();
	let present = false;
	let unverifiedCount = 0;
	let unparsedCount = 0;
	for (const { kind, line } of scanMarkdownLines(markdown)) {
		if (kind !== "text") continue;
		if (!present) {
			present = evidenceHeading.test(line);
			continue;
		}
		if (/^#{1,6}\s+/.test(line) || rows.length === 50) break;
		const bullet = line.match(/^\s*[-+*](?=\s|$)([\s\S]*)$/);
		if (!bullet) continue;
		const row = parseRow(bullet[1]!);
		if (!row || ids.has(row.id.toLowerCase())) {
			unparsedCount++;
			continue;
		}
		ids.add(row.id.toLowerCase());
		rows.push(row);
		if (row.verdict === "unverified") unverifiedCount++;
	}
	return { present, rows, unverifiedCount, unparsedCount };
}

export function formatPlanEvidenceCount({ rows, unverifiedCount }: PlanEvidenceSummary): string {
	return `${rows.length} evidence${unverifiedCount ? ` (${unverifiedCount} unverified)` : ""}`;
}

const verdictOrder = { unverified: 0, ruled_out: 1, confirmed: 2 } as const;

function shorten(text: string, limit: number): string {
	if (text.length <= limit) return text;
	return `${text.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/, "").trimEnd()}…`;
}

function escapeMarkdown(text: string): string {
	// Backslash-open brackets and parentheses are LaTeX delimiters in Pi Markdown.
	return text.replace(/[\\`*_{}\])<>#+\-.!|&~$]/g, "\\$&");
}

function evidenceLine(row: PlanEvidenceRow, fallback: boolean): string {
	const label = { confirmed: "Confirmed", ruled_out: "Ruled out", unverified: "Unverified" }[row.verdict];
	const field = row.verdict === "unverified" ? "gap" : "source";
	const detail = (field === "gap" ? row.gap : row.source) ?? "";
	// Keep all three fields visible even when the claim or locator is long.
	const id = shorten(row.id, fallback ? 12 : 28);
	const claim = shorten(row.claim, fallback ? 23 : 90);
	const value = shorten(detail, fallback ? 23 : 90);
	const affects = shorten(row.affects, fallback ? 16 : 60);
	const display = fallback ? (text: string) => text : escapeMarkdown;
	const line = `${display(id)} [${label}] ${display(claim)} — ${field}: ${display(value)} (affects: ${display(affects)})`;
	return fallback ? line : `- ${line}`;
}

export function formatPlanEvidenceSummary(evidence: PlanEvidenceSummary, view: "tui" | "fallback"): string {
	if (!evidence.rows.length) return "";
	const fallback = view === "fallback";
	const sorted = [...evidence.rows].sort((a, b) => verdictOrder[a.verdict] - verdictOrder[b.verdict]);
	const shown = sorted.slice(0, fallback ? 4 : 6);
	const lines = shown.map(row => evidenceLine(row, fallback));
	if (shown.length < sorted.length) {
		const overflow = `... and ${sorted.length - shown.length} more evidence rows in ## Evidence ...`;
		lines.push(`${fallback ? "" : "\n> "}${overflow}`);
	}
	if (fallback) return lines.join("\n");
	const heading = evidence.unverifiedCount ? "Evidence Summary (Unverified assumptions present)" : "Evidence Summary";
	return `## ${heading}\n\n${lines.join("\n")}`;
}
