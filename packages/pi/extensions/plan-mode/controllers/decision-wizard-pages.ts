import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";

/** Native ExtensionSelectorComponent renders every title/option line, without a viewport. */
type PageAction<T> = { kind: "item"; choice: T } | { kind: "more" | "previous" | "continue" | "moreActions" | "previousActions" | "again" | "cancel" };

export async function selectWizardPage<T>(
	ctx: ExtensionContext,
	text: string,
	choices: readonly T[],
	isCurrent: () => boolean,
	labelOf: (choice: T) => string = String,
	onReviewPreview?: () => void,
): Promise<T | undefined> {
	let offset = 0;
	let choiceOffset = 0;
	let reading = true;
	let geometry = "";
	while (isCurrent()) {
		const width = process.stdout.columns || 80;
		const height = process.stdout.rows || 24;
		// Native borders, spacers and key hints need eight rows (more on narrow terminals).
		if (width < 40 || height < 18) {
			ctx.ui.notify("Enlarge the terminal to at least 40 columns and 18 rows to review decisions safely.", "warning");
			return undefined;
		}
		const nextGeometry = `${width}:${height}`;
		if (geometry && geometry !== nextGeometry) { offset = 0; reading = true; }
		geometry = nextGeometry;
		const resized = () => (process.stdout.columns || 80) !== width || (process.stdout.rows || 24) !== height;
		const lines = wrapTextWithAnsi(text, width - 4);
		const capacity = Math.max(1, height - 16);
		const end = Math.min(lines.length, offset + capacity);
		const hasMore = end < lines.length;
		const title = `Review ${offset + 1}-${end}/${lines.length}\n${lines.slice(offset, end).join("\n")}`;
		// All content must be traversed before actions (especially batch confirmation).
		const offered = new Map<string, PageAction<T>>();
		if (reading && (hasMore || offset > 0)) {
			offered.set(hasMore ? "Read more" : "Continue", { kind: hasMore ? "more" : "continue" });
			if (offset > 0) offered.set("Previous page", { kind: "previous" });
			offered.set("Cancel", { kind: "cancel" });
		} else {
			reading = false;
			const batch = choices.slice(choiceOffset, choiceOffset + 3);
			batch.forEach((choice, index) => offered.set(
				truncateToWidth(`${onReviewPreview ? "" : `${choiceOffset + index + 1}. `}${labelOf(choice).replace(/\s+/g, " ")}`, width - 4),
				{ kind: "item", choice },
			));
			if (choiceOffset + batch.length < choices.length) offered.set("More actions", { kind: "moreActions" });
			if (choiceOffset > 0) offered.set("Previous actions", { kind: "previousActions" });
			if (offset > 0) offered.set("Read again", { kind: "again" });
			if (!onReviewPreview && !batch.some(choice => labelOf(choice) === "Cancel")) offered.set("Cancel", { kind: "cancel" });
		}
		onReviewPreview?.();
		const selected = await ctx.ui.select(title, [...offered.keys()]);
		const action = selected === undefined ? undefined : offered.get(selected);
		if (!isCurrent() || !action || action.kind === "cancel") return undefined;
		if (resized()) continue;
		switch (action.kind) {
			case "item": return action.choice;
			case "more": offset = end; break;
			case "previous": offset = Math.max(0, offset - capacity); break;
			case "continue": reading = false; break;
			case "moreActions": choiceOffset += 3; break;
			case "previousActions": choiceOffset = Math.max(0, choiceOffset - 3); break;
			case "again": offset = 0; reading = true; break;
		}
	}
	return undefined;
}
