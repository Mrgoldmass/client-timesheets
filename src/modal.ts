import { ButtonComponent, Modal, Notice, Setting } from "obsidian";
import type { Collected } from "./collect";
import { buildSheet, dayKey, Detail, entryKey, formatMoney, inRange, PERIODS, resolvePeriod, RoundMode, TimeEntry } from "./core";
import { exportTimesheet, sheetOptions } from "./export";
import type ClientTimesheetsPlugin from "./main";

const ALL = "\u0000all";

export class ExportModal extends Modal {
	private client = ALL;
	private period: string;
	private number = "";
	private pdf = true;
	private xlsx: boolean;
	private markBilled = false;
	private unbilledOnly: boolean;
	private summary!: HTMLElement;
	private create!: ButtonComponent;

	constructor(
		private plugin: ClientTimesheetsPlugin,
		private data: Collected,
		start: { period: string; client: string | null },
	) {
		super(plugin.app);
		this.period = start.period;
		this.xlsx = plugin.unlocked;
		this.unbilledOnly = plugin.unlocked;
		const clients = this.clients();
		if (start.client !== null && clients.includes(start.client)) this.client = start.client;
		else if (clients.length === 1) this.client = clients[0]!;
	}

	private clients(): string[] {
		return [...new Set(this.data.entries.map((e) => e.client).filter(Boolean))].sort((a, b) => a.localeCompare(b));
	}

	private selected(): TimeEntry[] {
		const range = resolvePeriod(this.period, Date.now(), this.plugin.settings.weekStart);
		if (!range) return [];
		const billed = this.unbilledOnly ? this.plugin.billedKeys() : null;
		return this.data.entries.filter((e) => inRange(e, range) && (this.client === ALL || e.client === this.client) && !billed?.has(entryKey(e)));
	}

	onOpen(): void {
		const { contentEl } = this;
		const { settings, unlocked } = this.plugin;
		const save = async () => {
			await this.plugin.saveSettings();
			this.refresh();
		};
		this.setTitle("Create client timesheet");

		new Setting(contentEl).setName("Client").addDropdown((d) => {
			d.addOption(ALL, "All clients");
			for (const name of this.clients()) d.addOption(name, name);
			d.setValue(this.client).onChange((value) => {
				this.client = value;
				this.refresh();
			});
		});

		const custom = createFragment();
		const from = custom.createEl("input", { type: "date", attr: { "aria-label": "From" } });
		const to = custom.createEl("input", { type: "date", attr: { "aria-label": "To" } });
		const known = this.period in PERIODS;
		const current = resolvePeriod(this.period, Date.now(), settings.weekStart);
		if (!known && current) {
			from.value = dayKey(current.from);
			to.value = dayKey(current.to - 1);
		}
		const applyCustom = () => {
			if (from.value && to.value) this.period = `${from.value}..${to.value}`;
			this.refresh();
		};
		from.addEventListener("change", applyCustom);
		to.addEventListener("change", applyCustom);
		const dates = createDiv({ cls: "client-timesheets-dates" });
		dates.append(custom);
		dates.toggle(!known);
		const period = new Setting(contentEl).setName("Period").addDropdown((d) =>
			d
				.addOptions({ ...PERIODS, custom: "Custom dates" })
				.setValue(known ? this.period : "custom")
				.onChange((value) => {
					dates.toggle(value === "custom");
					if (value === "custom") applyCustom();
					else {
						this.period = value;
						this.refresh();
					}
				}),
		);
		period.settingEl.after(dates);

		new Setting(contentEl).setName("One row per").addDropdown((d) =>
			d
				.addOptions({ "day-task": "Day and task", entry: "Time entry", task: "Task" })
				.setValue(settings.detail)
				.onChange(async (value) => {
					settings.detail = value as Detail;
					await save();
				}),
		);
		new Setting(contentEl)
			.setName("Rounding")
			.setDesc("Applied to each row, so the total always matches the rows.")
			.addDropdown((d) =>
				d
					.addOptions({ none: "Exact time", nearest: "Nearest", up: "Round up" })
					.setValue(settings.roundMode)
					.onChange(async (value) => {
						settings.roundMode = value as RoundMode;
						await save();
					}),
			)
			.addDropdown((d) =>
				d
					.addOptions({ "5": "5 minutes", "6": "6 minutes", "10": "10 minutes", "15": "15 minutes", "30": "30 minutes", "60": "1 hour" })
					.setValue(String(settings.roundStep))
					.onChange(async (value) => {
						settings.roundStep = Number(value);
						await save();
					}),
			);
		new Setting(contentEl).setName("Show rates and amounts").addToggle((t) =>
			t.setValue(settings.showRates).onChange(async (value) => {
				settings.showRates = value;
				await save();
			}),
		);
		new Setting(contentEl)
			.setName("Document number")
			.setDesc("Optional, for example 2027-014.")
			.addText((t) =>
				t.onChange((value) => {
					this.number = value.trim();
				}),
			);
		new Setting(contentEl)
			.setName("PDF")
			.setDesc(unlocked ? "" : "Free exports carry a preview mark.")
			.addToggle((t) =>
				t.setValue(this.pdf).onChange((value) => {
					this.pdf = value;
					this.refresh();
				}),
			);
		const locked = unlocked ? "" : "Part of the paid upgrade.";
		new Setting(contentEl)
			.setName("Excel file")
			.setDesc(locked || "Live formulas, plus a second sheet with every time entry.")
			.addToggle((t) =>
				t
					.setValue(this.xlsx)
					.setDisabled(!unlocked)
					.onChange((value) => {
						this.xlsx = value;
						this.refresh();
					}),
			);
		new Setting(contentEl)
			.setName("Skip time already billed")
			.setDesc(locked)
			.addToggle((t) =>
				t
					.setValue(this.unbilledOnly)
					.setDisabled(!unlocked)
					.onChange((value) => {
						this.unbilledOnly = value;
						this.refresh();
					}),
			);
		new Setting(contentEl)
			.setName("Mark this time as billed")
			.setDesc(locked || "Your notes are not changed. You can undo it in the plugin's settings.")
			.addToggle((t) =>
				t
					.setValue(this.markBilled)
					.setDisabled(!unlocked)
					.onChange((value) => {
						this.markBilled = value;
					}),
			);

		this.summary = contentEl.createEl("p", { cls: "client-timesheets-summary", attr: { "aria-live": "polite" } });
		new Setting(contentEl).addButton((b) => {
			this.create = b
				.setButtonText(unlocked ? "Create timesheet" : "Create preview")
				.setCta()
				.onClick(() => void this.run());
		});
		this.refresh();
	}

	private refresh(): void {
		const entries = this.selected();
		let ok = entries.length > 0 && (this.pdf || this.xlsx);
		let text = "No finished time entries match.";
		if (entries.length > 0) {
			try {
				const sheet = buildSheet(entries, sheetOptions(this.plugin.settings));
				const rows = `${sheet.rows.length} ${sheet.rows.length === 1 ? "row" : "rows"}`;
				text = `${rows}, ${sheet.hours.toFixed(2)} hours${sheet.total === null ? "" : `, ${formatMoney(sheet.total, sheet.currency)}`}`;
				const missing = sheet.subtotal !== null && sheet.rows.some((r) => r.rate === null);
				if (missing) text += ". Some rows have no rate, so they add nothing to the total.";
			} catch (error) {
				text = error instanceof Error ? error.message : String(error);
				ok = false;
			}
		}
		this.summary.setText(text);
		this.create.setDisabled(!ok);
	}

	private async run(): Promise<void> {
		const { settings, unlocked } = this.plugin;
		const client = this.client === ALL ? "" : this.client;
		this.create.setDisabled(true);
		try {
			const result = await exportTimesheet(this.app, settings, { entries: this.selected(), client, number: this.number, pdf: this.pdf, xlsx: this.xlsx, unlocked });
			const first = result.files[0];
			if (unlocked && this.markBilled) {
				settings.exports.push({ id: `${Date.now()}`, name: first?.basename ?? settings.title, date: dayKey(Date.now()), client, keys: result.keys });
				await this.plugin.saveAndRefresh();
			}
			this.close();
			new Notice(`Saved ${result.files.map((f) => f.path).join(" and ")}`);
			const pdf = result.files.find((f) => f.extension === "pdf");
			if (pdf) await this.app.workspace.getLeaf("tab").openFile(pdf);
		} catch (error) {
			this.create.setDisabled(false);
			new Notice(`The timesheet was not created. ${error instanceof Error ? error.message : String(error)}`, 10000);
		}
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
