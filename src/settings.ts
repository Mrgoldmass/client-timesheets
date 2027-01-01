import { App, Notice, PluginSettingTab, requireApiVersion, Setting } from "obsidian";
import type { SettingDefinitionItem } from "obsidian";
import type { Detail, RoundMode } from "./core";
import { isValidCode } from "./license";
import { STORE_URL } from "./links";
import type ClientTimesheetsPlugin from "./main";

export interface ExportRecord {
	id: string;
	name: string;
	date: string;
	client: string;
	keys: string[];
}

export interface TimesheetSettings {
	code: string;
	weekStart: number;
	clientProperty: string;
	rateProperty: string;
	currencyProperty: string;
	defaultRate: number;
	defaultCurrency: string;
	folder: string;
	paper: "A4" | "Letter";
	title: string;
	fromBlock: string;
	footer: string;
	logoPath: string;
	taxLabel: string;
	taxPercent: number;
	detail: Detail;
	roundMode: RoundMode;
	roundStep: number;
	showRates: boolean;
	period: string;
	groupBy: string;
	exports: ExportRecord[];
}

export const DEFAULT_SETTINGS: TimesheetSettings = {
	code: "",
	weekStart: 1,
	clientProperty: "client",
	rateProperty: "rate",
	currencyProperty: "currency",
	defaultRate: 0,
	defaultCurrency: "USD",
	folder: "Timesheets",
	paper: "A4",
	title: "Timesheet",
	fromBlock: "",
	footer: "",
	logoPath: "",
	taxLabel: "Tax",
	taxPercent: 0,
	detail: "day-task",
	roundMode: "none",
	roundStep: 15,
	showRates: true,
	period: "this-week",
	groupBy: "project",
	exports: [],
};

interface Row {
	id?: string;
	name: string;
	desc?: string;
	render: (setting: Setting) => void;
}

interface Group {
	heading?: string;
	items: Row[];
}

export class TimesheetSettingTab extends PluginSettingTab {
	constructor(
		app: App,
		private plugin: ClientTimesheetsPlugin,
	) {
		super(app, plugin);
	}

	/** One list of rows, shown by Obsidian 1.13 and later through getSettingDefinitions(), and by display() in older versions. */
	private groups(): Group[] {
		const { settings } = this.plugin;
		const text = (name: string, desc: string, key: "clientProperty" | "rateProperty" | "currencyProperty" | "folder" | "title" | "logoPath" | "taxLabel", fallback: string): Row => ({
			name,
			desc,
			render: (setting) => {
				setting.addText((t) =>
					t
						.setPlaceholder(fallback)
						.setValue(settings[key])
						.onChange(async (value) => {
							settings[key] = value.trim() || fallback;
							await this.plugin.saveAndRefresh();
						}),
				);
			},
		});
		const number = (name: string, desc: string, key: "defaultRate" | "taxPercent"): Row => ({
			name,
			desc,
			render: (setting) => {
				setting.addText((t) => {
					t.inputEl.type = "number";
					t.inputEl.min = "0";
					t.setValue(settings[key] ? String(settings[key]) : "").onChange(async (value) => {
						const parsed = Number(value);
						settings[key] = Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
						await this.plugin.saveAndRefresh();
					});
				});
			},
		});
		const area = (name: string, desc: string, key: "fromBlock" | "footer"): Row => ({
			name,
			desc,
			render: (setting) => {
				setting.addTextArea((t) =>
					t.setValue(settings[key]).onChange(async (value) => {
						settings[key] = value;
						await this.plugin.saveSettings();
					}),
				);
			},
		});

		const groups: Group[] = [
			{
				items: [
					{
						name: "Week starts on",
						render: (setting) => {
							setting.addDropdown((d) =>
								d
									.addOptions({ "1": "Monday", "0": "Sunday", "6": "Saturday" })
									.setValue(String(settings.weekStart))
									.onChange(async (value) => {
										settings.weekStart = Number(value);
										await this.plugin.saveAndRefresh();
									}),
							);
						},
					},
				],
			},
			{
				heading: "Clients and rates",
				items: [
					text("Client property", "Put this property on a task, on its project note, or on the note that holds the timer. The closest one wins.", "clientProperty", "client"),
					text("Rate property", "Hourly rate as a plain number. Looked up in the same order, then on the client's own note.", "rateProperty", "rate"),
					text("Currency property", "Three-letter code such as EUR. Looked up in the same order.", "currencyProperty", "currency"),
					number("Default hourly rate", "Used when no rate property is found. Leave empty for none.", "defaultRate"),
					{
						name: "Default currency",
						desc: "Three-letter code such as USD, EUR or GBP.",
						render: (setting) => {
							setting.addText((t) =>
								t.setValue(settings.defaultCurrency).onChange(async (value) => {
									const code = value.trim().toUpperCase();
									if (/^[A-Z]{3}$/.test(code)) {
										settings.defaultCurrency = code;
										await this.plugin.saveAndRefresh();
									}
								}),
							);
						},
					},
				],
			},
			{
				heading: "Timesheet layout",
				items: [
					text("Folder", "Where exported files are saved in this vault.", "folder", "Timesheets"),
					text("Document title", "Printed at the top, for example Timesheet or Invoice.", "title", "Timesheet"),
					area("From", "Your name or business, one line per row.", "fromBlock"),
					area("Footer note", "Payment terms, a thank you, or anything else to print under the totals.", "footer"),
					text("Logo", "Path of a PNG or JPG image in this vault, for example Files/logo.png.", "logoPath", ""),
					{
						name: "Paper size",
						render: (setting) => {
							setting.addDropdown((d) =>
								d
									.addOptions({ A4: "A4", Letter: "US letter" })
									.setValue(settings.paper)
									.onChange(async (value) => {
										settings.paper = value === "Letter" ? "Letter" : "A4";
										await this.plugin.saveSettings();
									}),
							);
						},
					},
					text("Tax name", "For example VAT, GST or sales tax.", "taxLabel", "Tax"),
					number("Tax percent", "Added to the total when rates are shown. Leave empty for none.", "taxPercent"),
				],
			},
			{
				heading: "Upgrade",
				items: [
					{
						name: "Unlock code",
						desc: this.plugin.unlocked
							? "Unlocked. Thank you. PDFs have no preview mark, and Excel files and billed marks are on."
							: "One-time purchase. It removes the preview mark from PDFs and turns on Excel files and billed marks. The code is checked on this device, with no account and no network request.",
						render: (setting) => {
							setting.addText((t) =>
								t
									.setPlaceholder("CT1-XXXXX-XXXXX-XXXXX-XXXXX")
									.setValue(settings.code)
									.onChange(async (value) => {
										settings.code = value.trim();
										const before = this.plugin.unlocked;
										this.plugin.unlocked = await isValidCode(settings.code);
										await this.plugin.saveSettings();
										if (this.plugin.unlocked && !before) new Notice("Client Timesheets is unlocked. Thank you.");
										if (this.plugin.unlocked !== before) this.redraw();
									}),
							);
							if (!this.plugin.unlocked) setting.addButton((b) => b.setButtonText("Get a code").onClick(() => window.open(STORE_URL)));
						},
					},
				],
			},
		];
		if (settings.exports.length > 0)
			groups.push({
				heading: "Billed exports",
				items: [...settings.exports].reverse().map((record) => ({
					id: record.id,
					name: record.name,
					desc: `${record.client || "All clients"}, ${record.keys.length} entries, marked ${record.date}`,
					render: (setting: Setting) => {
						setting.addButton((b) =>
							b.setButtonText("Mark as unbilled").onClick(async () => {
								settings.exports = settings.exports.filter((r) => r.id !== record.id);
								await this.plugin.saveAndRefresh();
								this.redraw();
							}),
						);
					},
				})),
			});
		return groups;
	}

	private redraw(): void {
		if (requireApiVersion("1.13.0")) this.update();
		else this.display();
	}

	getSettingDefinitions(): SettingDefinitionItem[] {
		return this.groups().map((group) => ({ type: "group" as const, ...group }));
	}

	/** Obsidian before 1.13 only. */
	display(): void {
		this.containerEl.empty();
		for (const group of this.groups()) {
			if (group.heading) new Setting(this.containerEl).setName(group.heading).setHeading();
			for (const row of group.items) {
				const setting = new Setting(this.containerEl).setName(row.name);
				if (row.desc) setting.setDesc(row.desc);
				row.render(setting);
			}
		}
	}
}
