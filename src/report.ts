import { formatDuration, formatMoney, GroupBy, groupEntries, TimeEntry } from "./core";

export const GROUPS: Record<GroupBy, string> = {
	client: "Client",
	project: "Project",
	task: "Task",
	context: "Context",
	day: "Day",
	tag: "Tag",
	source: "Tracker",
};

export function renderReport(parent: HTMLElement, entries: TimeEntry[], by: GroupBy, showMoney: boolean): void {
	const rows = groupEntries(entries, by);
	const most = Math.max(1, ...rows.map((r) => r.ms));
	const money = showMoney && rows.some((r) => r.amount !== null);
	const table = parent.createEl("table", { cls: "client-timesheets-table" });
	const head = table.createEl("thead").createEl("tr");
	head.createEl("th", { text: GROUPS[by] });
	head.createEl("th", { text: "Time", cls: "is-number" });
	if (money) head.createEl("th", { text: "Amount", cls: "is-number" });
	const body = table.createEl("tbody");
	for (const row of rows) {
		const tr = body.createEl("tr");
		const name = tr.createEl("td");
		name.createDiv({ text: row.key, cls: "client-timesheets-name" });
		name.createDiv({ cls: "client-timesheets-bar" }).setCssProps({ "--client-timesheets-share": `${(row.ms / most) * 100}%` });
		tr.createEl("td", { text: formatDuration(row.ms), cls: "is-number" });
		if (money) tr.createEl("td", { text: row.amount === null ? "" : formatMoney(row.amount, row.currency), cls: "is-number" });
	}
}

export function totalTime(entries: TimeEntry[]): number {
	return entries.reduce((sum, e) => sum + e.end - e.start, 0);
}
