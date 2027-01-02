/** Pure time logic. Nothing in this file touches the app, so it can be tested on its own. */

export type Source = "TaskNotes" | "dotpm" | "Super Simple Time Tracker" | "Timekeep";
export type GroupBy = "client" | "project" | "rollup" | "task" | "context" | "day" | "tag" | "source";
export type Detail = "day-task" | "entry" | "task";
export type RoundMode = "none" | "nearest" | "up";

export interface TimeEntry {
	source: Source;
	path: string;
	noteName: string;
	task: string;
	project: string;
	client: string;
	tags: string[];
	contexts: string[];
	/** Every project above this task, nearest first, then the task itself when it is a project too. */
	projectTree: string[];
	note: string;
	start: number;
	end: number;
	rate: number | null;
	currency: string;
	/** Set when only a date and a number of hours were logged. Counts equal logs on one day in one note, from 1. Start is that day's midnight. */
	dayLog?: number;
	/** An id that the tracker keeps in the note, when it has one. Two projects can both hold a note with the same name. */
	noteId?: string;
}

export interface Skipped {
	path: string;
	reason: string;
}

export interface Range {
	/** Inclusive start and exclusive end, in epoch milliseconds. */
	from: number;
	to: number;
	label: string;
}

export interface GroupRow {
	key: string;
	ms: number;
	amount: number | null;
	currency: string;
	count: number;
}

export interface SheetRow {
	date: string;
	task: string;
	project: string;
	notes: string;
	hours: number;
	rate: number | null;
	amount: number | null;
}

export interface Sheet {
	rows: SheetRow[];
	hours: number;
	subtotal: number | null;
	tax: number | null;
	total: number | null;
	currency: string;
	from: string;
	to: string;
	entryKeys: string[];
}

const HOUR = 3600000;

export function round2(value: number): number {
	return Math.round((value + Number.EPSILON) * 100) / 100;
}

/** Accepts ISO text, "YYYY-MM-DD HH:mm" text, Unix seconds and Unix milliseconds. */
export function parseTime(value: unknown): number | null {
	if (typeof value === "number" && Number.isFinite(value) && value > 0) {
		return value < 1e11 ? value * 1000 : value;
	}
	if (value instanceof Date) {
		const time = value.getTime();
		return Number.isNaN(time) ? null : time;
	}
	if (typeof value !== "string") return null;
	const text = value.trim().replace(/^(\d{4}-\d{2}-\d{2}) (\d)/, "$1T$2");
	if (!/^\d{4}-\d{2}-\d{2}T\d{1,2}:\d{2}/.test(text)) return null;
	const time = Date.parse(text);
	return Number.isNaN(time) ? null : time;
}

export function dayKey(time: number): string {
	const d = new Date(time);
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function clock(time: number): string {
	const d = new Date(time);
	return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** Empty for day logs, which have no clock time. */
export function startClock(entry: TimeEntry): string {
	return entry.dayLog ? "" : clock(entry.start);
}

export function endClock(entry: TimeEntry): string {
	return entry.dayLog ? "" : clock(entry.end);
}

/** Local midnight for a YYYY-MM-DD key, or null when the text is not a real date. */
export function dayStart(key: string): number | null {
	const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key.trim());
	if (!m) return null;
	const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
	return dayKey(d.getTime()) === key.trim() ? d.getTime() : null;
}

function addDays(time: number, days: number): number {
	const d = new Date(time);
	return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime();
}

export const PERIODS: Record<string, string> = {
	today: "Today",
	yesterday: "Yesterday",
	"this-week": "This week",
	"last-week": "Last week",
	"this-month": "This month",
	"last-month": "Last month",
	"this-year": "This year",
	all: "All time",
};

export function resolvePeriod(period: string, now: number, weekStart: number): Range | null {
	const today = addDays(now, 0);
	const d = new Date(today);
	const y = d.getFullYear();
	const m = d.getMonth();
	const week = addDays(today, -((d.getDay() - weekStart + 7) % 7));
	const label = PERIODS[period] ?? period;
	switch (period) {
		case "today":
			return { from: today, to: addDays(today, 1), label };
		case "yesterday":
			return { from: addDays(today, -1), to: today, label };
		case "this-week":
			return { from: week, to: addDays(week, 7), label };
		case "last-week":
			return { from: addDays(week, -7), to: week, label };
		case "this-month":
			return { from: new Date(y, m, 1).getTime(), to: new Date(y, m + 1, 1).getTime(), label };
		case "last-month":
			return { from: new Date(y, m - 1, 1).getTime(), to: new Date(y, m, 1).getTime(), label };
		case "this-year":
			return { from: new Date(y, 0, 1).getTime(), to: new Date(y + 1, 0, 1).getTime(), label };
		case "all":
			return { from: 0, to: 8.64e15, label };
	}
	const parts = period.split("..").map((p) => p.trim());
	const first = dayStart(parts[0] ?? "");
	const last = parts.length === 1 ? first : dayStart(parts[1] ?? "");
	if (parts.length > 2 || first === null || last === null || last < first) return null;
	return { from: first, to: addDays(last, 1), label: parts.length === 1 ? parts[0]! : `${parts[0]} to ${parts[1]}` };
}

/** An entry belongs to the day it started on. */
export function inRange(entry: TimeEntry, range: Range): boolean {
	return entry.start >= range.from && entry.start < range.to;
}

/** Survives moving a note to another folder, because only the note name is part of the key. */
export function entryKey(entry: TimeEntry): string {
	// A day log has no clock time, so its key must not depend on the device's time zone.
	if (entry.dayLog) return `${dayKey(entry.start)}|${entry.end - entry.start}|${entry.noteId || entry.noteName}|log ${entry.dayLog}`;
	return `${entry.start}|${entry.end}|${entry.noteName}|${entry.source === "TaskNotes" ? "" : entry.task}`;
}

export function formatDuration(ms: number): string {
	const minutes = Math.round(ms / 60000);
	return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
}

export function moneyDigits(currency: string): number {
	try {
		const digits = new Intl.NumberFormat("en-US", { style: "currency", currency }).resolvedOptions().maximumFractionDigits;
		return digits ?? 2;
	} catch {
		return 2;
	}
}

export function roundMoney(value: number, currency: string): number {
	const factor = 10 ** moneyDigits(currency);
	return Math.round((value + Number.EPSILON) * factor) / factor;
}

export function formatMoney(value: number, currency: string): string {
	try {
		return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(value);
	} catch {
		return `${value.toFixed(2)} ${currency}`.trim();
	}
}

const NONE: Record<GroupBy, string> = {
	client: "No client",
	project: "No project",
	rollup: "No project",
	task: "Untitled",
	context: "No context",
	day: "",
	tag: "No tag",
	source: "",
};

function groupKeys(entry: TimeEntry, by: GroupBy): string[] {
	switch (by) {
		case "client":
			return [entry.client || NONE.client];
		case "project":
			return [entry.project || NONE.project];
		case "rollup":
			return entry.projectTree.length > 0 ? entry.projectTree : [NONE.rollup];
		case "task":
			return [entry.task || NONE.task];
		case "day":
			return [dayKey(entry.start)];
		case "tag":
			return entry.tags.length > 0 ? entry.tags : [NONE.tag];
		case "context":
			return entry.contexts.length > 0 ? entry.contexts : [NONE.context];
		case "source":
			return [entry.source];
	}
}

export function groupEntries(entries: TimeEntry[], by: GroupBy): GroupRow[] {
	const rows = new Map<string, GroupRow>();
	for (const entry of entries) {
		for (const key of groupKeys(entry, by)) {
			let row = rows.get(key);
			if (!row) {
				row = { key, ms: 0, amount: null, currency: entry.currency, count: 0 };
				rows.set(key, row);
			}
			const ms = entry.end - entry.start;
			row.ms += ms;
			row.count += 1;
			if (entry.rate !== null) {
				// A row that mixes currencies shows no amount, because the sum would mean nothing.
				if (row.currency === "" || (row.amount !== null && row.currency !== entry.currency)) row.currency = "";
				else {
					row.currency = entry.currency;
					row.amount = (row.amount ?? 0) + (ms / HOUR) * entry.rate;
				}
			}
		}
	}
	const list = [...rows.values()];
	for (const row of list) if (row.currency === "") row.amount = null;
	return by === "day" ? list.sort((a, b) => a.key.localeCompare(b.key)) : list.sort((a, b) => b.ms - a.ms || a.key.localeCompare(b.key));
}

export function roundMinutes(minutes: number, step: number, mode: RoundMode): number {
	if (mode === "none" || step <= 0) return minutes;
	// Clean off sub-second noise first, so 15:00.02 does not become 30 minutes.
	const clean = Math.round(minutes * 60) / 60;
	const units = clean / step;
	return (mode === "up" ? Math.ceil(units - 1e-9) : Math.round(units)) * step;
}

export interface SheetOptions {
	detail: Detail;
	roundMode: RoundMode;
	roundStep: number;
	taxPercent: number;
	showRates: boolean;
	defaultCurrency: string;
}

export function buildSheet(entries: TimeEntry[], options: SheetOptions): Sheet {
	const sorted = [...entries].sort((a, b) => a.start - b.start || a.task.localeCompare(b.task));
	const currencies = new Set(sorted.filter((e) => e.rate !== null).map((e) => e.currency));
	if (options.showRates && currencies.size > 1) {
		throw new Error(`These entries use more than one currency (${[...currencies].join(", ")}). Pick one client at a time.`);
	}
	const currency = [...currencies][0] ?? options.defaultCurrency;
	interface Bucket {
		date: string;
		last: string;
		task: string;
		project: string;
		notes: string[];
		ms: number;
		rate: number | null;
	}
	const buckets = new Map<string, Bucket>();
	sorted.forEach((entry, index) => {
		const date = dayKey(entry.start);
		const what = `${entry.task}\u0000${entry.project}\u0000${entry.rate ?? ""}`;
		const key = options.detail === "entry" ? String(index) : options.detail === "task" ? what : `${date}\u0000${what}`;
		let bucket = buckets.get(key);
		if (!bucket) {
			bucket = { date, last: date, task: entry.task, project: entry.project, notes: [], ms: 0, rate: entry.rate };
			buckets.set(key, bucket);
		}
		bucket.last = date;
		bucket.ms += entry.end - entry.start;
		if (options.detail === "entry" && !entry.dayLog) bucket.notes.push(`${clock(entry.start)}\u2013${clock(entry.end)}`);
		if (entry.note && !bucket.notes.includes(entry.note)) bucket.notes.push(entry.note);
	});
	const rows: SheetRow[] = [...buckets.values()].map((b) => {
		const hours = round2(roundMinutes(b.ms / 60000, options.roundStep, options.roundMode) / 60);
		const rate = options.showRates ? b.rate : null;
		return {
			date: options.detail === "task" && b.last !== b.date ? `${b.date} to ${b.last}` : b.date,
			task: b.task,
			project: b.project,
			notes: b.notes.join("; "),
			hours,
			rate,
			amount: rate === null ? null : roundMoney(hours * rate, currency),
		};
	});
	const priced = rows.filter((r) => r.amount !== null);
	const subtotal = priced.length > 0 ? roundMoney(priced.reduce((sum, r) => sum + (r.amount ?? 0), 0), currency) : null;
	const tax = subtotal !== null && options.taxPercent > 0 ? roundMoney((subtotal * options.taxPercent) / 100, currency) : null;
	return {
		rows,
		hours: round2(rows.reduce((sum, r) => sum + r.hours, 0)),
		subtotal,
		tax,
		total: subtotal === null ? null : roundMoney(subtotal + (tax ?? 0), currency),
		currency,
		from: sorted.length > 0 ? dayKey(sorted[0]!.start) : "",
		to: sorted.length > 0 ? dayKey(sorted[sorted.length - 1]!.start) : "",
		entryKeys: sorted.map(entryKey),
	};
}

function csvCell(value: string | number): string {
	let text = String(value);
	// Stops spreadsheet apps from running note text as a formula.
	if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
	return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(entries: TimeEntry[]): string {
	const head = ["Date", "Start", "End", "Hours", "Client", "Project", "Task", "Notes", "Tags", "Source", "File"];
	const lines = [...entries]
		.sort((a, b) => a.start - b.start)
		.map((e) => [dayKey(e.start), startClock(e), endClock(e), round2((e.end - e.start) / HOUR), e.client, e.project, e.task, e.note, e.tags.join(" "), e.source, e.path]);
	return [head, ...lines].map((line) => line.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

export function toMarkdown(rows: GroupRow[], heading: string, total: number): string {
	const cell = (text: string) => text.replace(/\|/g, "\\|").replace(/\s+/g, " ");
	const lines = [`| ${heading} | Time | Hours |`, "| --- | ---: | ---: |"];
	for (const row of rows) lines.push(`| ${cell(row.key)} | ${formatDuration(row.ms)} | ${(row.ms / HOUR).toFixed(2)} |`);
	lines.push(`| **Total** | **${formatDuration(total)}** | **${(total / HOUR).toFixed(2)}** |`);
	return lines.join("\n") + "\n";
}

export interface DayLog {
	start: number;
	end: number;
	note: string;
	dayLog: number;
}

/** Reads the `timeLogs` list that dotpm (Project Manager) keeps on a task: a date, a number of hours and a note. */
export function parseDayLogs(list: unknown[]): { logs: DayLog[]; problems: string[] } {
	const out = { logs: [] as DayLog[], problems: [] as string[] };
	const seen = new Map<string, number>();
	for (const raw of list) {
		if (typeof raw !== "object" || raw === null) continue;
		const item = raw as { date?: unknown; hours?: unknown; note?: unknown };
		const hours = typeof item.hours === "string" && item.hours.trim() ? Number(item.hours) : item.hours;
		// A new log starts at 0 hours until someone fills it in.
		if (hours === 0 || hours === null || hours === undefined || hours === "") continue;
		const date = typeof item.date === "string" ? item.date.slice(0, 10) : "";
		const start = dayStart(date);
		if (start === null) {
			out.problems.push("a time log has no readable date");
		} else if (typeof hours !== "number" || !Number.isFinite(hours) || hours < 0) {
			out.problems.push(`a time log has no readable number of hours (${date})`);
		} else {
			const ms = Math.round(hours * HOUR);
			const key = `${date}|${ms}`;
			const dayLog = (seen.get(key) ?? 0) + 1;
			seen.set(key, dayLog);
			out.logs.push({ start, end: start + ms, note: typeof item.note === "string" ? item.note.trim() : "", dayLog });
		}
	}
	return out;
}

interface RawBlockEntry {
	name?: unknown;
	startTime?: unknown;
	endTime?: unknown;
	subEntries?: unknown;
}

export interface BlockTime {
	source: Source;
	name: string;
	start: number;
	end: number;
}

/** Reads the JSON code blocks written by Super Simple Time Tracker and Timekeep. */
export function parseBlocks(text: string): { times: BlockTime[]; running: number; problems: string[] } {
	const out = { times: [] as BlockTime[], running: 0, problems: [] as string[] };
	const fence = /^[ \t]*(`{3,}|~{3,})(simple-time-tracker|timekeep)[ \t]*\r?\n([\s\S]*?)^[ \t]*\1[ \t]*$/gm;
	for (const match of text.matchAll(fence)) {
		const source: Source = match[2] === "timekeep" ? "Timekeep" : "Super Simple Time Tracker";
		const body = (match[3] ?? "").trim();
		if (!body) continue;
		let entries: unknown;
		try {
			entries = (JSON.parse(body) as { entries?: unknown }).entries;
		} catch {
			out.problems.push(`a ${source} block could not be read`);
			continue;
		}
		const walk = (list: unknown, parents: string[]) => {
			if (!Array.isArray(list)) return;
			for (const raw of list as RawBlockEntry[]) {
				if (typeof raw !== "object" || raw === null) continue;
				const name = typeof raw.name === "string" ? raw.name.trim() : "";
				const names = name ? [...parents, name] : parents;
				if (Array.isArray(raw.subEntries) && raw.subEntries.length > 0) {
					walk(raw.subEntries, names);
					continue;
				}
				const start = parseTime(raw.startTime);
				const end = parseTime(raw.endTime);
				if (start === null) continue;
				if (end === null) out.running += 1;
				else if (end < start) out.problems.push(`an entry ends before it starts (${dayKey(start)} ${clock(start)})`);
				else out.times.push({ source, name: names.join(" / "), start, end });
			}
		};
		walk(entries, []);
	}
	return out;
}
