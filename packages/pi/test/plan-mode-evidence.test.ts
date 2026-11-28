import assert from "node:assert/strict";
import { test } from "node:test";
import { extractPlanVerificationContract } from "../extensions/plan-mode/execution-evidence.ts";
import { extractPlanEvidence, formatPlanEvidenceCount, formatPlanEvidenceSummary } from "../extensions/plan-mode/plan-evidence.ts";
import { extractTodoItems } from "../extensions/plan-mode/todos.ts";

const section = "## Evidence\n";
const confirmed = "- E1 [Confirmed] Same path | source: abc:src/file.ts:symbol | affects: step 1";
const unverified = "- E3 [Unverified] Width | gap: run smoke | affects: step 1";

test("absent and empty Evidence sections do not add a summary", () => {
	for (const [markdown, present] of [["## Plan:\n1. Edit source file", false], [section + "Intro note\n\n## Re-plan If\n- Not evidence", true]] as const) {
		const evidence = extractPlanEvidence(markdown);
		assert.deepEqual(evidence, { present, rows: [], unverifiedCount: 0, unparsedCount: 0 });
		assert.equal(formatPlanEvidenceSummary(evidence, "tui"), "");
		assert.equal(formatPlanEvidenceSummary(evidence, "fallback"), "");
	}
});

test("valid rows normalize verdicts and keep cited sources, gaps and affected work", () => {
	const result = extractPlanEvidence([
		"## eViDeNcE", confirmed,
		"* e_alt [Ruled-out] Migration needed | SOURCE: README.md | affects: step 2",
		unverified + " | recheck: compare widths",
		"- E4 [Unverified blocking] External caller | gap: inspect exports | affects: Verification #1 | next: check callers",
		"- E5 [Ruled_out] Double read | source: module.ts | affects: step 1",
		"- E6 [Ruled out] No change | source: module.ts | affects: step 2",
	].join("\n"));
	assert.deepEqual(result.rows.map(({ id, verdict }) => [id, verdict]), [
		["E1", "confirmed"], ["e_alt", "ruled_out"], ["E3", "unverified"],
		["E4", "unverified"], ["E5", "ruled_out"], ["E6", "ruled_out"],
	]);
	assert.deepEqual(result.rows[0], { id: "E1", verdict: "confirmed", claim: "Same path", source: "abc:src/file.ts:symbol", affects: "step 1" });
	assert.deepEqual(result.rows[3], { id: "E4", verdict: "unverified", claim: "External caller", gap: "inspect exports", affects: "Verification #1" });
	assert.equal(result.unparsedCount, 0);
	assert.equal(formatPlanEvidenceCount(result), "6 evidence (2 unverified)");
});

test("fenced examples do not become headings, cited rows, steps or commands", () => {
	const body = `~~~md\n## Evidence\n- fake\n~~~\n## Plan:\n1. Edit source file\n${section}\n\`\`\`sh\n## Verification\n- fake\n1. Not a step\npnpm lint\n\`\`\`\n${confirmed.replace("Same path", "1. `pnpm typecheck` works")}\n## Verification\n- \`pnpm test\`\n## Other\n\`\`\`sh\nunclosed elsewhere`;
	assert.equal(extractPlanEvidence(body).rows.length, 1);
	assert.deepEqual(extractTodoItems(body).map(row => row.text), ["Edit source file"]);
	const verification = extractPlanVerificationContract(body);
	assert.equal(verification.ok, true);
	assert.deepEqual(verification.checks.map(check => check.units[0]?.args), [["test"]]);
});

test("malformed rows are counted and skipped while valid rows survive", () => {
	const badRows = [
		"- missing ID", confirmed.replace("E1", "1"),
		confirmed.replace("E1", "e1"), confirmed.replace("Confirmed", "Likely"), confirmed.replace("Same path", ""),
		"- E1 [Confirmed] Claim | affects: step 1", "- E1 [Ruled out] Claim | affects: step 1",
		"- E1 [Unverified] Claim | source: README.md | affects: step 1", "- E1 [Unverified blocking] Claim | affects: step 1",
		"- E1 [Unverified] Claim | gap: check width", `${confirmed} | affects: step 2`, `${confirmed} | source: file.ts`,
		`${confirmed} | not a field`, `${confirmed} | note: `, `${confirmed} | unknown: not allowed`,
		confirmed.replace("Same path", "Same\tpath"), confirmed + "\x1b", confirmed.replace("step 1", "step\x9f1"),
		"-", "+ unknown row", confirmed.replace("Same path", "Same\rpath"),
	];
	const result = extractPlanEvidence([section, confirmed, ...badRows, unverified, "~~~md", "- ignored in unclosed fence"].join("\n"));
	assert.equal(result.present, true);
	assert.deepEqual(result.rows.map(row => row.id), ["E1", "E3"]);
	assert.equal(result.unparsedCount, badRows.length);
});

test("only the first Evidence section and at most 50 valid rows are summarized", () => {
	const rows = Array.from({ length: 52 }, (_, i) => confirmed.replace("E1", `E${i}`));
	const capped = extractPlanEvidence([section, ...rows, "- malformed past the cap"].join("\n"));
	assert.equal(capped.rows.length, 50);
	assert.equal(capped.rows.at(-1)?.id, "E49");
	assert.equal(capped.unparsedCount, 0);
	for (const gap of ["", "# Another heading\n"]) {
		const first = extractPlanEvidence(`${section}${confirmed}\n${gap}${section}${unverified}`);
		assert.deepEqual(first.rows.map(row => row.id), ["E1"]);
		assert.equal(first.unparsedCount, 0);
	}
});

test("bounded previews retain each field, prioritize uncertainty, and count overflow", () => {
	const rows = Array.from({ length: 7 }, (_, i) => `- Elong-row${i}-long-id [Unverified, blocking] ${"😀".repeat(100)} | gap: ${"unknown ".repeat(30)} | affects: ${"step 3 ".repeat(30)}`);
	const ruledOut = "- E2 [Ruled out] Alternative | source: repo.ts | affects: step 2";
	const result = extractPlanEvidence([section, confirmed, ruledOut, ...rows].join("\n"));
	for (const [view, count, remaining] of [["tui", 6, 3], ["fallback", 4, 5]] as const) {
		const summary = formatPlanEvidenceSummary(result, view);
		const lines = summary.split("\n").filter(line => line.includes("Elong"));
		assert.equal(lines.length, count);
		assert.ok(lines.every(line => /Unverified.*….*gap: unknown.*….*affects: step 3.*…/.test(line)));
		assert.ok(summary.includes(`... and ${remaining} more evidence rows in ## Evidence ...`));
		assert.doesNotMatch(summary, /Same path|Execute disabled|blocking/i);
		if (view === "fallback") assert.ok(lines.every(line => line.length <= 120));
		else assert.match(summary, /^## Evidence Summary \(Unverified assumptions present\)/);
		const ordered = formatPlanEvidenceSummary(extractPlanEvidence([section, confirmed, ruledOut, unverified].join("\n")), view);
		assert.ok(ordered.indexOf("E3") < ordered.indexOf("E2") && ordered.indexOf("E2") < ordered.indexOf("E1"));
	}
	assert.match(formatPlanEvidenceSummary(extractPlanEvidence(section + confirmed), "tui"), /^## Evidence Summary\n/);
});
