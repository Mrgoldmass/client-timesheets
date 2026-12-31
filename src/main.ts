import { Editor, Notice, Plugin, TFile } from "obsidian";
import { TrackedTimeBlock } from "./block";
import { Collector } from "./collect";
import { isValidCode } from "./license";
import { ExportModal } from "./modal";
import { DEFAULT_SETTINGS, TimesheetSettings, TimesheetSettingTab } from "./settings";
import { ReportView, VIEW_TYPE } from "./view";

export default class ClientTimesheetsPlugin extends Plugin {
	settings: TimesheetSettings = { ...DEFAULT_SETTINGS };
	unlocked = false;
	collector!: Collector;

	async onload(): Promise<void> {
		await this.loadSettings();
		this.collector = new Collector(this.app, () => this.settings);

		this.registerView(VIEW_TYPE, (leaf) => new ReportView(leaf, this));
		this.registerMarkdownCodeBlockProcessor("tracked-time", (source, el, context) => {
			context.addChild(new TrackedTimeBlock(el, this, source, context.sourcePath));
		});
		this.addRibbonIcon("receipt-text", "Open time report", () => void this.openReport());
		this.addCommand({ id: "open-report", name: "Open time report", callback: () => void this.openReport() });
		this.addCommand({ id: "create-timesheet", name: "Create client timesheet", callback: () => void this.openExport() });
		this.addCommand({
			id: "insert-block",
			name: "Insert tracked time block",
			editorCallback: (editor: Editor) => editor.replaceSelection("```tracked-time\nperiod: today\ngroup: task\n```\n"),
		});
		this.addSettingTab(new TimesheetSettingTab(this.app, this));
		this.registerEvent(
			this.app.vault.on("rename", (file, oldPath) => {
				if (file instanceof TFile && file.extension === "md") void this.renameBilled(oldPath, file.basename);
			}),
		);
	}

	async loadSettings(): Promise<void> {
		const saved = ((await this.loadData()) ?? {}) as Partial<TimesheetSettings>;
		this.settings = { ...DEFAULT_SETTINGS, ...saved, exports: Array.isArray(saved.exports) ? saved.exports : [] };
		this.unlocked = await isValidCode(this.settings.code);
	}

	async onExternalSettingsChange(): Promise<void> {
		await this.loadSettings();
		this.refreshViews();
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}

	async saveAndRefresh(): Promise<void> {
		await this.saveSettings();
		this.refreshViews();
	}

	private refreshViews(): void {
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
			if (leaf.view instanceof ReportView) void leaf.view.reload();
		}
	}

	billedKeys(): Set<string> {
		return new Set(this.settings.exports.flatMap((record) => record.keys));
	}

	/** Billed marks are stored by note name, so they follow a renamed note. */
	private async renameBilled(oldPath: string, name: string): Promise<void> {
		const old = (oldPath.split("/").pop() ?? "").replace(/\.md$/i, "");
		if (old === name) return;
		let changed = false;
		for (const record of this.settings.exports) {
			record.keys = record.keys.map((key) => {
				const [start, end, note, ...rest] = key.split("|");
				if (note !== old) return key;
				changed = true;
				return [start, end, name, ...rest].join("|");
			});
		}
		if (changed) await this.saveAndRefresh();
	}

	private async openReport(): Promise<void> {
		const { workspace } = this.app;
		const leaf = workspace.getLeavesOfType(VIEW_TYPE)[0] ?? workspace.getRightLeaf(false);
		if (!leaf) return;
		await leaf.setViewState({ type: VIEW_TYPE, active: true });
		await workspace.revealLeaf(leaf);
	}

	private async openExport(): Promise<void> {
		const data = await this.collector.collect();
		if (data.entries.length === 0) {
			new Notice("No finished time entries found in this vault.");
			return;
		}
		new ExportModal(this, data, { period: this.settings.period, client: null }).open();
	}
}
