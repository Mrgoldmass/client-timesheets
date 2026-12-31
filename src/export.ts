import { App, normalizePath, TFile } from "obsidian";
import { buildSheet, dayKey, SheetOptions, TimeEntry } from "./core";
import { buildPdf } from "./pdf";
import type { TimesheetSettings } from "./settings";
import { buildXlsx } from "./xlsx";

export interface ExportRequest {
	entries: TimeEntry[];
	client: string;
	number: string;
	pdf: boolean;
	xlsx: boolean;
	unlocked: boolean;
}

export function sheetOptions(s: TimesheetSettings): SheetOptions {
	return {
		detail: s.detail,
		roundMode: s.roundMode,
		roundStep: s.roundStep,
		taxPercent: s.taxPercent,
		showRates: s.showRates,
		defaultCurrency: s.defaultCurrency,
	};
}

async function ensureFolder(app: App, folder: string): Promise<void> {
	let path = "";
	for (const part of folder.split("/").filter(Boolean)) {
		path = path ? `${path}/${part}` : part;
		if (!app.vault.getAbstractFileByPath(path)) await app.vault.createFolder(path);
	}
}

/** Never overwrites: a second export with the same name gets a number. */
export async function saveNew(app: App, folder: string, name: string, extension: string, data: ArrayBuffer | string): Promise<TFile> {
	const root = normalizePath(folder || "/");
	if (root !== "/") await ensureFolder(app, root);
	const safe = name.replace(/[\\/:*?"<>|#^[\]]/g, " ").replace(/\s+/g, " ").trim();
	const base = root === "/" ? safe : `${root}/${safe}`;
	let path = `${base}.${extension}`;
	for (let n = 2; app.vault.getAbstractFileByPath(path); n += 1) path = `${base} ${n}.${extension}`;
	return typeof data === "string" ? app.vault.create(path, data) : app.vault.createBinary(path, data);
}

function toBuffer(bytes: Uint8Array): ArrayBuffer {
	const copy = new ArrayBuffer(bytes.byteLength);
	new Uint8Array(copy).set(bytes);
	return copy;
}

async function readLogo(app: App, path: string): Promise<{ bytes: ArrayBuffer; png: boolean } | null> {
	if (!path) return null;
	const file = app.vault.getAbstractFileByPath(normalizePath(path));
	if (!(file instanceof TFile)) throw new Error(`The logo was not found at ${path}.`);
	const extension = file.extension.toLowerCase();
	if (!["png", "jpg", "jpeg"].includes(extension)) throw new Error("The logo must be a PNG or JPG image.");
	return { bytes: await app.vault.readBinary(file), png: extension === "png" };
}

export async function exportTimesheet(app: App, s: TimesheetSettings, request: ExportRequest): Promise<{ files: TFile[]; keys: string[] }> {
	const sheet = buildSheet(request.entries, sheetOptions(s));
	const info = {
		title: s.title,
		number: request.number,
		client: request.client,
		from: s.fromBlock.split(/\r?\n/).map((line) => line.trim()).filter(Boolean),
		footer: s.footer,
		taxLabel: s.taxLabel,
		taxPercent: s.taxPercent,
	};
	const span = sheet.from === sheet.to ? sheet.from : `${sheet.from} to ${sheet.to}`;
	const name = [s.title, request.number, request.client, span].filter(Boolean).join(" ");
	const files: TFile[] = [];
	if (request.pdf) {
		const bytes = await buildPdf(sheet, { ...info, paper: s.paper, logo: await readLogo(app, s.logoPath), preview: !request.unlocked, issued: dayKey(Date.now()) });
		files.push(await saveNew(app, s.folder, request.unlocked ? name : `${name} preview`, "pdf", toBuffer(bytes)));
	}
	if (request.xlsx && request.unlocked) {
		files.push(await saveNew(app, s.folder, name, "xlsx", toBuffer(buildXlsx(sheet, request.entries, info))));
	}
	return { files, keys: sheet.entryKeys };
}
