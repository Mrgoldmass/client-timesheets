import { debounce, DropdownComponent, ItemView, Notice, WorkspaceLeaf } from "obsidian";
import type { Collected } from "./collect";
import { dayKey, entryKey, formatDuration, GroupBy, groupEntries, inRange, PERIODS, resolvePeriod, TimeEntry, toCsv, toMarkdown } from "./core";
import { saveNew } from "./export";
import type ClientTimesheetsPlugin from "./main";
import { ExportModal } from "./modal";
import { GROUPS, renderReport, totalTime } from "./report";

export const VIEW_TYPE = "client-timesheets-report";
const ALL = "\u0000all";
const NO_CLIENT = "\u0000none";

export class ReportView extends ItemView {
	private data: Collected = { entries: [], running: 0, skipped: [] };
	private client = ALL;
	private unbilledOnly = false;
	private clientPicker!: DropdownComponent;
	private dates!: HTMLElement;
	private body!: HTMLElement;
	private loadId = 0;

	constructor(
		leaf: WorkspaceLeaf,
		private plugin: ClientTimesheetsPlugin,
	) {
		super(leaf);
	}

	getViewType(): string {
		return VIEW_TYPE;
	}

	getDisplayText(): string {
		return "Time report";
	}

	getIcon(): string {
		return "receipt-text";
	}

	async onOpen(): Promise<void> {
		this.contentEl.empty();
		this.contentEl.addClass("client-timesheets-view");
		this.buildToolbar();
		this.body = this.contentEl.createDiv();
		const refresh = debounce(() => void this.reload(), 800, true);
		this.registerEvent(this.app.metadataCache.on("changed", refresh));
		this.registerEvent(this.app.metadataCache.on("resolved", refresh));
		this.registerEvent(this.app.vault.on("delete", refresh));
		this.registerEvent(this.app.vault.on("rename", refresh));
		await this.reload();
	}

	async reload(): Promise<void> {
		const id = ++this.loadId;
		const data = await this.plugin.collector.collect();
		if (id !== this.loadId) return;
		this.data = data;
		this.fillClients();
		this.render();
	}

	private buildToolbar(): void {
		const { settings } = this.plugin;
		const bar = this.contentEl.createDiv({ cls: "client-timesheets-toolbar" });
		const known = settings.period in PERIODS;
		const period = new DropdownComponent(bar).addOptions({ ...PERIODS, custom: "Custom dates" }).setValue(known ? settings.period : "custom");
		period.selectEl.setAttribute("aria-label", "Period");
		const group = new DropdownComponent(bar).setValue(settings.groupBy);
		group.selectEl.setAttribute("aria-label", "Group by");
		for (const [key, name] of Object.entries(GROUPS)) group.addOption(key, `By ${name.toLowerCase()}`);
		group.setValue(settings.groupBy).onChange((value) => {
			settings.groupBy = value;
			void this.plugin.saveSettings();
			this.render();
		});
		this.clientPicker = new DropdownComponent(bar).onChange((value) => {
			this.client = value;
			this.render();
		});
		this.clientPicker.selectEl.setAttribute("aria-label", "Client");

		this.dates = this.contentEl.createDiv({ cls: "client-timesheets-dates" });
		const from = this.dates.createEl("input", { type: "date", attr: { "aria-label": "From" } });
		const to = this.dates.createEl("input", { type: "date", attr: { "aria-label": "To" } });
		const range = resolvePeriod(known ? "this-month" : settings.period, Date.now(), settings.weekStart);
		if (range) {
			from.value = dayKey(range.from);
			to.value = dayKey(range.to - 1);
		}
		this.dates.toggle(!known);
		const custom = () => {
			if (!from.value || !to.value) return;
			settings.period = `${from.value}..${to.value}`;
			void this.plugin.saveSettings();
			this.render();
		};
		from.addEventListener("change", custom);
		to.addEventListener("change", custom);
		period.onChange((value) => {
			this.dates.toggle(value === "custom");
			if (value === "custom") return custom();
			settings.period = value;
			void this.plugin.saveSettings();
			this.render();
		});
	}

	private fillClients(): void {
		const names = [...new Set(this.data.entries.map((e) => e.client).filter(Boolean))].sort((a, b) => a.localeCompare(b));
		if (this.client !== ALL && this.client !== NO_CLIENT && !names.includes(this.client)) this.client = ALL;
		this.clientPicker.selectEl.empty();
		this.clientPicker.addOption(ALL, "All clients");
		for (const name of names) this.clientPicker.addOption(name, name);
		if (names.length > 0) this.clientPicker.addOption(NO_CLIENT, "No client");
		this.clientPicker.setValue(this.client);
	}

	private selected(): TimeEntry[] {
		const range = resolvePeriod(this.plugin.settings.period, Date.now(), this.plugin.settings.weekStart);
		if (!range) return [];
		const billed = this.unbilledOnly ? this.plugin.billedKeys() : null;
		return this.data.entries.filter(
			(e) => inRange(e, range) && (this.client === ALL || (this.client === NO_CLIENT ? !e.client : e.client === this.client)) && !billed?.has(entryKey(e)),
		);
	}

	private render(): void {
		const { settings } = this.plugin;
		const el = this.body;
		el.empty();
		const entries = this.selected();
		const by = settings.groupBy in GROUPS ? (settings.groupBy as GroupBy) : "project";

		const top = el.createDiv({ cls: "client-timesheets-total" });
		top.createDiv({ text: formatDuration(totalTime(entries)), cls: "client-timesheets-total-time" });
		const count = `${entries.length} ${entries.length === 1 ? "entry" : "entries"}`;
		top.createDiv({ text: this.data.running > 0 ? `${count}. Timers still running (${this.data.running}) are not counted.` : count, cls: "client-timesheets-muted" });

		const actions = el.createDiv({ cls: "client-timesheets-actions" });
		const button = (text: string, run: () => void, cta = false) => {
			const b = actions.createEl("button", { text, cls: cta ? "mod-cta" : "" });
			b.disabled = entries.length === 0;
			b.addEventListener("click", run);
		};
		button("Create client timesheet", () => new ExportModal(this.plugin, this.data, { period: settings.period, client: this.client }).open(), true);
		button("Copy as table", () => void this.copy(entries, by));
		button("Save as CSV", () => void this.csv(entries));
		if (this.plugin.unlocked) {
			const label = el.createEl("label", { cls: "client-timesheets-check" });
			const box = label.createEl("input", { type: "checkbox" });
			box.checked = this.unbilledOnly;
			label.appendText("Only time not billed yet");
			box.addEventListener("change", () => {
				this.unbilledOnly = box.checked;
				this.render();
			});
		}

		if (entries.length > 0) renderReport(el, entries, by, settings.showRates);
		else if (this.data.entries.length === 0) {
			const empty = el.createDiv({ cls: "client-timesheets-empty" });
			empty.createEl("p", { text: "No finished time entries found in this vault." });
			empty.createEl("p", { text: "This report reads the time you track with TaskNotes, Super Simple Time Tracker or Timekeep, and the hours you log on dotpm (Project Manager) tasks. Track some time in one of them and it shows up here." });
		} else el.createDiv({ text: "No time tracked for this choice. Try another period or client.", cls: "client-timesheets-empty" });

		if (this.data.skipped.length > 0) {
			const details = el.createEl("details", { cls: "client-timesheets-skipped" });
			details.createEl("summary", { text: `Entries left out because of a problem (${this.data.skipped.length})` });
			const list = details.createEl("ul");
			for (const item of this.data.skipped.slice(0, 50)) {
				const li = list.createEl("li");
				const link = li.createEl("a", { text: item.path, href: "#" });
				link.addEventListener("click", (event) => {
					event.preventDefault();
					void this.app.workspace.openLinkText(item.path, "", "tab");
				});
				li.appendText(`: ${item.reason}`);
			}
		}
	}

	private async copy(entries: TimeEntry[], by: GroupBy): Promise<void> {
		await navigator.clipboard.writeText(toMarkdown(groupEntries(entries, by), GROUPS[by], totalTime(entries)));
		new Notice("Copied as a Markdown table");
	}

	private async csv(entries: TimeEntry[]): Promise<void> {
		try {
			const days = entries.map((e) => dayKey(e.start)).sort((a, b) => a.localeCompare(b));
			// The byte order mark lets Excel read accents correctly.
			const file = await saveNew(this.app, this.plugin.settings.folder, `Time entries ${days[0]} to ${days[days.length - 1]}`, "csv", `\ufeff${toCsv(entries)}`);
			new Notice(`Saved ${file.path}`);
		} catch (error) {
			new Notice(`The CSV file was not saved. ${error instanceof Error ? error.message : String(error)}`, 10000);
		}
	}
}
