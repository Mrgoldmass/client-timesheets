import { debounce, MarkdownRenderChild } from "obsidian";
import { dayStart, formatDuration, GroupBy, inRange, Range, resolvePeriod } from "./core";
import type ClientTimesheetsPlugin from "./main";
import { GROUPS, renderReport, totalTime } from "./report";

const KEYS = ["period", "group", "client", "project", "tag", "show"];

function readOptions(source: string): Record<string, string> {
	const out: Record<string, string> = {};
	for (const line of source.split("\n")) {
		if (!line.trim()) continue;
		const at = line.indexOf(":");
		const key = line.slice(0, at).trim().toLowerCase();
		if (at < 1 || !KEYS.includes(key)) throw new Error(`"${line.trim()}" is not an option. Use ${KEYS.join(", ")}.`);
		out[key] = line.slice(at + 1).trim();
	}
	return out;
}

/** Renders a ```tracked-time block and keeps it current while the note is open. */
export class TrackedTimeBlock extends MarkdownRenderChild {
	constructor(
		containerEl: HTMLElement,
		private plugin: ClientTimesheetsPlugin,
		private source: string,
		private path: string,
	) {
		super(containerEl);
	}

	onload(): void {
		const refresh = debounce(() => void this.render(), 800, true);
		this.registerEvent(this.plugin.app.metadataCache.on("changed", refresh));
		this.registerEvent(this.plugin.app.metadataCache.on("resolved", refresh));
		void this.render();
	}

	private range(period: string): Range {
		const { weekStart } = this.plugin.settings;
		if (period === "note-date") {
			const name = this.path.split("/").pop() ?? "";
			const date = /\d{4}-\d{2}-\d{2}/.exec(name)?.[0] ?? "";
			const range = dayStart(date) === null ? null : resolvePeriod(date, Date.now(), weekStart);
			if (!range) throw new Error("The note name has no date like 2027-01-31, so \"period: note-date\" cannot be used here.");
			return range;
		}
		const range = resolvePeriod(period, Date.now(), weekStart);
		if (!range) throw new Error(`"${period}" is not a period. Try today, this-week, last-month or 2027-01-01..2027-01-31.`);
		return range;
	}

	private async render(): Promise<void> {
		const data = await this.plugin.collector.collect();
		const el = this.containerEl;
		el.empty();
		el.addClass("client-timesheets-block");
		try {
			const options = readOptions(this.source);
			const by = (options["group"] ?? "task").toLowerCase();
			if (!(by in GROUPS)) throw new Error(`"${by}" is not a group. Use ${Object.keys(GROUPS).join(", ")}.`);
			const range = this.range((options["period"] ?? "note-date").toLowerCase());
			const same = (a: string, b: string | undefined) => b === undefined || a.toLowerCase() === b.toLowerCase();
			const tag = options["tag"]?.replace(/^#/, "").toLowerCase();
			const entries = data.entries.filter(
				(e) => inRange(e, range) && same(e.client, options["client"]) && same(e.project, options["project"]) && (!tag || e.tags.some((t) => t.toLowerCase() === tag)),
			);
			const line = el.createDiv({ cls: "client-timesheets-block-total" });
			line.createEl("strong", { text: formatDuration(totalTime(entries)) });
			line.appendText(` tracked, ${range.label.toLowerCase()}`);
			if (options["show"] !== "total" && entries.length > 0) renderReport(el, entries, by as GroupBy, options["show"] === "amounts", options["show"] === "average");
		} catch (error) {
			el.createDiv({ text: error instanceof Error ? error.message : String(error), cls: "client-timesheets-error" });
		}
	}
}
