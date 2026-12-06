import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { canonicalPath, planWriteTarget } from "../policy/markdown.ts";
import { PLAN_DIRECTORY, isActivePlanPath, isActivePlanMarkdownPath } from "../runtime/paths.ts";
import { getCurrentPlanReadmePath } from "../plans.ts";

function strictlyInside(root: string, path: string): boolean {
	const rel = relative(root, path);
	return rel !== "" && !isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`);
}

export function resolveValidatedPlanPath(cwd: string, candidate?: string): { planPath: string; target: string } | undefined {
	if (!PLAN_DIRECTORY || !candidate || /[\x00-\x1f\x7f-\x9f]/.test(candidate)) return undefined;
	const planPath = candidate.trim().replace(/^@/, "").replaceAll("\\", "/").replace(/^\.\//, "");
	const prefix = `${PLAN_DIRECTORY}/`;
	if (!planPath.startsWith(prefix) || !/^[a-z0-9]+(?:-[a-z0-9]+)*\/README\.md$/.test(planPath.slice(prefix.length))) return undefined;
	try {
		const workspace = canonicalPath(cwd, ".");
		const plans = canonicalPath(cwd, PLAN_DIRECTORY);
		const target = canonicalPath(cwd, planPath);
		if (strictlyInside(workspace, plans) && strictlyInside(plans, target)) return { planPath, target };
	} catch { /* An unresolved path is not reviewable. */ }
	return undefined;
}

export function validatePlanPath(cwd: string, candidate?: string): string | undefined {
	return resolveValidatedPlanPath(cwd, candidate)?.planPath;
}

export function isValidTouchedPlanPath(cwd: string, path: string): boolean {
	if (isAbsolute(path) || /[\\\x00-\x1f\x7f-\x9f]/.test(path) || path.split("/").includes("..") || !isActivePlanMarkdownPath(cwd, path)) return false;
	try {
		const root = canonicalPath(cwd, PLAN_DIRECTORY);
		return strictlyInside(canonicalPath(cwd, "."), root) && strictlyInside(root, canonicalPath(cwd, path));
	} catch { return false; }
}

function existingPlanPath(cwd: string, candidate?: string): string | undefined {
	const file = resolveValidatedPlanPath(cwd, candidate);
	return file && existsSync(file.target) ? file.planPath : undefined;
}

export function findExistingPlanReadme(cwd: string, candidate: string): string | undefined {
	if (/[\x00-\x1f\x7f-\x9f]/.test(candidate)) return;
	const path = candidate.trim().replace(/^@/, "").replaceAll("\\", "/").replace(/^\.\//, "");
	const prefix = `${PLAN_DIRECTORY}/`;
	const slug = path.startsWith(prefix) ? path.slice(prefix.length).match(/^([a-z0-9]+(?:-[a-z0-9]+)*)\/?$/)?.[1] : undefined;
	if (slug) return existingPlanPath(cwd, `${prefix}${slug}/README.md`);
	const planPath = getCurrentPlanReadmePath(path);
	if (path !== planPath && (!isValidTouchedPlanPath(cwd, path) || !existsSync(resolve(cwd, path)))) return;
	return existingPlanPath(cwd, planPath);
}

export interface FreshPlan { requestKey: string; path?: string; saved: boolean }

const maxFreshSlugLength = 64;
const reservedFreshSlug = /^(?:task-slug|your-task-slug|example-slug|review-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

function existsAt(path: string): boolean {
	try { lstatSync(path); return true; }
	catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
		return false;
	}
}

export function planDestinationOccupied(target: string): boolean {
	return existsAt(dirname(target)) || existsAt(target);
}

export function selectFreshPlanPath(root: string, path: string, target: string | undefined): { path: string } | { reason: string } {
	const parts = relative(resolve(root, PLAN_DIRECTORY), resolve(root, path)).split(sep);
	const [slug, file] = parts;
	const guidance = `Write only ${PLAN_DIRECTORY}/<task-slug>/README.md with a descriptive ASCII kebab-case slug (at most ${maxFreshSlugLength} characters), not a placeholder or review UUID.`;
	if (parts.length !== 2 || file !== "README.md" || !slug || slug.length > maxFreshSlugLength
		|| !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || reservedFreshSlug.test(slug)) return { reason: guidance };
	const directory = `${PLAN_DIRECTORY}/${slug}`;
	const candidate = `${directory}/README.md`;
	if (planDestinationOccupied(resolve(root, candidate))) {
		const base = slug.replace(/-\d+$/, "");
		const collision = `Plan directory ${directory} already exists and was not overwritten.`;
		for (let n = 2; n <= 99; n++) {
			const suffix = `-${n}`;
			const next = `${PLAN_DIRECTORY}/${base.slice(0, maxFreshSlugLength - suffix.length).replace(/-+$/, "")}${suffix}/README.md`;
			if (!planDestinationOccupied(resolve(root, next)) && planWriteTarget(root, next, PLAN_DIRECTORY)) {
				return { reason: `${collision} Retry write with a new path such as ${next}.` };
			}
		}
		return { reason: `${collision} Retry write with a more specific slug.` };
	}
	return target === resolve(root, candidate) ? { path: candidate } : { reason: guidance };
}

export interface PlanArtifactSnapshot {
	freshPlan?: FreshPlan;
	currentPlanPath?: string;
	pendingReviewPath?: string;
	lastPlanningRequest?: string;
	pendingInlinePlanningRequest?: string;
	touchedPlanPaths: string[];
}

export class PlanArtifactController {
	currentPlanPath: string | undefined;
	pendingReviewPath: string | undefined;
	lastPlanningRequest: string | undefined;
	pendingInlinePlanningRequest: string | undefined;
	touchedPlanPaths: string[] = [];
	freshPlan: FreshPlan | undefined;

	beginFreshPlan(cwd: string, request: string): FreshPlan {
		try {
			if (!PLAN_DIRECTORY) throw new Error("No safe plan directory is configured.");
			let probe = `${PLAN_DIRECTORY}/fresh-plan-probe`;
			for (let n = 2; existsAt(resolve(cwd, probe)); n++) probe = `${PLAN_DIRECTORY}/fresh-plan-probe-${n}`;
			if (!planWriteTarget(cwd, `${probe}/README.md`, PLAN_DIRECTORY)) throw new Error("Unsafe plan root");
		} catch (cause) {
			throw new Error(`Active plan root is not a writable plan destination: ${PLAN_DIRECTORY}`, { cause });
		}
		const requestKey = createHash("sha256").update(request.trim()).digest("hex");
		if (this.freshPlan?.requestKey === requestKey) {
			const { path } = this.freshPlan;
			if (path && !planWriteTarget(cwd, path, PLAN_DIRECTORY)) throw new Error(`Plan path is not a writable plan destination: ${path}`);
			return this.freshPlan;
		}
		return this.freshPlan = { requestKey, saved: false };
	}

	resetForPlanningRequest(request?: string): void {
		this.lastPlanningRequest = request;
		this.pendingInlinePlanningRequest = request;
		this.pendingReviewPath = undefined;
	}

	resetForFreshPlanning(): void {
		this.freshPlan = undefined;
		this.currentPlanPath = undefined;
		this.pendingReviewPath = undefined;
		this.pendingInlinePlanningRequest = undefined;
	}

	markTouched(path: string): void {
		if (!this.touchedPlanPaths.includes(path)) {
			this.touchedPlanPaths = [...this.touchedPlanPaths, path].slice(-12);
		}
	}

	setActivePlan(path: string | undefined, preserveApproved = false): void {
		if (!preserveApproved) this.currentPlanPath = path;
		this.pendingReviewPath = path;
	}

	setActivePlanFromMarkdownPath(path: string, preserveApproved = false): void {
		this.setActivePlan(getCurrentPlanReadmePath(path) ?? this.currentPlanPath, preserveApproved);
	}

	get boundPlanPath(): string | undefined {
		return this.pendingReviewPath ?? (this.freshPlan?.saved ? this.freshPlan.path : this.currentPlanPath);
	}

	inferPlanPath(): string | undefined {
		return (
			this.boundPlanPath ??
			getCurrentPlanReadmePath(
				this.touchedPlanPaths.find(isActivePlanPath) ?? "",
			)
		);
	}

	listActivePlanReadmes(cwd: string): string[] {
		try {
			if (!PLAN_DIRECTORY) return [];
			const root = canonicalPath(cwd, PLAN_DIRECTORY);
			if (root !== resolve(canonicalPath(cwd, "."), PLAN_DIRECTORY)) return [];
			return readdirSync(root, { withFileTypes: true })
				.filter((entry) => entry.isDirectory() && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(entry.name))
				.map((entry) => `${PLAN_DIRECTORY}/${entry.name}/README.md`)
				.filter((path) => existingPlanPath(cwd, path));
		} catch {
			return [];
		}
	}

	loadExistingPlanPath(cwd: string, candidate: string, preserveApproved = false): string | undefined {
		const planPath = findExistingPlanReadme(cwd, candidate);
		if (!planPath) return undefined;
		if (this.freshPlan?.path !== planPath) this.freshPlan = undefined;
		this.setActivePlan(planPath, preserveApproved);
		return planPath;
	}

	snapshot(): PlanArtifactSnapshot {
		return {
			...(this.freshPlan && { freshPlan: { ...this.freshPlan } }),
			...(this.currentPlanPath ? { currentPlanPath: this.currentPlanPath } : {}),
			...(this.pendingReviewPath ? { pendingReviewPath: this.pendingReviewPath } : {}),
			...(this.lastPlanningRequest ? { lastPlanningRequest: this.lastPlanningRequest } : {}),
			...(this.pendingInlinePlanningRequest ? { pendingInlinePlanningRequest: this.pendingInlinePlanningRequest } : {}),
			touchedPlanPaths: [...this.touchedPlanPaths],
		};
	}

	restore(snapshot: PlanArtifactSnapshot | undefined): void {
		if (!snapshot) return;
		this.freshPlan = snapshot.freshPlan && { ...snapshot.freshPlan };
		this.currentPlanPath = snapshot.currentPlanPath;
		this.pendingReviewPath = snapshot.pendingReviewPath;
		this.lastPlanningRequest = snapshot.lastPlanningRequest;
		this.pendingInlinePlanningRequest = snapshot.pendingInlinePlanningRequest;
		this.touchedPlanPaths = [...snapshot.touchedPlanPaths];
	}
}
