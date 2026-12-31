import { degrees, PDFDocument, PDFFont, PDFImage, PDFPage, rgb, StandardFonts } from "pdf-lib";
import { formatMoney, Sheet } from "./core";

export interface PdfInfo {
	title: string;
	number: string;
	client: string;
	from: string[];
	footer: string;
	taxLabel: string;
	taxPercent: number;
	paper: "A4" | "Letter";
	logo: { bytes: ArrayBuffer; png: boolean } | null;
	preview: boolean;
	issued: string;
}

const INK = rgb(0.13, 0.16, 0.2);
const SOFT = rgb(0.42, 0.46, 0.5);
const RULE = rgb(0.82, 0.84, 0.86);
const BAND = rgb(0.12, 0.23, 0.3);
const WHITE = rgb(1, 1, 1);
const MARGIN = 46;
const SCALE = 4;

type Color = ReturnType<typeof rgb>;

interface Column {
	head: string;
	x: number;
	width: number;
	right: boolean;
}

/**
 * The built-in PDF fonts only cover Western European text. Anything else, such as Thai,
 * Japanese or Polish, is drawn with the device's own fonts and placed as a sharp image.
 */
class Writer {
	private images = new Map<string, PDFImage>();
	private context: CanvasRenderingContext2D | null = null;

	constructor(
		private doc: PDFDocument,
		private regular: PDFFont,
		private strong: PDFFont,
	) {}

	private native(text: string): boolean {
		try {
			this.regular.encodeText(text);
			return true;
		} catch {
			return false;
		}
	}

	private canvas(size: number, bold: boolean): CanvasRenderingContext2D {
		this.context ??= activeDocument.createElement("canvas").getContext("2d");
		if (!this.context) throw new Error("This device cannot draw text for the PDF.");
		this.context.font = `${bold ? "bold " : ""}${size * SCALE}px Helvetica, Arial, sans-serif`;
		return this.context;
	}

	width(text: string, size: number, bold = false): number {
		if (this.native(text)) return (bold ? this.strong : this.regular).widthOfTextAtSize(text, size);
		return this.canvas(size, bold).measureText(text).width / SCALE;
	}

	async draw(page: PDFPage, text: string, x: number, y: number, size: number, options: { bold?: boolean; color?: Color; right?: number } = {}): Promise<void> {
		if (!text) return;
		const bold = options.bold ?? false;
		const color = options.color ?? INK;
		const left = options.right === undefined ? x : options.right - this.width(text, size, bold);
		if (this.native(text)) {
			page.drawText(text, { x: left, y, size, font: bold ? this.strong : this.regular, color });
			return;
		}
		const key = `${size}|${bold}|${color.red},${color.green},${color.blue}|${text}`;
		let image = this.images.get(key);
		if (!image) {
			const width = Math.ceil(this.canvas(size, bold).measureText(text).width) + SCALE * 2;
			const height = Math.ceil(size * SCALE * 1.7);
			const canvas = activeDocument.createElement("canvas");
			canvas.width = width;
			canvas.height = height;
			const g = canvas.getContext("2d");
			if (!g) throw new Error("This device cannot draw text for the PDF.");
			g.font = this.canvas(size, bold).font;
			g.fillStyle = `rgb(${[color.red, color.green, color.blue].map((c) => Math.round(c * 255)).join(",")})`;
			g.textBaseline = "alphabetic";
			g.fillText(text, 0, size * SCALE * 1.2);
			image = await this.doc.embedPng(canvas.toDataURL("image/png"));
			this.images.set(key, image);
		}
		page.drawImage(image, { x: left, y: y - size * 0.5, width: image.width / SCALE, height: image.height / SCALE });
	}

	wrap(text: string, width: number, size: number, bold = false): string[] {
		const lines: string[] = [];
		for (const paragraph of text.replace(/\t/g, " ").split(/\r?\n/)) {
			let line = "";
			for (const word of paragraph.split(/ +/).filter(Boolean)) {
				const joined = line ? `${line} ${word}` : word;
				if (this.width(joined, size, bold) <= width) {
					line = joined;
					continue;
				}
				if (line) lines.push(line);
				line = "";
				// A single long word, or a language without spaces, is split between characters.
				for (const part of this.characters(word)) {
					if (line && this.width(line + part, size, bold) > width) {
						lines.push(line);
						line = part;
					} else line += part;
				}
			}
			lines.push(line);
		}
		return lines;
	}

	private characters(word: string): string[] {
		return [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(word)].map((s) => s.segment);
	}
}

export async function buildPdf(sheet: Sheet, info: PdfInfo): Promise<Uint8Array> {
	const doc = await PDFDocument.create();
	doc.setTitle([info.title, info.number, info.client].filter(Boolean).join(" "));
	doc.setCreator("Client Timesheets");
	const w = new Writer(doc, await doc.embedFont(StandardFonts.Helvetica), await doc.embedFont(StandardFonts.HelveticaBold));
	const [pageWidth, pageHeight]: [number, number] = info.paper === "Letter" ? [612, 792] : [595.28, 841.89];
	const right = pageWidth - MARGIN;
	const inner = right - MARGIN;
	const money = sheet.subtotal !== null;
	const bottom = MARGIN + 26;

	let page = doc.addPage([pageWidth, pageHeight]);
	let y = pageHeight - MARGIN;

	// Heading: title on the left, logo on the right.
	let logoBottom = y;
	if (info.logo) {
		const image = info.logo.png ? await doc.embedPng(info.logo.bytes) : await doc.embedJpg(info.logo.bytes);
		const fit = Math.min(150 / image.width, 54 / image.height, 1);
		const height = image.height * fit;
		page.drawImage(image, { x: right - image.width * fit, y: y - height, width: image.width * fit, height });
		logoBottom = y - height;
	}
	y -= 22;
	for (const text of w.wrap(info.title, inner - 170, 24, true)) {
		await w.draw(page, text, MARGIN, y, 24, { bold: true });
		y -= 28;
	}
	const period = sheet.from === sheet.to ? sheet.from : `${sheet.from} to ${sheet.to}`;
	for (const text of [info.number ? `No. ${info.number}` : "", `Period: ${period}`, `Issued: ${info.issued}`].filter(Boolean)) {
		await w.draw(page, text, MARGIN, y + 6, 10, { color: SOFT });
		y -= 14;
	}
	y = Math.min(y, logoBottom) - 14;

	const half = inner / 2 - 12;
	const blocks: { head: string; lines: string[]; x: number }[] = [];
	if (info.from.length > 0) blocks.push({ head: "From", lines: info.from.flatMap((t) => w.wrap(t, half, 10)), x: MARGIN });
	if (info.client) blocks.push({ head: "For", lines: w.wrap(info.client, half, 10), x: info.from.length > 0 ? MARGIN + inner / 2 + 12 : MARGIN });
	for (const block of blocks) {
		await w.draw(page, block.head, block.x, y, 9, { bold: true, color: SOFT });
		let lineY = y - 15;
		for (const text of block.lines) {
			await w.draw(page, text, block.x, lineY, 10);
			lineY -= 14;
		}
	}
	if (blocks.length > 0) y -= 15 + 14 * Math.max(...blocks.map((b) => b.lines.length)) + 16;

	// Table.
	const dateWidth = sheet.rows.some((r) => r.date.length > 10) ? 82 : 62;
	const showNotes = sheet.rows.some((r) => r.notes);
	const numbers = money ? [44, 62, 74] : [50];
	const flexible = inner - dateWidth - numbers.reduce((a, b) => a + b, 0);
	const taskWidth = showNotes ? flexible * 0.55 : flexible;
	const columns: Column[] = [];
	let cursor = MARGIN;
	const add = (head: string, width: number, alignRight = false) => {
		columns.push({ head, x: cursor, width, right: alignRight });
		cursor += width;
	};
	add("Date", dateWidth);
	add("Task", taskWidth);
	if (showNotes) add("Notes", flexible - taskWidth);
	add("Hours", numbers[0]!, true);
	if (money) {
		add("Rate", numbers[1]!, true);
		add("Amount", numbers[2]!, true);
	}
	const pad = 6;
	const header = async () => {
		page.drawRectangle({ x: MARGIN, y: y - 7, width: inner, height: 20, color: BAND });
		for (const c of columns) await w.draw(page, c.head, c.x + pad, y, 9, { bold: true, color: WHITE, ...(c.right ? { right: c.x + c.width - pad } : {}) });
		y -= 22;
	};
	const newPage = () => {
		page = doc.addPage([pageWidth, pageHeight]);
		y = pageHeight - MARGIN - 10;
	};
	await header();
	for (const item of sheet.rows) {
		const amount = item.amount === null ? "" : formatMoney(item.amount, sheet.currency);
		const values = [item.date, item.task, ...(showNotes ? [item.notes] : []), item.hours.toFixed(2), ...(money ? [item.rate === null ? "" : formatMoney(item.rate, sheet.currency), amount] : [])];
		const cells: { text: string; color: Color }[][] = [];
		values.forEach((value, i) => {
			const c = columns[i]!;
			const lines = c.right ? [value] : w.wrap(value, c.width - pad * 2, 9);
			const cell = lines.map((text) => ({ text, color: INK }));
			if (c.head === "Task" && item.project && item.project !== item.task) {
				cell.push(...w.wrap(item.project, c.width - pad * 2, 8).map((text) => ({ text, color: SOFT })));
			}
			cells.push(cell);
		});
		// Very long notes continue on the next page instead of running off this one.
		let offset = 0;
		const count = Math.max(...cells.map((c) => c.length));
		while (offset < count) {
			let room = Math.floor((y - bottom) / 12);
			if (room < Math.min(count - offset, 3)) {
				newPage();
				await header();
				room = Math.floor((y - bottom) / 12);
			}
			const take = Math.min(room, count - offset);
			for (let line = 0; line < take; line += 1) {
				for (const [i, cell] of cells.entries()) {
					const part = cell[offset + line];
					const c = columns[i]!;
					if (part) await w.draw(page, part.text, c.x + pad, y - 2 - line * 12, 9, { color: part.color, ...(c.right ? { right: c.x + c.width - pad } : {}) });
				}
			}
			y -= take * 12 + 4;
			offset += take;
		}
		page.drawLine({ start: { x: MARGIN, y: y + 3 }, end: { x: right, y: y + 3 }, thickness: 0.5, color: RULE });
		y -= 8;
	}

	// Totals.
	const totals: { label: string; value: string; strong: boolean }[] = [{ label: "Total hours", value: sheet.hours.toFixed(2), strong: !money }];
	if (sheet.tax !== null && sheet.subtotal !== null) {
		totals.push({ label: "Subtotal", value: formatMoney(sheet.subtotal, sheet.currency), strong: false });
		totals.push({ label: `${info.taxLabel} ${info.taxPercent}%`, value: formatMoney(sheet.tax, sheet.currency), strong: false });
	}
	if (sheet.total !== null) totals.push({ label: "Total", value: formatMoney(sheet.total, sheet.currency), strong: true });
	if (y - totals.length * 18 < bottom) newPage();
	y -= 8;
	for (const line of totals) {
		const size = line.strong ? 12 : 10;
		await w.draw(page, line.label, 0, y, size, { bold: line.strong, right: right - 110 });
		await w.draw(page, line.value, 0, y, size, { bold: line.strong, right: right - pad });
		y -= 18;
	}
	if (info.footer.trim()) {
		y -= 12;
		for (const text of w.wrap(info.footer.trim(), inner, 9.5)) {
			if (y < bottom) newPage();
			await w.draw(page, text, MARGIN, y, 9.5, { color: SOFT });
			y -= 13;
		}
	}

	const pages = doc.getPages();
	for (const [i, p] of pages.entries()) {
		await w.draw(p, `Page ${i + 1} of ${pages.length}`, 0, MARGIN - 14, 8, { color: SOFT, right });
		if (!info.preview) continue;
		await w.draw(p, "Free preview from the Client Timesheets plugin", MARGIN, MARGIN - 14, 8, { color: SOFT });
		const font = await doc.embedFont(StandardFonts.HelveticaBold);
		p.drawText("PREVIEW", { x: pageWidth / 2 - 175, y: pageHeight / 2 - 150, size: 92, font, color: rgb(0.75, 0.2, 0.2), opacity: 0.16, rotate: degrees(38) });
	}
	return doc.save();
}
