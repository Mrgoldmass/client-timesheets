import { App, getLinkpath, TFile } from "obsidian";
import { BlockTime, clock, dayKey, parseBlocks, parseDayLogs, parseTime, Skipped, TimeEntry } from "./core";
import type { TimesheetSettings } from "./settings";

export interface Collected {
	entries: TimeEntry[];
	running: number;
	skipped: Skipped[];
}

interface CachedBlocks {
	mtime: number;
	times: BlockTime[];
	running: number;
	problems: string[];
}

interface Billing {
	projectTree: string[];
	client: string;
	rate: number | null;
	currency: string;
}

interface Parent {
	file: TFile | null;
	label: string;
}

type Frontmatter = Record<string, unknown>;

const MAX_PROJECT_DEPTH = 8;

/** Property names can be renamed in TaskNotes, so its own mapping is used when it is installed. */
function taskNotesFields(app: App): { time: string; projects: string; contexts: string; title: string } {
	const host = app as unknown as { plugins?: { plugins?: Record<string, { settings?: { fieldMapping?: Record<string, unknown> } } | undefined> } };
	const mapping = host.plugins?.plugins?.["tasknotes"]?.settings?.fieldMapping ?? {};
	const pick = (key: string, fallback: string) => {
		const value = mapping[key];
		return typeof value === "string" && value ? value : fallback;
	};
	return { time: pick("timeEntries", "timeEntries"), projects: pick("projects", "projects"), contexts: pick("contexts", "contexts"), title: pick("title", "title") };
}

function linkTarget(value: string): string | null {
	const wiki = /^\s*\[\[([^\]|]+)(?:\|[^\]]*)?\]\]\s*$/.exec(value);
	if (wiki) return wiki[1]!.trim();
	const markdown = /^\s*\[[^\]]*\]\((.+)\)\s*$/.exec(value);
	if (!markdown) return null;
	const raw = markdown[1]!.trim().replace(/^<|>$/g, "");
	try {
		return decodeURIComponent(raw);
	} catch {
		return raw;
	}
}

function linkLabel(value: string): string {
	const alias = /^\s*\[\[[^\]|]+\|([^\]]+)\]\]\s*$/.exec(value) ?? /^\s*\[([^\]]+)\]\(.+\)\s*$/.exec(value);
	if (alias) return alias[1]!.trim();
	const target = linkTarget(value);
	if (target === null) return value.trim();
	const name = getLinkpath(target).split("/").pop() ?? target;
	return name.replace(/\.md$/i, "");
}

/** dotpm marks its own notes, so its property names are only read there. */
function isDotpmTask(front: Frontmatter): boolean {
	return front["pm-task"] === true;
}

function isDotpmProject(front: Frontmatter): boolean {
	return front["pm-project"] === true;
}

function textList(value: unknown): string[] {
	const list = Array.isArray(value) ? (value as unknown[]) : [value];
	return list.filter((v): v is string | number => typeof v === "string" || typeof v === "number").map((v) => String(v).trim()).filter(Boolean);
}

function numberOf(value: unknown): number | null {
	if (typeof value === "number") return Number.isFinite(value) && value >= 0 ? value : null;
	if (typeof value !== "string" || !/^\s*\d+(\.\d+)?\s*$/.test(value)) return null;
	return Number(value);
}

export class Collector {
	private blocks = new Map<string, CachedBlocks>();
	/** Paths of notes that at least one other note names as its project. */
	private parents = new Set<string>();
	/** dotpm notes by their id, because its older versions stored ids where newer ones store links. */
	private dotpmIds = new Map<string, TFile>();

	constructor(
		private app: App,
		private settings: () => TimesheetSettings,
	) {}

	async collect(): Promise<Collected> {
		const out: Collected = { entries: [], running: 0, skipped: [] };
		const fields = taskNotesFields(this.app);
		const seen = new Set<string>();
		this.parents = this.projectFiles(fields.projects);
		for (const file of this.app.vault.getMarkdownFiles()) {
			const cache = this.app.metadataCache.getFileCache(file);
			if (!cache) continue;
			const front: Frontmatter = cache.frontmatter ?? {};
			const list = front[fields.time];
			if (Array.isArray(list) && list.length > 0) this.fromTaskNote(file, front, list as unknown[], fields, out);
			const logs = front["timeLogs"];
			if (isDotpmTask(front) && Array.isArray(logs) && logs.length > 0) this.fromDotpmTask(file, front, logs as unknown[], fields, out);
			if (cache.sections?.some((s) => s.type === "code")) {
				seen.add(file.path);
				await this.fromBlocks(file, front, fields.projects, fields.title, out);
			}
		}
		for (const path of this.blocks.keys()) if (!seen.has(path)) this.blocks.delete(path);
		return out;
	}

	private projectFiles(field: string): Set<string> {
		const out = new Set<string>();
		const files = this.app.vault.getMarkdownFiles();
		this.dotpmIds.clear();
		for (const file of files) {
			const front = this.frontOf(file);
			if ((isDotpmTask(front) || isDotpmProject(front)) && typeof front["id"] === "string") this.dotpmIds.set(front["id"], file);
		}
		for (const file of files) {
			const target = this.parentOf(file, this.frontOf(file), field)?.file;
			if (target && target.path !== file.path) out.add(target.path);
		}
		return out;
	}

	/** What a note belongs to: the next task or project up. `file` is null when the link leads to no note. */
	private parentOf(file: TFile, front: Frontmatter, field: string): Parent | null {
		const own = isDotpmTask(front) ? [front["parentId"], front["projectId"]] : isDotpmProject(front) ? [front["parent"]] : [];
		// A parent task may have been deleted, so a link that leads somewhere comes first.
		const found = own.map((value) => this.dotpmLink(value, file)).filter((p): p is Parent => p !== null && p.file?.path !== file.path);
		if (found.length > 0) return found.find((p) => p.file) ?? found[found.length - 1]!;
		const value = textList(front[field])[0] ?? textList(front["project"])[0];
		return value ? { file: this.resolve(linkTarget(value) ?? value, file.path), label: linkLabel(value) } : null;
	}

	private dotpmLink(value: unknown, from: TFile): Parent | null {
		const text = textList(value)[0];
		if (!text) return null;
		const target = linkTarget(text);
		if (target !== null) return { file: this.resolve(target, from.path), label: linkLabel(text) };
		// A bare id that matches no note says nothing a reader could use.
		const file = this.dotpmIds.get(text);
		return file ? { file, label: file.basename } : null;
	}

	private dotpmProject(file: TFile, front: Frontmatter): string {
		const project = isDotpmTask(front) ? this.dotpmLink(front["projectId"], file) : null;
		if (!project) return "";
		return project.file ? this.nameOf(project.file, this.frontOf(project.file), "title") : project.label;
	}

	private nameOf(file: TFile, front: Frontmatter, titleField: string): string {
		const title = front[isDotpmTask(front) || isDotpmProject(front) ? "title" : titleField];
		return typeof title === "string" && title.trim() ? title.trim() : file.basename;
	}

	private tagsOf(front: Frontmatter): string[] {
		const raw = textList(front["tags"]).flatMap((t) => t.split(/[\s,]+/));
		return [...new Set(raw.map((t) => t.replace(/^#/, "")).filter(Boolean))];
	}

	private fromTaskNote(file: TFile, front: Frontmatter, list: unknown[], fields: { projects: string; contexts: string; title: string }, out: Collected): void {
		const projects = textList(front[fields.projects]);
		const project = projects[0] ? linkLabel(projects[0]) : "";
		const title = front[fields.title];
		const base = {
			source: "TaskNotes" as const,
			path: file.path,
			noteName: file.basename,
			task: typeof title === "string" && title.trim() ? title.trim() : file.basename,
			project,
			tags: this.tagsOf(front),
			contexts: [...new Set(textList(front[fields.contexts]).map((c) => linkLabel(c).replace(/^@/, "")))],
			...this.billing(file, front, fields.projects, fields.title),
		};
		for (const raw of list) {
			if (typeof raw !== "object" || raw === null) continue;
			const item = raw as { startTime?: unknown; endTime?: unknown; description?: unknown };
			const start = parseTime(item.startTime);
			const end = parseTime(item.endTime);
			if (start === null) {
				out.skipped.push({ path: file.path, reason: "a time entry has no readable start time" });
			} else if (end === null) {
				if (item.endTime === undefined || item.endTime === null || item.endTime === "") out.running += 1;
				else out.skipped.push({ path: file.path, reason: "a time entry has no readable end time" });
			} else if (end < start) {
				out.skipped.push({ path: file.path, reason: `an entry ends before it starts (${dayKey(start)} ${clock(start)})` });
			} else {
				out.entries.push({ ...base, start, end, note: typeof item.description === "string" ? item.description.trim() : "" });
			}
		}
	}

	private fromDotpmTask(file: TFile, front: Frontmatter, list: unknown[], fields: { projects: string; title: string }, out: Collected): void {
		const { logs, problems } = parseDayLogs(list);
		for (const reason of problems) out.skipped.push({ path: file.path, reason });
		if (logs.length === 0) return;
		const base = {
			source: "dotpm" as const,
			path: file.path,
			noteName: file.basename,
			noteId: textList(front["id"])[0] ?? "",
			task: this.nameOf(file, front, "title"),
			project: this.dotpmProject(file, front),
			tags: this.tagsOf(front),
			contexts: [],
			...this.billing(file, front, fields.projects, fields.title),
		};
		for (const log of logs) out.entries.push({ ...base, ...log });
	}

	private async fromBlocks(file: TFile, front: Frontmatter, projectsField: string, titleField: string, out: Collected): Promise<void> {
		let cached = this.blocks.get(file.path);
		if (!cached || cached.mtime !== file.stat.mtime) {
			cached = { mtime: file.stat.mtime, ...parseBlocks(await this.app.vault.cachedRead(file)) };
			this.blocks.set(file.path, cached);
		}
		out.running += cached.running;
		for (const reason of cached.problems) out.skipped.push({ path: file.path, reason });
		if (cached.times.length === 0) return;
		const project = textList(front[projectsField])[0] ?? textList(front["project"])[0];
		const base = {
			path: file.path,
			noteName: file.basename,
			project: project ? linkLabel(project) : this.dotpmProject(file, front) || file.basename,
			tags: this.tagsOf(front),
			contexts: [],
			note: "",
			...this.billing(file, front, projectsField, titleField),
		};
		for (const time of cached.times) {
			out.entries.push({ ...base, source: time.source, task: time.name || file.basename, start: time.start, end: time.end });
		}
	}

	/** Looks on the note itself, then up through its projects, then on the client's note. */
	private billing(file: TFile, front: Frontmatter, projectsField: string, titleField: string): Billing {
		const s = this.settings();
		let client = "";
		let clientFile: TFile | null = null;
		let rate: number | null = null;
		let currency = "";
		const visited = new Set<string>();
		const tree: string[] = this.parents.has(file.path) ? [this.nameOf(file, front, titleField)] : [];
		let current: { file: TFile; front: Frontmatter } | null = { file, front };
		for (let depth = 0; current && depth <= MAX_PROJECT_DEPTH && !visited.has(current.file.path); depth += 1) {
			visited.add(current.file.path);
			const here: { file: TFile; front: Frontmatter } = current;
			const named = textList(here.front[s.clientProperty])[0];
			if (!client && named) {
				client = linkLabel(named);
				clientFile = this.resolve(linkTarget(named) ?? named, here.file.path);
			}
			rate ??= numberOf(here.front[s.rateProperty]);
			currency ||= this.currencyOf(here.front[s.currencyProperty]);
			const parent: Parent | null = this.parentOf(here.file, here.front, projectsField);
			const next: TFile | null = parent?.file ?? null;
			if (parent && !(next && visited.has(next.path))) tree.push(next ? this.nameOf(next, this.frontOf(next), titleField) : parent.label);
			current = next ? { file: next, front: this.frontOf(next) } : null;
		}
		if (clientFile) {
			const own = this.frontOf(clientFile);
			rate ??= numberOf(own[s.rateProperty]);
			currency ||= this.currencyOf(own[s.currencyProperty]);
		}
		if (rate === null && s.defaultRate > 0) rate = s.defaultRate;
		return { client, rate, currency: currency || s.defaultCurrency, projectTree: [...new Set(tree)] };
	}

	private currencyOf(value: unknown): string {
		return typeof value === "string" && /^\s*[a-z]{3}\s*$/i.test(value) ? value.trim().toUpperCase() : "";
	}

	private resolve(link: string, from: string): TFile | null {
		return this.app.metadataCache.getFirstLinkpathDest(getLinkpath(link), from);
	}

	private frontOf(file: TFile): Frontmatter {
		return (this.app.metadataCache.getFileCache(file)?.frontmatter ?? {});
	}
}
