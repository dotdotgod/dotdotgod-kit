export interface TodoItem {
	step: number;
	text: string;
	completed: boolean;
}

function cleanStepText(text: string): string {
	const cleaned = text.replace(/\*{1,2}([^*]+)\*{1,2}/g, "$1").replace(/`+([^`]+)`+/g, "$1").replace(/\s+/g, " ").trim();
	return cleaned.length > 200 ? `${cleaned.slice(0, 199)}…` : cleaned;
}

function isStructuralPlaceholderStep(text: string): boolean {
	return !/[\p{L}\p{N}]/u.test(text) || /^<[^>]+>$|^\[(?:todo|tbd|placeholder)\]$/i.test(text);
}

export function* scanMarkdownLines(markdown: string) {
	let fence: string | undefined;
	for (const line of markdown.split(/\r?\n/)) {
		if (fence) {
			const close = line.match(/^ {0,3}(`{3,}|~{3,})[ \t]*$/)?.[1];
			if (close && close[0] === fence[0] && close.length >= fence.length) {
				fence = undefined;
				yield { kind: "close", line } as const;
			} else yield { kind: "code", line } as const;
			continue;
		}
		const [, marker, info = ""] = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/) ?? [];
		if (marker && (marker[0] !== "`" || !info.includes("`"))) {
			fence = marker;
			yield { kind: "open", line, language: info.trim().toLowerCase() } as const;
		} else yield { kind: "text", line } as const;
	}
}

export function extractTodoItems(message: string): TodoItem[] {
	const items: TodoItem[] = [];
	let inPlan = false;
	for (const { kind, line } of scanMarkdownLines(message)) {
		if (kind !== "text") continue;
		if (!inPlan) {
			inPlan = /^(?:#{1,6}\s+)?[ \t]*\*{0,2}Plan:\*{0,2}[ \t]*$/i.test(line);
			continue;
		}
		if (/^#{1,6}\s+/.test(line)) break;
		const raw = /^\s*\d+[.)][ \t]+(.+)$/.exec(line)?.[1];
		if (!raw || /^\s*-\s/.test(raw)) continue;
		const text = cleanStepText(raw);
		if (!isStructuralPlaceholderStep(text)) items.push({ step: items.length + 1, text, completed: false });
	}
	return items;
}

function extractDoneSteps(message: string): number[] {
	const steps: number[] = [];
	for (const { kind, line } of scanMarkdownLines(message)) {
		if (kind !== "text" || /^\s*>/.test(line)) continue;
		const prose = line.replace(/(`+)(?!`)[^\n]*?(?<!`)\1(?!`)/g, "");
		for (const match of prose.matchAll(/\[DONE:(\d+)\]/gi)) {
			const step = Number(match[1]);
			if (Number.isSafeInteger(step)) steps.push(step);
		}
	}
	return steps;
}

export function markCompletedSteps(text: string, items: TodoItem[]): number {
	const doneSteps = extractDoneSteps(text);
	for (const step of doneSteps) {
		const item = items.find((t) => t.step === step);
		if (item) item.completed = true;
	}
	return doneSteps.length;
}
