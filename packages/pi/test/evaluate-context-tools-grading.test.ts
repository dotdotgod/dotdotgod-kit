import assert from "node:assert/strict";
import test from "node:test";
// @ts-expect-error Source-only evaluation helpers are JavaScript without declarations.
import { gradeFixtureAnswer, parseFixtureJudgment } from "../scripts/evaluate-context-tools-grading.mjs";

const fixture = { wordBoundaryTokens: ["41", "7", "aurora-42"], phrases: ["quota exceeded"], fields: { exitCode: 7 } };

test("literal grading respects token boundaries and is not semantic grading", async () => {
	const result = await gradeFixtureAnswer("**41**, `7` (aurora-42): quota\nexceeded.", fixture);
	assert.deepEqual(result, { literalFixtureMatch: true, structuredMatch: null, semanticRubric: null, gradingMode: "literalFixtureMatch", correct: true });
	for (const misses of ["410, 7 aurora-42 quota exceeded", "41, 17 aurora-42 quota exceeded", "41, 7 sub-aurora-42 quota exceeded"]) {
		assert.equal((await gradeFixtureAnswer(misses, fixture)).literalFixtureMatch, false);
	}
});

test("structured exact fields and opt-in rubric take precedence", async () => {
	const block = (json: string) => `41, 7, aurora-42: quota exceeded\n\n\`\`\`json\n${json}\n\`\`\``;
	assert.equal((await gradeFixtureAnswer(block('{"exitCode":7}'), fixture)).structuredMatch, true);
	for (const invalid of ['{"exitCode":"7"}', '{"exitCode":7,"extra":true}', 'not JSON']) {
		const result = await gradeFixtureAnswer(block(invalid), fixture);
		assert.equal(result.literalFixtureMatch, true);
		assert.equal(result.structuredMatch, false);
		assert.equal(result.correct, false);
	}
	const result = await gradeFixtureAnswer(block('{"exitCode":7}'), fixture, async (answer: string, fields: unknown) => {
		assert.match(answer, /aurora-42/);
		assert.deepEqual(fields, fixture.fields);
		return parseFixtureJudgment('{"pass":false}');
	});
	assert.equal(result.gradingMode, "semanticRubric");
	assert.equal(result.correct, false);
	assert.throws(() => parseFixtureJudgment('{"pass":true,"reason":"text"}'), /response_invalid/);
});
