import type { Theme } from "@earendil-works/pi-coding-agent";
import { getMarkdownTheme } from "@earendil-works/pi-coding-agent";
import { Key, Markdown, matchesKey, truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import {
	PLAN_REVIEW_ACTIONS,
	formatPlanReviewCounts,
	getNextPlanReviewActionIndex,
	getPlanReviewActionChoice,
	getPlanReviewBodyViewportLines,
	getPlanReviewScrollState,
	getPlanReviewVisibleBodyLines,
	type PlanEvidenceSummary,
	type PlanReviewChoice,
} from "../plans.ts";

function getPlanReviewBodyLineCount(): number {
	return getPlanReviewVisibleBodyLines(process.stdout.rows);
}

function getSafeCustomComponentWidth(width: number): number {
	const requestedWidth = Number.isFinite(width) ? Math.floor(width) : 80;
	const terminalWidth = process.stdout.columns && process.stdout.columns > 0 ? process.stdout.columns : requestedWidth;
	return Math.max(20, Math.min(requestedWidth, terminalWidth) - 2);
}

function getCustomComponentScrollOffset(currentOffset: number, data: string, visibleLines: number): number | undefined {
	let wheel = 0;
	// Strip ESC before matching the printable terminal mouse-report payload.
	const reports = data.split("\u001b").slice(1);
	if (reports.some(report => /^\[<64;\d+;\d+[mM]/.test(report) || report.startsWith("[M`"))) wheel = -3;
	else if (reports.some(report => /^\[<65;\d+;\d+[mM]/.test(report) || report.startsWith("[Ma"))) wheel = 3;
	if (wheel !== 0) return Math.max(0, currentOffset + wheel);
	if (matchesKey(data, Key.up)) return Math.max(0, currentOffset - 1);
	if (matchesKey(data, Key.down)) return currentOffset + 1;
	if (matchesKey(data, Key.home)) return 0;
	if (matchesKey(data, Key.end)) return Number.MAX_SAFE_INTEGER;
	if (matchesKey(data, Key.pageUp)) return Math.max(0, currentOffset - visibleLines);
	if (matchesKey(data, Key.pageDown)) return currentOffset + visibleLines;
	return undefined;
}

function renderMarkdownLines(markdown: string, width: number): string[] {
	return new Markdown(markdown, 0, 0, getMarkdownTheme())
		.render(width)
		.map((line) => visibleWidth(line) > width ? truncateToWidth(line, width) : line);
}

export class PlanReviewComponent {
	private offset = 0;
	private selectedActionIndex = 0;
	private cachedWidth?: number;
	private cachedMarkdownLines?: string[];
	private readonly markdown: string;
	private readonly counts: string;
	private actionLineCount = 1;
	private readonly theme: Theme;
	private readonly done: (choice: PlanReviewChoice | undefined) => void;

	constructor(
		markdown: string, todoCount: number, theme: Theme, done: (choice: PlanReviewChoice | undefined) => void,
		verificationCount?: number, options?: { evidence?: PlanEvidenceSummary; omitEmptySteps?: boolean },
	) {
		this.markdown = markdown;
		this.counts = formatPlanReviewCounts(todoCount, verificationCount, " · ", options?.evidence, options?.omitEmptySteps);
		this.theme = theme;
		this.done = done;
	}

	handleInput(data: string): void {
		const visibleLines = getPlanReviewBodyLineCount() - this.actionLineCount + 1;
		const nextOffset = getCustomComponentScrollOffset(this.offset, data, visibleLines);
		if (nextOffset !== undefined) {
			this.offset = nextOffset;
			this.invalidate();
			return;
		}
		if (matchesKey(data, Key.left) || matchesKey(data, Key.shift("tab"))) this.selectedActionIndex = getNextPlanReviewActionIndex(this.selectedActionIndex, -1);
		else if (matchesKey(data, Key.right) || matchesKey(data, Key.tab)) this.selectedActionIndex = getNextPlanReviewActionIndex(this.selectedActionIndex, 1);
		else if (matchesKey(data, Key.enter) || matchesKey(data, Key.return)) this.done(getPlanReviewActionChoice(this.selectedActionIndex));
		else if (data === "e" || data === "E") this.done("execute");
		else if (data === "s" || data === "S") this.done("stay");
		else if (data === "r" || data === "R") this.done("refine");
		else if (data === "c" || data === "C" || matchesKey(data, Key.escape) || matchesKey(data, Key.ctrl("c"))) this.done("cancel");
		this.invalidate();
	}

	render(width: number): string[] {
		const safeWidth = getSafeCustomComponentWidth(width);
		const bodyLines = this.getMarkdownLines(safeWidth);
		const actions = this.renderActionBar(safeWidth);
		this.actionLineCount = actions.length;
		const visibleLines = getPlanReviewBodyLineCount() - actions.length + 1;
		const scroll = getPlanReviewScrollState(this.offset, bodyLines.length, visibleLines);
		this.offset = scroll.offset;
		const th = this.theme;
		const title = th.fg("borderAccent", "──") + th.fg("accent", ` Plan Mode Review${this.counts ? ` (${this.counts})` : ""} `);
		const titleWidth = visibleWidth(title);
		const controls = `↑/↓ PgUp/PgDn Home/End scroll · ←/→ Tab select · Enter confirm · e/s/r/c shortcuts`;
		const status = `${scroll.offset + Math.min(bodyLines.length, 1)}-${Math.min(bodyLines.length, scroll.offset + visibleLines)} / ${bodyLines.length}`;
		const lines = [
			titleWidth <= safeWidth ? title + th.fg("borderAccent", "─".repeat(safeWidth - titleWidth)) : truncateToWidth(title, safeWidth),
			truncateToWidth(th.fg("dim", controls), safeWidth),
			truncateToWidth(th.fg("dim", `Scroll: ${status}${scroll.canScrollDown ? " · more below" : ""}`), safeWidth),
			truncateToWidth(th.fg("borderMuted", "─".repeat(safeWidth)), safeWidth),
			...getPlanReviewBodyViewportLines(bodyLines, scroll.offset, visibleLines),
			truncateToWidth(th.fg("borderMuted", "─".repeat(safeWidth)), safeWidth),
			...actions,
			truncateToWidth(th.fg("dim", controls), safeWidth),
		];
		return lines.map((line) => visibleWidth(line) > safeWidth ? truncateToWidth(line, safeWidth) : line);
	}

	invalidate(): void {
		delete this.cachedWidth;
		delete this.cachedMarkdownLines;
	}

	private renderActionBar(width: number): string[] {
		const style = (label: string, index: number) => index === this.selectedActionIndex
			? this.theme.fg("accent", this.theme.bold(label)) : this.theme.fg("muted", label);
		const full = PLAN_REVIEW_ACTIONS.map((action, index) => {
			const marker = index === this.selectedActionIndex ? "▶ " : "  ";
			return style(`[ ${marker}${action.label} (${action.shortcut}) ]`, index);
		}).join(" ");
		if (visibleWidth(full) <= width) return [full];
		const compact = PLAN_REVIEW_ACTIONS.map((action, index) => {
			const marker = index === this.selectedActionIndex ? "▶ " : "";
			return style(marker + (action.choice === "stay" ? "Stay" : action.label), index);
		}).join(" · ");
		return wrapTextWithAnsi(compact, width);
	}

	private getMarkdownLines(width: number): string[] {
		if (this.cachedMarkdownLines && this.cachedWidth === width) return this.cachedMarkdownLines;
		this.cachedWidth = width;
		this.cachedMarkdownLines = renderMarkdownLines(this.markdown, width);
		return this.cachedMarkdownLines;
	}
}
