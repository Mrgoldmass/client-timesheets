import { strToU8, zipSync } from "fflate";
import { dayKey, dayStart, endClock, moneyDigits, round2, Sheet, startClock, TimeEntry } from "./core";

interface DocInfo {
	title: string;
	number: string;
	client: string;
	from: string[];
	footer: string;
	taxLabel: string;
	taxPercent: number;
}

const enum Style {
	Plain = 0,
	Title = 1,
	Head = 2,
	Date = 3,
	Hours = 4,
	Money = 5,
	Bold = 6,
	BoldHours = 7,
	BoldMoney = 8,
	Wrap = 9,
	HeadRight = 10,
}

const esc = (text: string) =>
	text
		// Control characters are not allowed in XML, and a pasted note can contain them.
		// eslint-disable-next-line no-control-regex -- the range is the point of this pattern
		.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "")
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");

const str = (ref: string, text: string, style: number = Style.Plain) => `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${esc(text)}</t></is></c>`;
const num = (ref: string, value: number, style: number) => `<c r="${ref}" s="${style}"><v>${value}</v></c>`;
const formula = (ref: string, text: string, value: number, style: number) => `<c r="${ref}" s="${style}"><f>${esc(text)}</f><v>${value}</v></c>`;

/** Excel counts days from 1899-12-30. */
function serial(key: string): number | null {
	const start = dayStart(key);
	if (start === null) return null;
	const d = new Date(start);
	return Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(1899, 11, 30)) / 86400000);
}

const date = (ref: string, key: string) => {
	const value = serial(key);
	return value === null ? str(ref, key) : num(ref, value, Style.Date);
};

const row = (index: number, cells: string[]) => `<row r="${index}">${cells.join("")}</row>`;

function worksheet(rows: string[], widths: number[], freeze: number, landscape: boolean): string {
	const cols = widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("");
	const pane = `<sheetViews><sheetView workbookViewId="0" showGridLines="0"><pane ySplit="${freeze}" topLeftCell="A${freeze + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`;
	return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>${pane}<cols>${cols}</cols><sheetData>${rows.join("")}</sheetData><pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/><pageSetup orientation="${landscape ? "landscape" : "portrait"}" fitToWidth="1" fitToHeight="0"/></worksheet>`;
}

export function buildXlsx(sheet: Sheet, entries: TimeEntry[], info: DocInfo): Uint8Array {
	const money = sheet.subtotal !== null;
	const out: string[] = [];
	let r = 1;
	const line = (cells: string[]) => {
		out.push(row(r, cells));
		r += 1;
	};
	line([str("A1", info.title, Style.Title)]);
	const meta: [string, string][] = [];
	if (info.number) meta.push(["Number", info.number]);
	if (info.client) meta.push(["Client", info.client]);
	meta.push(["Period", sheet.from === sheet.to ? sheet.from : `${sheet.from} to ${sheet.to}`]);
	info.from.forEach((text, i) => meta.push([i === 0 ? "From" : "", text]));
	for (const [label, value] of meta) line([str(`A${r}`, label, Style.Bold), str(`B${r}`, value)]);
	r += 1;
	const head = ["Date", "Task", "Project", "Notes", "Hours", ...(money ? [`Rate (${sheet.currency})`, `Amount (${sheet.currency})`] : [])];
	line(head.map((text, i) => str(`${"ABCDEFG"[i]}${r}`, text, i >= 4 ? Style.HeadRight : Style.Head)));
	const headRow = r - 1;
	const first = r;
	const digits = moneyDigits(sheet.currency);
	for (const item of sheet.rows) {
		const cells = [date(`A${r}`, item.date), str(`B${r}`, item.task, Style.Wrap), str(`C${r}`, item.project, Style.Wrap), str(`D${r}`, item.notes, Style.Wrap), num(`E${r}`, item.hours, Style.Hours)];
		if (item.rate !== null && item.amount !== null) {
			cells.push(num(`F${r}`, item.rate, Style.Money), formula(`G${r}`, `ROUND(E${r}*F${r},${digits})`, item.amount, Style.Money));
		}
		line(cells);
	}
	const last = r - 1;
	const totals = r;
	line([
		str(`A${r}`, money ? "Subtotal" : "Total hours", Style.Bold),
		formula(`E${r}`, `SUM(E${first}:E${last})`, sheet.hours, Style.BoldHours),
		...(sheet.subtotal !== null ? [formula(`G${r}`, `SUM(G${first}:G${last})`, sheet.subtotal, Style.BoldMoney)] : []),
	]);
	if (sheet.tax !== null && sheet.total !== null) {
		line([str(`A${r}`, `${info.taxLabel} ${info.taxPercent}%`), formula(`G${r}`, `ROUND(G${totals}*${info.taxPercent}/100,${digits})`, sheet.tax, Style.Money)]);
	}
	if (sheet.total !== null) {
		const expr = sheet.tax !== null ? `G${totals}+G${totals + 1}` : `G${totals}`;
		line([str(`A${r}`, "Total", Style.Bold), formula(`G${r}`, expr, sheet.total, Style.BoldMoney)]);
	}
	if (info.footer.trim()) {
		r += 1;
		for (const text of info.footer.split(/\r?\n/)) line([str(`A${r}`, text)]);
	}

	const raw: string[] = [row(1, ["Date", "Start", "End", "Hours", "Client", "Project", "Task", "Notes", "Source"].map((text, i) => str(`${"ABCDEFGHI"[i]}1`, text, i === 3 ? Style.HeadRight : Style.Head)))];
	[...entries]
		.sort((a, b) => a.start - b.start)
		.forEach((e, i) => {
			const n = i + 2;
			raw.push(
				row(n, [
					date(`A${n}`, dayKey(e.start)),
					str(`B${n}`, startClock(e)),
					str(`C${n}`, endClock(e)),
					num(`D${n}`, round2((e.end - e.start) / 3600000), Style.Hours),
					...[e.client, e.project, e.task, e.note, e.source].map((text, j) => str(`${"EFGHI"[j]}${n}`, text, Style.Wrap)),
				]),
			);
		});

	const moneyFormat = digits === 0 ? "#,##0" : `#,##0.${"0".repeat(digits)}`;
	const xf = (numFmt: number, font: number, fill: number, extra = "") =>
		`<xf numFmtId="${numFmt}" fontId="${font}" fillId="${fill}" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1"${extra ? " applyAlignment=\"1\"" : ""}>${extra}</xf>`;
	const top = `<alignment vertical="top" wrapText="1"/>`;
	const topOnly = `<alignment vertical="top"/>`;
	const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="2"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd"/><numFmt numFmtId="165" formatCode="${moneyFormat}"/></numFmts><fonts count="4"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="18"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1F3A4D"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="11">${[
		xf(0, 0, 0, topOnly),
		xf(0, 1, 0),
		xf(0, 2, 2),
		xf(164, 0, 0, `<alignment horizontal="left" vertical="top"/>`),
		xf(2, 0, 0, topOnly),
		xf(165, 0, 0, topOnly),
		xf(0, 3, 0, topOnly),
		xf(2, 3, 0, topOnly),
		xf(165, 3, 0, topOnly),
		xf(0, 0, 0, top),
		xf(0, 2, 2, `<alignment horizontal="right"/>`),
	].join("")}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

	const files: Record<string, string> = {
		"[Content_Types].xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`,
		"_rels/.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
		"xl/workbook.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Timesheet" sheetId="1" r:id="rId1"/><sheet name="Time entries" sheetId="2" r:id="rId2"/></sheets></workbook>`,
		"xl/_rels/workbook.xml.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
		"xl/styles.xml": styles,
		"xl/worksheets/sheet1.xml": worksheet(out, money ? [13, 36, 22, 40, 9, 12, 14] : [13, 36, 22, 46, 9], headRow, money),
		"xl/worksheets/sheet2.xml": worksheet(raw, [12, 8, 8, 8, 20, 22, 36, 40, 26], 1, true),
	};
	return zipSync(Object.fromEntries(Object.entries(files).map(([name, text]) => [name, strToU8(text)])));
}
