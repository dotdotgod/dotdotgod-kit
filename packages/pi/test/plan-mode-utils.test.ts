import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { ContextShapingController } from "../extensions/plan-mode/controllers/context-shaping.ts";
import { ExecutionFlowController } from "../extensions/plan-mode/controllers/execution-flow.ts";
import { ExecutionProgressController } from "../extensions/plan-mode/controllers/execution-progress.ts";
import { ModeLifecycleController } from "../extensions/plan-mode/controllers/mode-lifecycle.ts";
import { PlanArtifactController } from "../extensions/plan-mode/controllers/plan-artifact.ts";
import { buildPlanReviewFallbackPrompt, extractPlanEvidence, formatPlanReviewCounts } from "../extensions/plan-mode/plans.ts";
import { markdownDecision } from "../extensions/plan-mode/policy/markdown.ts";
import { configureDocumentationPaths, isActivePlanMarkdownPath } from "../extensions/plan-mode/runtime/paths.ts";
import { classifyPlanCommand } from "../extensions/plan-mode/tools.ts";
import {
	PLAN_REVIEW_MIN_BODY_LINES,
	buildPlanExecutionDecision,
	buildPlanExecutionHandoff,
	buildPlanReviewDisplayMarkdown,
	buildPlanReviewMarkdown,
	buildPlanReviewRefinePrompt,
	buildPlanReviewTitle,
	buildPlanModeRequestFraming,
	buildPlanReviewFallbackOptions,
	resolvePlanReviewFallbackChoice,
	buildPlanModeContextPrompt,
	extractTodoItems,
	extractDiscussionQueueItems,
	formatCompactImpactSummary,
	formatReferenceExpansionSummary,
	extractPathMentions,
	bindPlanExecutionTarget,
	getCurrentPlanReadmePath,
	getNextPlanReviewActionIndex,
	getPlanReviewActionChoice,
	getPlanReviewBodyViewportLines,
	getPlanReviewScrollState,
	getPlanReviewVisibleBodyLines,
	hasExplicitBracketReferences,
	hasLikelyFuzzyReferences,
	normalizeImpactPath,
	normalizePlanCommandRequest,
	mapPlanReviewFallbackChoice,
	parsePlanModeExtraTools,
	planModeFollowUpDeliveryOptions,
	isAutoAllowedDotdotgodPlanModeCommand,
	isDotdotgodCliCommand,
	isSafeCommand,
	markCompletedSteps,
	resolvePlanModeTools,
	selectPlanImpactPaths,
	shouldAllowPlanModeBashCommand,
	shouldPromptForPlanChoice,
	summarizeDiscussionQueue,
	shouldTrackImpactPath,
	shouldShapePlanningContextOnAgentStart,
	isPlanModeRuntimeRequest,
	selectLatestPlanningRequest,
	type TodoItem,
} from "../extensions/plan-mode/utils.ts";

describe("plan-mode user-message delivery", () => {
	it("uses explicit follow-up delivery for synthetic user messages", () => {
		assert.deepEqual(planModeFollowUpDeliveryOptions(), { deliverAs: "followUp" });
	});
});

describe("plan-mode domain controllers", () => {
	it("stores lifecycle, context, and execution progress as snapshots", () => {
		const lifecycle = new ModeLifecycleController();
		lifecycle.enablePlanning(["read", "grep"]);

		const context = new ContextShapingController();
		context.resetForPlanning();
		context.setAdvisorySummary("summary");

		const execution = new ExecutionProgressController();
		execution.setTodos([{ step: 1, text: "Verify plan", completed: false }]);

		const restoredLifecycle = new ModeLifecycleController();
		restoredLifecycle.restore(lifecycle.snapshot());
		const restoredContext = new ContextShapingController();
		restoredContext.restore(context.snapshot());
		const restoredExecution = new ExecutionProgressController();
		restoredExecution.restore(execution.snapshot());

		assert.equal(restoredLifecycle.planningEnabled, true);
		assert.deepEqual(restoredLifecycle.snapshot(), { mode: "planning", activeTools: ["read", "grep"] });
		assert.equal(restoredContext.advisoryContextStatus, "ready");
		assert.equal(restoredContext.advisorySummary, "summary");
		assert.equal(restoredExecution.todos[0]?.text, "Verify plan");
	});

	it("derives permissions from one lifecycle mode and normalizes restored state", () => {
		const lifecycle = new ModeLifecycleController();
		lifecycle.enablePlanning(["read"]);
		assert.equal(lifecycle.restrictsMutation, true);
		assert.equal(lifecycle.injectsPlanningPrompt, true);

		const staleReview = lifecycle.beginReview();
		assert.equal(lifecycle.mode, "reviewing");
		assert.equal(lifecycle.restrictsMutation, true);
		lifecycle.returnToPlanning();
		assert.equal(lifecycle.mode, "planning");
		assert.equal(lifecycle.startExecution(staleReview ?? -1), false);

		const currentReview = lifecycle.beginReview();
		assert.equal(lifecycle.startExecution(currentReview ?? -1), true);
		assert.equal(lifecycle.injectsExecutionPrompt, true);
		assert.equal(lifecycle.restrictsMutation, false);
		assert.deepEqual(lifecycle.activeTools, []);

		lifecycle.restore({ mode: "off", activeTools: ["read"] });
		assert.deepEqual(lifecycle.snapshot(), { mode: "off", activeTools: [] });
		lifecycle.restore({ mode: "invalid", executing: true, planningEnabled: true, activeTools: ["read"] });
		assert.deepEqual(lifecycle.snapshot(), { mode: "executing", activeTools: [] });
		lifecycle.restore({ planningEnabled: true, activeTools: ["read", "read", 42] });
		assert.deepEqual(lifecycle.snapshot(), { mode: "planning", activeTools: ["read"] });
		lifecycle.restore({ mode: "off", executing: true, activeTools: ["read"] });
		assert.deepEqual(lifecycle.snapshot(), { mode: "off", activeTools: [] });
	});

	it("persists zero-todo execution before its follow-up and completes after the execution turn", async () => {
		const lifecycle = new ModeLifecycleController();
		lifecycle.enablePlanning(["read"]);
		const reviewGeneration = lifecycle.beginReview();
		assert.notEqual(reviewGeneration, undefined);

		const artifact = new PlanArtifactController();
		artifact.pendingReviewPath = "docs/plan/example/README.md";
		const context = new ContextShapingController();
		const execution = new ExecutionProgressController();
		const events: string[] = [];
		const { ExecutionEvidenceController } = await import("../extensions/plan-mode/controllers/execution-evidence.ts");
		const { loadReviewSnapshot } = await import("../extensions/plan-mode/controllers/review-snapshot.ts");
		const evidence = new ExecutionEvidenceController();
		const flow = new ExecutionFlowController(lifecycle, artifact, context, execution, evidence, {
			getFlag: () => false,
			appendEntry: () => events.push("marker"),
			sendUserMessage: () => events.push("follow-up"),
			setNormalTools: () => events.push("tools"),
			setPlanningTools: () => assert.fail("unexpected planning"),
			sendStatus: () => assert.fail("unexpected notice"),
			escalateToPlanning: async () => assert.fail("unexpected escalation"),
			updateStatus: () => events.push("status"),
			persistState: () => events.push("persist"),
		});
		const cwd = mkdtempSync(join(tmpdir(), "plan-mode-approval-"));
		mkdirSync(join(cwd, "docs/plan/example"), { recursive: true });
		writeFileSync(join(cwd, artifact.pendingReviewPath!), "");
		const ctx = { cwd, ui: {} } as never;
		const snapshot = loadReviewSnapshot(cwd, artifact.pendingReviewPath);
		assert.ok(snapshot.ok);
		await flow.handleReviewChoice(ctx, "execute", snapshot, reviewGeneration ?? -1);
		assert.equal(lifecycle.mode, "executing");
		assert.deepEqual(events, ["marker", "persist", "tools", "status"]);
		const boundary = { outcome: "completed", continue: false, entries: [], context: { pendingMessages: [], canContinue: false } } as never;
		assert.equal(await flow.handleBeforeSettle(boundary, ctx), undefined);
		flow.handleSettled({ type: "agent_settled", aborted: false }, ctx);
		assert.equal(lifecycle.mode, "executing");
		await new Promise<void>((resolve) => setTimeout(resolve, 0));
		assert.equal(events.at(-1), "follow-up");

		evidence.markObservedExecutionTurn();
		assert.equal(await flow.handleBeforeSettle(boundary, ctx), undefined);
		assert.equal(lifecycle.mode, "executing");
		flow.handleSettled({ type: "agent_settled", aborted: false }, ctx);
		assert.equal(lifecycle.mode, "off");
		assert.deepEqual(events.slice(-4), ["follow-up", "persist", "tools", "status"]);
	});

	it("loads an existing plan path and populates todos from its README", () => {
		const root = mkdtempSync(join(tmpdir(), "plan-mode-controller-"));
		const planDir = join(root, "docs/plan/existing-task");
		mkdirSync(planDir, { recursive: true });
		writeFileSync(join(planDir, "README.md"), "Plan:\n1. Update docs\n2. Run tests\n");

		const artifact = new PlanArtifactController();
		const execution = new ExecutionProgressController();
		const planPath = artifact.loadExistingPlanPath(root, "docs/plan/existing-task");

		assert.equal(planPath, "docs/plan/existing-task/README.md");
		assert.equal(artifact.currentPlanPath, planPath);
		assert.equal(artifact.pendingReviewPath, planPath);
		assert.equal(execution.loadTodosFromPlan(root, planPath ?? "").length, 2);
		assert.deepEqual(
			execution.todos.map((todo) => todo.text),
			["Update docs", "Run tests"],
		);
	});

	it("replays completed execution steps from session entries after the execution marker", () => {
		const execution = new ExecutionProgressController();
		execution.setTodos([
			{ step: 1, text: "First task", completed: false },
			{ step: 2, text: "Second task", completed: false },
		]);

		execution.replayCompletedFromSessionEntries([
			{ type: "message", message: { role: "assistant", content: [{ type: "text", text: "[DONE:1]" }] } },
			{ type: "custom", customType: "plan-mode-execute" },
			{ type: "message", message: { role: "assistant", content: [{ type: "text", text: "[DONE:2]" }] } },
		]);

		assert.deepEqual(
			execution.todos.map((todo) => todo.completed),
			[false, true],
		);
	});
});

describe("plan-mode command safety", () => {
	it("normalizes inline /dd:plan request arguments", () => {
		assert.equal(normalizePlanCommandRequest("add inline request support"), "add inline request support");
		assert.equal(normalizePlanCommandRequest("  add inline request support  "), "add inline request support");
		assert.equal(normalizePlanCommandRequest("\n\t"), undefined);
	});

	it("allows read-only commands", () => {
		for (const command of ["ls", "pwd", "cat README.md", "rg foo README.md", "grep foo README.md", "find docs -name README.md", "git status --short", "npm view @dotdotgod/pi version", "sed -n '1,10p' README.md"]) {
			assert.equal(isSafeCommand(command), true, command);
		}
	});

	it("blocks mutating or dangerous commands", () => {
		for (const command of ["rm -rf docs", "mv a b", "npm install", "git commit -m test", "echo hi > file", "sudo ls"]) {
			assert.equal(isSafeCommand(command), false, command);
		}
	});

	it("hard-denies GNU-prefixed destructive programs and multicall wrappers", () => {
		for (const command of ["gnurm -rf src", "gnumv a b", "gnucp a b", "coreutils rm -rf src", "busybox rm -rf src"]) {
			const decision = classifyPlanCommand(command);
			assert.equal(decision.kind, "deny", command);
			assert.match(decision.reason ?? "", /destructive commands require execution mode/i, command);
		}
	});

	it("requires execution for housekeeping at every location", () => {
        for (const command of ["rm -rf docs/plan/task", "mv docs/plan/task docs/archive/task", "rm /tmp/task.md", "mkdir -p /tmp/plan"]) assert.equal(isSafeCommand(command), false, command);
    });

	it("detects dotdotgod CLI commands for explicit Plan Mode approval", () => {
		for (const command of [
			"dotdotgod validate .",
			"node packages/cli/bin/dotdotgod.mjs validate .",
			"node ./packages/cli/bin/dotdotgod.mjs validate .",
			"node /opt/example/dotdotgod-kit/packages/cli/bin/dotdotgod.mjs validate .",
		]) {
			assert.equal(isDotdotgodCliCommand(command), true, command);
			assert.equal(isSafeCommand(command), false, command);
		}
	});

	it("rejects non-dotdotgod or chained commands from the dotdotgod CLI permission path", () => {
		for (const command of [
			"node -e \"console.log(1)\"",
			"node scripts/other.mjs",
			"pnpm dlx dotdotgod validate .",
			"dotdotgod validate . && rm package.json",
			"dotdotgod validate . > out.txt",
		]) {
			assert.equal(isDotdotgodCliCommand(command), false, command);
		}
	});

	it("automatically allows bounded dotdotgod context and status commands in Plan Mode", async () => {
		for (const command of [
			"dotdotgod --version",
			"dotdotgod --help",
			"dotdotgod status . --json",
			"dotdotgod query . 'Plan Mode tools' --json",
			"dotdotgod resolve . PLAN_MODE --json",
			"dotdotgod expand . 'Update [[PLAN_MODE]]' --json",
			"dotdotgod graph impact . --changed packages/pi/index.ts --json",
			"dotdotgod graph impact . --changed packages/pi/index.ts --compact",
			"dotdotgod graph impact . --changed packages/pi/index.ts --yml",
			"dotdotgod graph communities . --json",
			"dotdotgod config . --json",
			"dotdotgod index .",
			"node packages/cli/bin/dotdotgod.mjs --version",
			"node packages/cli/bin/dotdotgod.mjs status . --json",
			"node packages/cli/bin/dotdotgod.mjs graph impact . --changed packages/pi/index.ts --yaml",
			"node /opt/example/dotdotgod-kit/packages/cli/bin/dotdotgod.mjs graph impact . --changed packages/pi/index.ts --yml",
			"node ./packages/cli/bin/dotdotgod.mjs expand . 'Update [[PLAN_MODE]]' --json",
			"node packages/cli/bin/dotdotgod.mjs config . --json",
			"node packages/cli/bin/dotdotgod.mjs index .",
		]) {
			assert.equal(isDotdotgodCliCommand(command), true, command);
			assert.equal(isAutoAllowedDotdotgodPlanModeCommand(command), true, command);
			assert.deepEqual(await shouldAllowPlanModeBashCommand(command), { allow: true }, command);
		}

		for (const command of [
			"dotdotgod validate .",
			"dotdotgod init .",
			"dotdotgod impact . --changed packages/pi/index.ts",
			"dotdotgod graph query .",
			"dotdotgod unknown .",
			"dotdotgod config init .",
			"node packages/cli/bin/dotdotgod.mjs config init .",
		]) {
			assert.equal(isDotdotgodCliCommand(command), true, command);
			assert.equal(isAutoAllowedDotdotgodPlanModeCommand(command), false, command);
		}
	});

	it("normalizes and filters explicit impact paths", () => {
		assert.equal(normalizeImpactPath("/repo", "./packages/pi/index.ts"), "packages/pi/index.ts");
		assert.equal(normalizeImpactPath("/repo", "/repo/packages/pi/index.ts"), "packages/pi/index.ts");
		assert.equal(normalizeImpactPath("/repo", "../outside.ts"), undefined);
		assert.equal(shouldTrackImpactPath("packages/pi/index.ts"), true);
		assert.equal(shouldTrackImpactPath("docs/plan/task/README.md"), false);
		assert.equal(shouldTrackImpactPath(".dotdotgod/manifest.json"), false);
	});

	it("asks for one-command approval before allowing other dotdotgod CLI in Plan Mode", async () => {
		let prompts = 0;
		assert.deepEqual(await shouldAllowPlanModeBashCommand("grep foo README.md"), { allow: true });
		assert.deepEqual(
			await shouldAllowPlanModeBashCommand("node packages/cli/bin/dotdotgod.mjs validate .", {
				hasUI: true,
				confirm: (title, message) => {
					prompts += 1;
					assert.match(title, /Allow dotdotgod CLI/);
					assert.match(message, /dotdotgod\.mjs validate/);
					return true;
				},
			}),
			{ allow: true },
		);
		assert.equal(prompts, 1);

		const declined = await shouldAllowPlanModeBashCommand("dotdotgod validate .", { hasUI: true, confirm: () => false });
		assert.equal(declined.allow, false);
		assert.match(declined.reason ?? "", /blocked by user/);

		const headless = await shouldAllowPlanModeBashCommand("dotdotgod validate .", { hasUI: false, confirm: () => true });
		assert.equal(headless.allow, false);
		assert.match(headless.reason ?? "", /interactive user approval/);

		const unsafe = await shouldAllowPlanModeBashCommand("rm package.json");
		assert.equal(unsafe.allow, false);
		assert.match(unsafe.reason ?? "", /not allowlisted/);
	});
});

describe("plan-mode request framing", () => {
	it("uses only a precomputed execution classification", () => {
		const text = "Execute the plan in docs/plan/foo/README.md";
		assert.match(buildPlanModeRequestFraming(text), /advisory/);
		assert.match(buildPlanModeRequestFraming("응", "explicit_execution"), /not execution approval/);
	});

	it("builds concise hidden framing for the latest request", () => {
		assert.match(buildPlanModeRequestFraming("fix prompt behavior"), /advisory or planning work/);
		assert.match(buildPlanModeRequestFraming("이 방식이 좋을까?"), /advisory or planning work/);
		assert.match(buildPlanModeRequestFraming("Load the dotdotgod project memory."), /advisory or planning work/);
	});
});

describe("plan-mode current plan path helpers", () => {
	it("normalizes active plan markdown paths to the task README", () => {
		assert.equal(getCurrentPlanReadmePath("docs/plan/landing-site/README.md"), "docs/plan/landing-site/README.md");
		assert.equal(getCurrentPlanReadmePath("@docs/plan/landing-site/VERIFICATION.md"), "docs/plan/landing-site/README.md");
		assert.equal(getCurrentPlanReadmePath("./docs/plan/landing-site/RESEARCH_NOTES.md"), "docs/plan/landing-site/README.md");
	});

	it("ignores non-plan or incorrectly named markdown paths", () => {
		assert.equal(getCurrentPlanReadmePath("docs/archive/plan/landing-site/README.md"), undefined);
		assert.equal(getCurrentPlanReadmePath("docs/plan/LandingSite/README.md"), undefined);
		assert.equal(getCurrentPlanReadmePath("docs/plan/landing-site/notes.md"), undefined);
		assert.equal(getCurrentPlanReadmePath("packages/pi/README.md"), undefined);
	});

});

describe("plan-mode review helpers", () => {
	it("builds review titles that include the durable plan path and step count", () => {
		assert.equal(buildPlanReviewTitle("docs/plan/example-task/README.md", 1), "Review plan before execution: docs/plan/example-task/README.md (1 step)");
		assert.equal(buildPlanReviewTitle("docs/plan/example-task/README.md", 2), "Review plan before execution: docs/plan/example-task/README.md (2 steps)");
		assert.equal(buildPlanReviewTitle(undefined, 0), "Review plan before execution (0 steps)");
	});

	it("reads saved plan markdown for the review preview", () => {
		const review = buildPlanReviewMarkdown("docs/plan/example-task/README.md", [], (path) => {
			assert.equal(path, "docs/plan/example-task/README.md");
			return "# Example Task\n\nPlan body";
		});

		assert.deepEqual(review, { markdown: "# Example Task\n\nPlan body", source: "file" });
	});

	it("falls back to extracted steps when the saved plan cannot be read", () => {
		const review = buildPlanReviewMarkdown("docs/plan/example-task/README.md", [
			{ step: 1, text: "Write regression tests", completed: false },
			{ step: 2, text: "Refactor review helpers", completed: false },
		], () => {
			throw new Error("missing file");
		});

		assert.equal(review.source, "fallback");
		assert.match(review.markdown, /Plan file could not be read: docs\/plan\/example-task\/README\.md/);
		assert.match(review.markdown, /1\. Write regression tests/);
		assert.match(review.markdown, /2\. Refactor review helpers/);
	});

	it("falls back with an unknown path message when no plan path is available", () => {
		const review = buildPlanReviewMarkdown(undefined, [], () => {
			throw new Error("should not read without a path");
		});

		assert.equal(review.source, "fallback");
		assert.match(review.markdown, /Plan file path is unknown/);
		assert.match(review.markdown, /No extracted Plan: steps were found/);
	});

	it("builds session-rendered review markdown around the preview body", () => {
		const markdown = buildPlanReviewDisplayMarkdown({
			planPath: "docs/plan/example-task/README.md",
			todoCount: 2,
			review: { markdown: "## Plan\n\nBody", source: "file" },
		});

		assert.match(markdown, /^# Review plan before execution: docs\/plan\/example-task\/README\.md \(2 steps\)/);
		assert.match(markdown, /Full saved plan preview/);
		assert.match(markdown, /## Plan\n\nBody/);
	});

	it("keeps review output unchanged for empty evidence and shows material gaps in both review surfaces", () => {
		const planPath = "docs/plan/example-task/README.md";
		const options = { planPath, todoCount: 2, verificationCount: 1, review: { source: "file", markdown: "# Saved body" } } as const;
		const empty = extractPlanEvidence("## Evidence");
		assert.equal(formatPlanReviewCounts(2, 1, " · ", empty), "2 steps · 1 check");
		assert.equal(buildPlanReviewTitle(planPath, 2, 1, empty), buildPlanReviewTitle(planPath, 2, 1));
		assert.equal(buildPlanReviewFallbackPrompt(planPath, 2, 1, empty), buildPlanReviewFallbackPrompt(planPath, 2, 1));
		assert.equal(buildPlanReviewDisplayMarkdown({ ...options, evidence: empty }), buildPlanReviewDisplayMarkdown(options));

		const evidence = extractPlanEvidence("## Evidence\n- E1 [Unverified] Scope | gap: inspect callers | affects: step 2\n- E2 [Unverified] Width | gap: run smoke | affects: step 1");
		const counts = "2 steps · 1 check · 2 evidence (2 unverified)";
		assert.equal(formatPlanReviewCounts(2, 1, " · ", evidence), counts);
		assert.ok(buildPlanReviewTitle(planPath, 2, 1, evidence).endsWith(`(${counts})`));
		const display = buildPlanReviewDisplayMarkdown({ ...options, evidence });
		assert.match(display, /Full saved plan preview[\s\S]*Evidence Summary \(Unverified assumptions present\)[\s\S]*inspect callers[\s\S]*# Saved body/);
		const fallback = buildPlanReviewFallbackPrompt(planPath, 2, 1, evidence);
		assert.match(fallback, /2 steps, 1 check, 2 evidence \(2 unverified\)/);
		assert.match(fallback, /E1 \[Unverified\] Scope — gap: inspect callers \(affects: step 2\)/);
		assert.doesNotMatch(display + fallback, /blocking|Execute disabled/i);
	});

	it("maps fallback selector labels to review choices", () => {
		assert.equal(mapPlanReviewFallbackChoice("Execute the plan (track progress)"), "execute");
		assert.equal(mapPlanReviewFallbackChoice("Execute the plan"), "execute");
		assert.equal(mapPlanReviewFallbackChoice("Stay in plan mode"), "stay");
		assert.equal(mapPlanReviewFallbackChoice("Refine the plan"), "refine");
		assert.equal(mapPlanReviewFallbackChoice(undefined), "cancel");
		assert.equal(mapPlanReviewFallbackChoice("Unexpected"), "cancel");
		const offered = buildPlanReviewFallbackOptions(1);
		assert.equal(resolvePlanReviewFallbackChoice(offered[0]?.label, offered), "execute");
		assert.equal(resolvePlanReviewFallbackChoice("Execute the plan", offered), "cancel");
		assert.equal(resolvePlanReviewFallbackChoice("Execute the plan (track progress) please", offered), "cancel");
	});

	it("sizes review body lines from terminal rows with a minimum viewport", () => {
		assert.equal(getPlanReviewVisibleBodyLines(60), 53);
		assert.equal(getPlanReviewVisibleBodyLines(30), 23);
		assert.equal(getPlanReviewVisibleBodyLines(18), PLAN_REVIEW_MIN_BODY_LINES);
		assert.equal(getPlanReviewVisibleBodyLines(undefined), PLAN_REVIEW_MIN_BODY_LINES);
		assert.equal(getPlanReviewVisibleBodyLines(Number.NaN), PLAN_REVIEW_MIN_BODY_LINES);
	});

	it("clamps review scroll offsets to the rendered body range", () => {
		assert.deepEqual(getPlanReviewScrollState(-10, 100, 24), { offset: 0, maxOffset: 76, canScrollUp: false, canScrollDown: true });
		assert.deepEqual(getPlanReviewScrollState(20, 100, 24), { offset: 20, maxOffset: 76, canScrollUp: true, canScrollDown: true });
		assert.deepEqual(getPlanReviewScrollState(999, 100, 24), { offset: 76, maxOffset: 76, canScrollUp: true, canScrollDown: false });
		assert.deepEqual(getPlanReviewScrollState(5, 10, 24), { offset: 0, maxOffset: 0, canScrollUp: false, canScrollDown: false });
		assert.deepEqual(getPlanReviewScrollState(999, 100, PLAN_REVIEW_MIN_BODY_LINES), { offset: 88, maxOffset: 88, canScrollUp: true, canScrollDown: false });
	});

	it("pads short review bodies to the full tall-terminal viewport", () => {
		const visibleLines = getPlanReviewVisibleBodyLines(60);
		const viewport = getPlanReviewBodyViewportLines(["# Short", "Body"], 0, visibleLines);

		assert.equal(visibleLines, 53);
		assert.equal(viewport.length, visibleLines);
		assert.deepEqual(viewport.slice(0, 2), ["# Short", "Body"]);
		assert.deepEqual(viewport.slice(2), Array.from({ length: visibleLines - 2 }, () => ""));
	});

	it("keeps long review body viewports bounded to visible lines", () => {
		const bodyLines = Array.from({ length: 100 }, (_, index) => `line ${index + 1}`);
		assert.deepEqual(getPlanReviewBodyViewportLines(bodyLines, 10, 3), ["line 11", "line 12", "line 13"]);
		const visibleLines = getPlanReviewVisibleBodyLines(60);
		const scroll = getPlanReviewScrollState(Number.MAX_SAFE_INTEGER, bodyLines.length, visibleLines);
		assert.deepEqual(getPlanReviewBodyViewportLines(bodyLines, scroll.offset, visibleLines), bodyLines.slice(-visibleLines));
	});

	it("maps cursor-selectable review actions and wraps selection", () => {
		assert.equal(getPlanReviewActionChoice(0), "execute");
		assert.equal(getPlanReviewActionChoice(1), "stay");
		assert.equal(getPlanReviewActionChoice(2), "refine");
		assert.equal(getPlanReviewActionChoice(3), "cancel");
		for (const direction of [-1, 1] as const) {
			let index = 0;
			const expected = direction === 1 ? ["stay", "refine", "cancel", "execute"] : ["cancel", "refine", "stay", "execute"];
			for (let step = 0; step < 12; step += 1) {
				index = getNextPlanReviewActionIndex(index, direction);
				assert.equal(getPlanReviewActionChoice(index), expected[step % expected.length]);
			}
		}
		assert.equal(getNextPlanReviewActionIndex(0, 1), 1);
		assert.equal(getNextPlanReviewActionIndex(3, 1), 0);
		assert.equal(getNextPlanReviewActionIndex(0, -1), 3);
	});
});

describe("plan-mode discussion queue helpers", () => {
	const queueMarkdown = `# Task

## Discussion Queue

- [ ] Q1 scope blocks-execute-review: Should Phase 1 include PLAN.json?
  - Why: Affects validation model and implementation scope.
  - Affects: M2-T2, V1
  - Options:
    - A: Markdown queue only for first slice.
    - B: Add PLAN.json now.
  - Recommended: A
  - Verification impact: B adds schema tests.
  - Status: open
- [x] Q2 preference: Which label should the UI use?
  - Decision: Discussion Queue Console.
  - Status: answered

## Plan:
1. Implement queue`;

	it("extracts Discussion Queue items in FIFO order with fields and options", () => {
		const items = extractDiscussionQueueItems(queueMarkdown);
		assert.equal(items.length, 2);
		assert.equal(items[0]?.id, "Q1");
		assert.equal(items[0]?.type, "scope");
		assert.deepEqual(items[0]?.flags, ["blocks-execute-review"]);
		assert.equal(items[0]?.question, "Should Phase 1 include PLAN.json?");
		assert.equal(items[0]?.why, "Affects validation model and implementation scope.");
		assert.equal(items[0]?.affects, "M2-T2, V1");
		assert.equal(items[0]?.verificationImpact, "B adds schema tests.");
		assert.deepEqual(items[0]?.options.map((option) => `${option.label}:${option.recommended}`), ["A:true", "B:false"]);
		assert.equal(items[1]?.id, "Q2");
		assert.equal(items[1]?.status, "answered");
	});

	it("summarizes unresolved queue items and suppresses execution review", () => {
		const summary = summarizeDiscussionQueue(queueMarkdown);
		assert.equal(summary.items.length, 2);
		assert.equal(summary.unresolved.length, 1);
		assert.equal(summary.unresolved[0]?.id, "Q1");
		assert.equal(summary.blocksExecutionReview, true);

		const answered = queueMarkdown.replace("- [ ] Q1", "- [x] Q1").replace("Status: open", "Status: answered");
		assert.deepEqual(summarizeDiscussionQueue(answered).unresolved, []);
		assert.equal(summarizeDiscussionQueue(answered).blocksExecutionReview, false);
	});

	it("keeps required deferred items blocking without invalidating historical decisions", () => {
		for (const checked of [" ", "x"]) {
			const deferred = queueMarkdown.replace("- [ ] Q1", `- [${checked}] Q1`).replace("Status: open", "Status: deferred");
			assert.equal(summarizeDiscussionQueue(deferred).blocksExecutionReview, true);
			assert.equal(summarizeDiscussionQueue(deferred.replace("blocks-execute-review", "")).blocksExecutionReview, false);
		}
		for (const status of ["answered", "accepted_risk"]) {
			assert.equal(summarizeDiscussionQueue(queueMarkdown.replace("Status: open", `Status: ${status}`)).blocksExecutionReview, false);
		}
	});
});

describe("plan-mode review refinement helpers", () => {
	it("wraps saved-plan review refinement feedback with plan context", () => {
		const prompt = buildPlanReviewRefinePrompt({
			planPath: "docs/plan/example/README.md",
			context: "Extracted execution steps: 1. Update tests",
			userFeedback: "Split verification into its own step.",
		});
		assert.match(prompt, /Refine docs\/plan\/example\/README\.md before execution/);
		assert.match(prompt, /Current plan context/);
		assert.match(prompt, /Split verification into its own step/);
		assert.match(prompt, /keep Plan Mode active until execution approval/);
	});
});

describe("plan-mode execution handoff", () => {
	it("builds a user-message handoff with a resume marker", () => {
		const handoff = buildPlanExecutionHandoff([
			{ step: 2, text: "Run targeted validation", completed: false },
		], "docs/plan/example-task/README.md");

		assert.equal(handoff.trigger, "user-message");
		assert.equal(handoff.persistBeforeTrigger, true);
		assert.equal(handoff.message, "Execute the plan in docs/plan/example-task/README.md. Start with: Run targeted validation");
		assert.deepEqual(handoff.marker, {
			content: handoff.message,
			planPath: "docs/plan/example-task/README.md",
			todoCount: 1,
		});
	});

	it("builds an untracked execute message when no todos are available", () => {
		const handoff = buildPlanExecutionHandoff([], "docs/plan/example-task/README.md");

		assert.equal(handoff.message, "Execute the plan in docs/plan/example-task/README.md.");
		assert.equal(handoff.marker.todoCount, 0);
	});

	it("only creates an execution handoff for an explicit execute review choice", () => {
		const todos: TodoItem[] = [{ step: 1, text: "Run implementation", completed: false }];
		const executed = buildPlanExecutionDecision("execute", todos, "docs/plan/example-task/README.md");
		assert.equal(executed.shouldExecute, true);
		assert.equal(executed.handoff?.message, "Execute the plan in docs/plan/example-task/README.md. Start with: Run implementation");

		for (const choice of ["stay", "refine", "cancel", undefined] as const) {
			const decision = buildPlanExecutionDecision(choice, todos, "docs/plan/example-task/README.md");
			assert.equal(decision.shouldExecute, false, choice);
			assert.equal(decision.handoff, undefined, choice);
		}
	});
});

describe("plan-mode execution target binding", () => {
	const saved = { kind: "saved", planPath: "docs/plan/current-task/README.md" };
	const other = { kind: "saved", planPath: "docs/plan/other-task/README.md" };
	const chat = { kind: "chat", entryId: "reply", digest: "a".repeat(64) };
	const activePlanPaths = [saved.planPath, other.planPath];
	const resolve = (target: "current" | "unspecified" | "chat_proposal" | "named" | "missing_named" | "ambiguous",
		options: Partial<Parameters<typeof bindPlanExecutionTarget>[0]> = {}, planSlug?: string) =>
		bindPlanExecutionTarget({ activePlanPaths, chatCandidate: chat, ...options, intentTarget: { target, ...(planSlug && { planSlug }) } });

	it("binds only exact named slugs, including when chat is eligible", () => {
		assert.deepEqual(resolve("named", {}, "other-task"), { status: "resolved", target: other });
		for (const slug of ["unknown-task", "../current-task", undefined]) {
			assert.deepEqual(resolve("named", {}, slug), { status: "missing", missingNamedTarget: true });
		}
		assert.deepEqual(resolve("missing_named"), { status: "missing", missingNamedTarget: true });
	});

	it("uses the requested target, current binding, or an explicit collision picker", () => {
		const bound = { currentPlanPath: saved.planPath };
		assert.deepEqual(resolve("chat_proposal"), { status: "resolved", target: chat });
		assert.deepEqual(resolve("chat_proposal", { activePlanPaths: [other.planPath] }), { status: "resolved", target: chat });
		assert.deepEqual(resolve("chat_proposal", bound), { status: "ambiguous", candidates: [saved, chat] });
		assert.deepEqual(resolve("chat_proposal", { ...bound, pendingPlanChoicePath: other.planPath }), { status: "ambiguous", candidates: [other, chat] });
		assert.deepEqual(resolve("chat_proposal", { chatCandidate: undefined }), { status: "missing" });
		for (const target of ["current", "unspecified"] as const) {
			assert.deepEqual(resolve(target, bound), { status: "resolved", target: saved });
			assert.deepEqual(resolve(target, { ...bound, pendingPlanChoicePath: other.planPath }), { status: "resolved", target: other });
			assert.deepEqual(resolve(target, { currentPlanPath: "stale" }), { status: "ambiguous", candidates: [chat, saved, other] });
			assert.deepEqual(resolve(target, { activePlanPaths: [] }), { status: "resolved", target: chat });
			assert.deepEqual(resolve(target, { chatCandidate: undefined, activePlanPaths: [other.planPath] }), { status: "resolved", target: other });
		}
		assert.deepEqual(resolve("ambiguous", { ...bound, activePlanPaths: [...activePlanPaths, other.planPath] }), { status: "ambiguous", candidates: [chat, saved, other] });
		assert.deepEqual(resolve("ambiguous", { activePlanPaths: [], chatCandidate: undefined }), { status: "missing" });
	});
});

describe("plan-mode CLI context helpers", () => {
	it("extracts mentioned file paths from planning requests", () => {
		assert.deepEqual(
			extractPathMentions("Review `packages/pi/extensions/plan-mode/index.ts` and @docs/spec/PLAN_MODE.md, not docs/spec/"),
			["packages/pi/extensions/plan-mode/index.ts", "docs/spec/PLAN_MODE.md"],
		);
	});

	it("selects bounded impact paths from request and plan content", () => {
		const existing = new Set(["packages/pi/index.ts", "packages/pi/utils.ts", "docs/spec/PLAN_MODE.md", "docs/plan/task/README.md"]);
		const exists = (_cwd: string, path: string): boolean => existing.has(path);
		assert.deepEqual(
			selectPlanImpactPaths(
				".",
				"Change packages/pi/index.ts and docs/plan/task/README.md",
				"docs/plan/task/README.md",
				"Target files: packages/pi/utils.ts, docs/spec/PLAN_MODE.md, packages/pi/index.ts",
				[],
				exists,
				3,
			),
			["packages/pi/index.ts", "packages/pi/utils.ts", "docs/spec/PLAN_MODE.md"],
		);
	});

	it("can select a single impact path with a limit", () => {
		const exists = (_cwd: string, path: string): boolean => path === "packages/pi/index.ts";
		assert.deepEqual(
			selectPlanImpactPaths(".", "Change packages/pi/index.ts", "docs/plan/task/README.md", undefined, [], exists, 1),
			["packages/pi/index.ts"],
		);
		assert.deepEqual(
			selectPlanImpactPaths(".", "No source file here", "docs/plan/task/README.md", undefined, [], exists, 1),
			[],
		);
	});

	it("detects explicit bracket refs and formats reference expansion summaries", () => {
		assert.equal(hasExplicitBracketReferences("Update [[PLAN_MODE]]"), true);
		assert.equal(hasExplicitBracketReferences("Update PLAN_MODE"), false);
		assert.equal(hasLikelyFuzzyReferences("Update PLAN_MODE"), true);
		assert.equal(hasLikelyFuzzyReferences("Update docs/spec/PLAN_MODE.md"), true);
		assert.equal(hasLikelyFuzzyReferences("Update `hooks docs`"), true);
		assert.equal(hasLikelyFuzzyReferences("hello world"), false);

		const summary = formatReferenceExpansionSummary({
			refs: [
				{
					query: "PLAN_MODE",
					ambiguous: true,
					omitted: 2,
					candidates: [
						{ path: "docs/spec/PLAN_MODE.md", score: 118 },
						{ path: "docs/test/MANUAL_SMOKE.md", title: "Plan Mode", score: 91 },
					],
					impact: { related: [{ path: "docs/spec/PLAN_MODE.md" }, { path: "packages/pi/extensions/plan-mode/index.ts" }] },
				},
			],
		});
		assert.match(summary, /Reference expansion/);
		assert.match(summary, /PLAN_MODE: ambiguous; omitted=2/);
		assert.match(summary, /docs\/spec\/PLAN_MODE\.md score=118/);
		assert.match(summary, /docs\/test\/MANUAL_SMOKE\.md#Plan Mode score=91/);
		assert.match(summary, /impact=docs\/spec\/PLAN_MODE\.md, packages\/pi\/extensions\/plan-mode\/index\.ts/);
		assert.equal(formatReferenceExpansionSummary({ refs: [] }), "");
	});

	it("formats compact impact summaries with top related items", () => {
		const summary = formatCompactImpactSummary("packages/pi/index.ts", {
			impact: {
				groups: {
					docs: { items: [{ path: "docs/spec/PLAN_MODE.md" }] },
					tests: { items: [{ path: "packages/pi/test/plan-mode-utils.test.ts" }] },
					files: { items: [{ path: "packages/pi/index.ts" }, { path: "packages/pi/utils.ts" }] },
					commands: { items: [] },
					events: { items: [] },
				},
				related: [
					{ path: "packages/pi/index.ts", impactScore: 100, reasons: ["changed-file"] },
					{ path: "docs/spec/PLAN_MODE.md", impactScore: 93.2, reasons: ["incoming:implemented_by", "semantic_similarity"] },
					{ path: "packages/pi/test/plan-mode-utils.test.ts", impactScore: 75, reasons: ["verified_by"] },
				],
			},
		});
		assert.match(summary, /changed=packages\/pi\/index\.ts/);
		assert.match(summary, /docs=1; tests=1; files=2/);
		assert.match(summary, /docs\/spec\/PLAN_MODE\.md score=93\.2 reasons=incoming:implemented_by\+semantic_similarity/);
		assert.match(summary, /packages\/pi\/test\/plan-mode-utils\.test\.ts score=75 reasons=verified_by/);
	});
});

describe("plan-mode tool settings", () => {
	it("parses and resolves extra Plan Mode tools against installed tools", () => {
		assert.deepEqual(parsePlanModeExtraTools("ctx_search, ctx_execute_file, ctx_search, bad tool, custom_tool"), ["ctx_search", "ctx_execute_file", "custom_tool"]);
		const resolved = resolvePlanModeTools("ctx_search,missing_tool", ["read", "bash", "edit", "write", "grep", "find", "ls", "ctx_search"]);
		assert.deepEqual(resolved, ["read", "bash", "edit", "write", "grep", "find", "ls", "ctx_search"]);
		assert(!resolved.includes("questionnaire"));
		assert(!resolved.includes("missing_tool"));
	});

	it("injects the resolved Plan Mode tool list into the full prompt", () => {
		const prompt = buildPlanModeContextPrompt(false, ["read", "bash", "ctx_search"], "project-memory");
		assert.match(prompt, /Allowed tools: read, bash, ctx_search/);
		assert.match(prompt, /Markdown planning documents within approved plan\/report roots/);
		assert.match(prompt, /Additional exact Markdown targets require explicit user approval/);
		assert.match(prompt, /no UI means deny/);
		assert.match(prompt, /Unknown simple commands require interactive once\/session approval/);
		assert.match(prompt, /project-memory\/plan/);
		assert.match(prompt, /questionnaire/);
		assert.match(prompt, /focused query and README indexes/);
		assert.match(prompt, /Run impact review/);
		assert.match(prompt, /stop until the user chooses Execute/);
		assert.match(prompt, /Forbidden: source\/code\/config mutation/);
		assert.doesNotMatch(prompt, /checkpoint files/);
		assert.doesNotMatch(prompt, /Do NOT attempt to make changes/);
	});
});

describe("plan-mode context reminders", () => {

	it("builds a compact Plan Mode reminder after the full prompt", () => {
		const fullPrompt = buildPlanModeContextPrompt(false);
		const compactPrompt = buildPlanModeContextPrompt(true);

		assert.match(fullPrompt, /You are in Plan Mode/);
		assert.match(fullPrompt, /1\. Check for a matching active plan/);
		assert.match(fullPrompt, /2\. Reuse loaded memory and the documentation map/);
		assert.match(fullPrompt, /4\. Run impact review/);
		assert.doesNotMatch(fullPrompt, /Explore relevant files thoroughly/);
		assert.match(compactPrompt, /Compact reminder/);
		assert.match(compactPrompt, /Keep source, code, and config unchanged/);
		assert.doesNotMatch(compactPrompt, /checkpoint files/);
		assert.ok(compactPrompt.length < fullPrompt.length / 2);
		for (const prompt of [fullPrompt, compactPrompt]) {
			assert.match(prompt, /## Evidence only if.*no N\/A stub/);
			assert.match(prompt, /E1 \[Confirmed\].*source:.*affects:/);
			assert.match(prompt, /Complete all verifiable codebase, docs, caller, and impact investigation before presenting the saved plan/);
			assert.match(prompt, /Reserve the ## Discussion Queue for user-owned product, UX, or policy decisions, not facts you can verify/);
			assert.match(prompt, /Unverified.*gap:.*next check/);
			assert.match(prompt, /Evidence is advisory and never blocks approval/);
			assert.doesNotMatch(prompt, /Unverified blocking/);
			assert.match(prompt, /Ruling out B does not prove A; Discussion Queue answers are not technical proof/);
			assert.match(prompt, /writable ownership.*per-step checks/);
			assert.match(prompt, /solo rereads are not independent/);
		}
	});


	it("drops legacy persisted compaction resume prompts instead of replaying them", () => {
		const context = new ContextShapingController();
		const legacy = {
			compactionInFlight: true,
			lastCompactionEntryCount: 100,
			pendingResumePrompt: "Continue the following Plan Mode request after planning-focused compaction.",
			pendingResumeReason: "plan-mode-compaction-resume",
			shapePending: false,
			fullPromptInjected: true,
			advisoryContextStatus: "pending" as const,
		};
		context.restore(legacy);
		const snapshot = context.snapshot();
		for (const key of ["compactionInFlight", "lastCompactionEntryCount", "pendingResumePrompt", "pendingResumeReason"]) {
			assert.equal(Object.hasOwn(snapshot, key), false);
		}
		assert.equal(snapshot.advisoryContextStatus, "pending");
		assert.equal(snapshot.fullPromptInjected, true);
	});

	it("uses the current hook prompt instead of a stale preceding transcript request", () => {
		const selection = selectLatestPlanningRequest({
			currentRequest: "직전 사용자 요청 A",
			latestUserText: "현재 제출한 요청 B",
		});

		assert.deepEqual(selection, {
			request: "현재 제출한 요청 B",
			pendingInlineRequest: undefined,
			changed: true,
		});
	});

	it("keeps inline /dd:plan requests authoritative until their synthetic user message arrives", () => {
		const waiting = selectLatestPlanningRequest({
			currentRequest: "플랜",
			pendingInlineRequest: "플랜",
			latestUserText: "이전 대화 메시지",
		});
		assert.deepEqual(waiting, { request: "플랜", pendingInlineRequest: "플랜", changed: false });

		const delivered = selectLatestPlanningRequest({
			currentRequest: "플랜",
			pendingInlineRequest: "플랜",
			latestUserText: "플랜",
		});
		assert.deepEqual(delivered, { request: "플랜", pendingInlineRequest: undefined, changed: true });
	});

	it("ignores Plan Mode runtime follow-up messages when selecting the latest request", () => {
		assert.equal(isPlanModeRuntimeRequest("[PLAN MODE ACTIVE]\nStay in planning"), true);
		assert.equal(isPlanModeRuntimeRequest("Load the dotdotgod project memory."), false);
		assert.equal(isPlanModeRuntimeRequest("Continue the following Plan Mode request after planning-focused compaction."), true);
		assert.deepEqual(
			selectLatestPlanningRequest({
				currentRequest: "현재 요청",
				latestUserText: "Continue the latest Plan Mode request after planning-focused compaction.",
			}),
			{ request: "현재 요청", pendingInlineRequest: undefined, changed: false },
		);
	});

});

describe("plan-mode context shaping trigger", () => {
	it("runs the initial shaping check only for active non-execution planning turns", () => {
		assert.equal(shouldShapePlanningContextOnAgentStart({ mode: "planning", planningContextShapePending: true }), true);
		assert.equal(shouldShapePlanningContextOnAgentStart({ mode: "off", planningContextShapePending: true }), false);
		assert.equal(shouldShapePlanningContextOnAgentStart({ mode: "executing", planningContextShapePending: true }), false);
		assert.equal(shouldShapePlanningContextOnAgentStart({ mode: "reviewing", planningContextShapePending: true }), false);
		assert.equal(shouldShapePlanningContextOnAgentStart({ mode: "planning", planningContextShapePending: false }), false);
	});
});

describe("plan-mode plan choice trigger", () => {
	it("asks after every active plan file create or update", () => {
		assert.equal(shouldPromptForPlanChoice({ mode: "planning", hasUI: true, pendingPlanChoicePath: "docs/plan/task/README.md" }), true);
		assert.equal(shouldPromptForPlanChoice({ mode: "planning", hasUI: true }), false);
		assert.equal(shouldPromptForPlanChoice({ mode: "executing", hasUI: true, pendingPlanChoicePath: "docs/plan/task/README.md" }), false);
		assert.equal(shouldPromptForPlanChoice({ mode: "reviewing", hasUI: true, pendingPlanChoicePath: "docs/plan/task/README.md" }), false);
		assert.equal(shouldPromptForPlanChoice({ mode: "planning", hasUI: false, pendingPlanChoicePath: "docs/plan/task/README.md" }), false);
	});

	it("suppresses the chooser for inline planning follow-up turns", () => {
		assert.equal(
			shouldPromptForPlanChoice({
				mode: "planning",
				hasUI: true,
				pendingPlanChoicePath: "docs/plan/task/README.md",
				suppressPlanChoice: true,
			}),
			false,
		);
	});

});

describe("plan-mode todo extraction", () => {
	it("extracts concrete numbered plan items", () => {
		const todos = extractTodoItems(`Plan:\n1. Update docs/test/README.md\n2. Run pnpm run verify\n3. Archive completed plan`);
		assert.deepEqual(
			todos.map((todo) => todo.text),
			["Update docs/test/README.md", "Run pnpm run verify", "Archive completed plan"],
		);
	});

	it("keeps concrete multilingual and inline-code steps while ignoring structural placeholders", () => {
		const todos = extractTodoItems("Plan:\n1. <step 1>\n2. [TODO]\n3. 실행/유지/수정 선택 프롬프트 버그 수정\n4. 빌드\n5. `context.ts` 수정\n6. **Add tests** for the plan");
		assert.deepEqual(todos.map(todo => todo.text), ["실행/유지/수정 선택 프롬프트 버그 수정", "빌드", "context.ts 수정", "Add tests for the plan"]);
	});

	it("does not process quoted or fenced completion markers", () => {
		const todos = extractTodoItems("Plan:\n1. Update docs");
		assert.equal(markCompletedSteps("> [DONE:1]\n`[DONE:1]`\n~~~text\n[DONE:1]\n~~~", todos), 0);
		assert.equal(todos[0]?.completed, false);
	});

	it("requires a Plan section", () => {
		assert.deepEqual(extractTodoItems("1. Update docs\n2. Run tests"), []);
	});
});

describe("plan-mode done markers", () => {
	it("marks matching items complete case-insensitively", () => {
		const items: TodoItem[] = [
			{ step: 1, text: "One", completed: false },
			{ step: 2, text: "Two", completed: false },
		];
		assert.equal(markCompletedSteps("[done:2] [DONE:9]", items), 2);
		assert.deepEqual(
			items.map((item) => item.completed),
			[false, true],
		);
	});
});

describe("alternate documentation root Plan Mode policy", () => {
	it("accepts safe configured-root markdown and renders the durable path", () => {
		const root = mkdtempSync(join(tmpdir(), "dotdotgod-plan-root-"));
		const policy = { commands: [], markdown: { allow: [], deny: [] } };
		const roots = ["project-memory/plan/**", "project-memory/archive/report/**"];
		assert.equal(markdownDecision(root, "project-memory/plan/task/README.md", roots, policy), "allow");
		assert.equal(markdownDecision(root, "../project-memory/plan/task/README.md", roots, policy), "deny");
		assert.equal(markdownDecision(root, "notes/README.md", roots, policy), "approval");
		const prompt = buildPlanModeContextPrompt(false, undefined, "project-memory");
		assert.match(prompt, /project-memory\/plan\/<task-slug>\/README\.md/);
		assert.doesNotMatch(prompt, /docs\/plan\/<task-slug>/);
	});
});

describe("resolved alternate-root plan execution policy", () => {
	it("propagates plan/archive identity through resolution, tracking, context, and guards", () => {
		configureDocumentationPaths("project-memory");
		try {
			assert.equal(getCurrentPlanReadmePath("project-memory/plan/task/VERIFICATION.md"), "project-memory/plan/task/README.md");
			assert.match(buildPlanModeRequestFraming("Execute the active plan"), /project-memory\/plan/);
			assert.equal(shouldTrackImpactPath("project-memory/plan/task/README.md"), false);
			const artifact = new PlanArtifactController();
			artifact.markTouched("project-memory/plan/task/README.md");
			assert.equal(artifact.inferPlanPath(), "project-memory/plan/task/README.md");
		} finally {
			configureDocumentationPaths("docs");
		}
	});
});
