import esbuild from "esbuild";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.TZ = "America/New_York";
const dir = mkdtempSync(join(tmpdir(), "ct-"));
await esbuild.build({ entryPoints: ["src/core.ts", "src/license.ts"], outdir: dir, bundle: true, format: "esm", outExtension: { ".js": ".mjs" } });
const c = await import(join(dir, "core.mjs"));
const t = (name, fn) => { fn(); console.log("ok", name); };
const e = (start, end, o = {}) => ({ source: "TaskNotes", path: "a.md", noteName: "a", task: "Design", project: "Site", client: "Acme", tags: [], contexts: [], projectTree: ["Site"], note: "", rate: 100, currency: "USD", start: Date.parse(start), end: Date.parse(end), ...o });
const opt = { detail: "day-task", roundMode: "none", roundStep: 15, taxPercent: 0, showRates: true, defaultCurrency: "USD" };

t("parseTime", () => {
	assert.equal(c.parseTime("2026-12-01T10:00:00Z"), Date.UTC(2026, 11, 1, 10));
	assert.equal(c.parseTime("2026-12-01 10:00"), new Date(2026, 11, 1, 10).getTime());
	assert.equal(c.parseTime(1700000000), 1700000000000);
	assert.equal(c.parseTime("soon"), null);
	assert.equal(c.parseTime(null), null);
});
t("periods", () => {
	const now = new Date(2026, 11, 31, 15).getTime(); // Thursday
	const w = c.resolvePeriod("this-week", now, 1);
	assert.equal(c.dayKey(w.from), "2026-12-28"); assert.equal(c.dayKey(w.to), "2027-01-04");
	assert.equal(c.dayKey(c.resolvePeriod("this-week", now, 0).from), "2026-12-27");
	const l = c.resolvePeriod("last-month", now, 1);
	assert.equal(c.dayKey(l.from), "2026-11-01"); assert.equal(c.dayKey(l.to), "2026-12-01");
	const r = c.resolvePeriod("2026-03-07..2026-03-09", now, 1); // clocks change on the 8th
	assert.equal(c.dayKey(r.to), "2026-03-10"); assert.equal((r.to - r.from) / 3600000, 71);
	assert.equal(c.resolvePeriod("2026-02-30", now, 1), null);
	assert.equal(c.resolvePeriod("2026-02-10..2026-02-01", now, 1), null);
});
t("rounding", () => {
	assert.equal(c.roundMinutes(15.0003, 15, "up"), 15);
	assert.equal(c.roundMinutes(16, 15, "up"), 30);
	assert.equal(c.roundMinutes(7, 15, "nearest"), 0);
	assert.equal(c.roundMinutes(8, 15, "nearest"), 15);
	assert.equal(c.roundMinutes(8, 15, "none"), 8);
});
t("sheet totals equal the rows", () => {
	const list = [e("2026-12-01T15:00:00Z", "2026-12-01T15:20:00Z"), e("2026-12-01T16:00:00Z", "2026-12-01T16:20:00Z", { note: "x" }), e("2026-12-02T16:00:00Z", "2026-12-02T16:20:00Z")];
	const s = c.buildSheet(list, { ...opt, taxPercent: 7 });
	assert.equal(s.rows.length, 2); assert.equal(s.rows[0].hours, 0.67); assert.equal(s.rows[0].amount, 67);
	assert.equal(s.subtotal, 100); assert.equal(s.tax, 7); assert.equal(s.total, 107); assert.equal(s.hours, 1);
	assert.equal(c.buildSheet(list, { ...opt, detail: "entry" }).rows.length, 3);
	assert.equal(c.buildSheet(list, { ...opt, detail: "task" }).rows[0].date, "2026-12-01 to 2026-12-02");
	assert.equal(c.buildSheet(list, { ...opt, showRates: false }).total, null);
});
t("mixed currencies are refused, zero-decimal currencies round", () => {
	assert.throws(() => c.buildSheet([e("2026-12-01T15:00:00Z", "2026-12-01T16:00:00Z"), e("2026-12-01T15:00:00Z", "2026-12-01T16:00:00Z", { currency: "EUR" })], opt), /more than one currency/);
	assert.equal(c.buildSheet([e("2026-12-01T15:00:00Z", "2026-12-01T15:20:00Z", { currency: "JPY", rate: 5000 })], opt).total, 1650);
});
t("groups", () => {
	const g = c.groupEntries([e("2026-12-01T15:00:00Z", "2026-12-01T16:00:00Z"), e("2026-12-01T15:00:00Z", "2026-12-01T17:00:00Z", { currency: "EUR", client: "Beta" }), e("2026-12-01T15:00:00Z", "2026-12-01T15:30:00Z", { client: "", rate: null })], "client");
	assert.deepEqual(g.map((r) => [r.key, r.amount, r.currency]), [["Beta", 200, "EUR"], ["Acme", 100, "USD"], ["No client", null, "USD"]]);
	const mixed = c.groupEntries([e("2026-12-01T15:00:00Z", "2026-12-01T16:00:00Z"), e("2026-12-01T15:00:00Z", "2026-12-01T17:00:00Z", { currency: "EUR" })], "client");
	assert.equal(mixed[0].amount, null);
});
t("subtasks add up to every project above them", () => {
	const a = e("2026-12-01T15:00:00Z", "2026-12-01T16:00:00Z", { projectTree: ["Shop", "Site"] });
	const b = e("2026-12-01T17:00:00Z", "2026-12-01T17:30:00Z", { projectTree: ["Site"] });
	assert.deepEqual(c.groupEntries([a, b], "rollup").map((r) => [r.key, r.ms / 60000]), [["Site", 90], ["Shop", 60]]);
});
t("blocks", () => {
	const text = "x\n```simple-time-tracker\n" + JSON.stringify({ entries: [{ name: "P", subEntries: [{ name: "A", startTime: "2026-12-01T10:00:00Z", endTime: "2026-12-01T11:00:00Z" }, { name: "B", startTime: 1700000000, endTime: 1700003600 }] }, { name: "R", startTime: "2026-12-01T10:00:00Z", endTime: null }, { name: "Bad", startTime: "2026-12-01T10:00:00Z", endTime: "2026-12-01T09:00:00Z" }] }) + "\n```\r\n```timekeep\n{broken\n```\n";
	const p = c.parseBlocks(text);
	assert.deepEqual(p.times.map((x) => x.name), ["P / A", "P / B"]); assert.equal(p.running, 1); assert.equal(p.problems.length, 2);
});
t("day logs", () => {
	const p = c.parseDayLogs([{ date: "2026-12-01", hours: 1.5, note: " a " }, { date: "2026-12-01", hours: 1.5, note: "" }, { date: "2026-12-02", hours: 0, note: "" }, { date: "", hours: 2 }, { date: "2026-02-30", hours: 2 }, { date: "2026-12-03", hours: "x" }, { date: "2026-12-03", hours: -1 }, null, { date: "2026-12-03", hours: "0.25" }]);
	assert.deepEqual(p.logs.map((l) => [c.dayKey(l.start), (l.end - l.start) / 3600000, l.note, l.dayLog]), [["2026-12-01", 1.5, "a", 1], ["2026-12-01", 1.5, "", 2], ["2026-12-03", 0.25, "", 1]]);
	assert.equal(p.problems.length, 4);
	// 24 hours on the day the clocks change stay 24 hours on that day.
	const long = c.parseDayLogs([{ date: "2026-03-08", hours: 24 }]).logs[0];
	assert.equal(c.dayKey(long.start), "2026-03-08"); assert.equal((long.end - long.start) / 3600000, 24);
	const list = p.logs.map((l) => ({ ...e("2026-12-01T15:00:00Z", "2026-12-01T16:00:00Z", { source: "dotpm" }), ...l }));
	assert.equal(new Set(list.map(c.entryKey)).size, 3);
	assert.equal(c.entryKey(list[0]), "2026-12-01|5400000|a|log 1");
	assert.notEqual(c.entryKey({ ...list[0], noteId: "x1" }), c.entryKey({ ...list[0], noteId: "x2" }));
	assert.match(c.toCsv(list), /2026-12-01,,,1.5,/);
	assert.deepEqual(c.buildSheet(list, { ...opt, detail: "entry" }).rows.map((r) => r.notes), ["a", "", ""]);
});
t("csv is safe", () => {
	const csv = c.toCsv([e("2026-12-01T15:00:00Z", "2026-12-01T16:00:00Z", { task: '=HYPERLINK("x")', note: "a, b" })]);
	assert.match(csv, /"'=HYPERLINK\(""x""\)"/); assert.match(csv, /"a, b"/);
});
const l = await import(join(dir, "license.mjs"));
assert.equal(await l.isValidCode("CT1-AAAAA-AAAAA-AAAAA-AAAAA"), false);
if (process.argv[2]) assert.equal(await l.isValidCode(process.argv[2]), true);
console.log("ok unlock code");
