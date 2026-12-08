/**
 * PDF bytes → Markdown / text: open with pdf.js, extract the selected pages one by one (progress + cancel between
 * pages), then run the pure pipeline. Shared by the worker engine and the Node runner (`scripts/run-pdf-md.ts`).
 */
import { ConversionError, parsePageRange } from '@univerter/core';
import { closePdf, documentLanguage, extractPage, mapOpenError, openPdf, type PdfAssets, type PdfjsLib } from './extract.ts';
import { extractFigureImages, MAX_TOTAL, type ImageFile } from './images.ts';
import { renderRegions, withMargin, type CanvasMaker } from './render.ts';
import { cleanOcrResult, buildLexicon, type Correction } from './ocr-clean.ts';
import { dropNoise, encodePgm, looksLikeText, ocrItems, rereadScripts, withOcrText, type OcrEngine, type OcrFactory, type OcrMode, type OcrResult } from './ocr.ts';
import { backgroundOf, findGrids, pixelGridClean, readTable } from './ocr-table.ts';
import { findPictureText, type PictureTextRegion } from './picture-text.ts';
import { analyzePages, fillFigures, renderAnalysis, splicePages, type Analysis, type ConvertResult, type FigureRef } from './pipeline.ts';
import type { Block } from './blocks.ts';
import type { Box, Flavor, OcrTable, PageBreaks, PageData, TextItem } from './types.ts';

export interface ConvertPdfOptions {
	target: 'md' | 'txt';
	flavor?: Flavor;
	pageBreaks?: PageBreaks;
	/** Page range like "1-5, 8"; empty = all pages. */
	pages?: string;
	/** "Include images": write the figures' pictures as extra files (Markdown only). */
	images?: boolean;
	/** Makes canvases for rendered regions ("Include images", iteration 4). Without one, those keep their placeholder. */
	canvas?: CanvasMaker;
	assets?: PdfAssets;
	/** A pdf.js `PDFWorker` to open the document on (the engine keeps one nested worker); default: pdf.js decides. */
	pdfWorker?: unknown;
	signal?: AbortSignal;
	onProgress?: (fraction: number, label?: string) => void;
	/** OCR for picture-of-text slides and scanned pages (D15). Default 'off' here; the app's default is 'ask'. */
	ocr?: OcrMode;
	/** Tesseract language code ("eng", "fra"…). */
	ocrLanguage?: string;
	/** Creates the OCR engine (only called when OCR actually runs). Without one, 'always' behaves like 'ask'. */
	ocrEngine?: OcrFactory;
	/** 'ask' mode: called once when picture-of-text slides / pages exist. */
	onSuggest?: (s: OcrSuggestion) => void;
	/** A non-fatal problem in plain words ("OCR could not start…"). */
	onWarn?: (message: string) => void;
	/**
	 * Internal switches for iteration 4's features (not user options; all on by default). With one off, that
	 * feature behaves exactly as in iteration 3, so a regression can be traced to one feature.
	 */
	features?: EngineFeatures;
}

export interface EngineFeatures {
	/**
	 * Table screenshots → Markdown tables from OCR word boxes (D18 1), only for clean grids (D18 rule 2); OCR only fills
	 * pictures and never changes real text (rule 1).
	 */
	tableOcr?: boolean;
	/** "Include images": vector figures and unread equations rendered as images (D18 2). */
	renderRegions?: boolean;
	/** OCR'd words corrected against the document's own text (D18 3). */
	ocrCleanup?: boolean;
	/** Side-by-side text boxes and diagram labels read box by box, not straight across (iteration 4.1). */
	blockOrder?: boolean;
	/** Image credit lines ("Image: https://…") follow "Include images": kept by their picture when on, left out when off (iteration 4.1). */
	creditLines?: boolean;
	/** Pages with no text layer handled per picture: text → OCR / note, photo → figure, blank → nothing (iteration 4.3). */
	textlessPages?: boolean;
	/** Document tables whose cells wrap over several lines rebuilt as tables (iteration 4.3). */
	wrappedTables?: boolean;
}

/** The feature switches with defaults applied (all on; `false` switches one off). */
export function featuresOf(f: EngineFeatures = {}): Required<EngineFeatures> {
	return { tableOcr: f.tableOcr !== false, renderRegions: f.renderRegions !== false, ocrCleanup: f.ocrCleanup !== false, blockOrder: f.blockOrder !== false, creditLines: f.creditLines !== false, textlessPages: f.textlessPages !== false, wrappedTables: f.wrappedTables !== false };
}

/** What the 'ask' mode offers (maps onto core's `Suggestion`). */
export interface OcrSuggestion {
	id: 'pdf-ocr';
	message: string;
	actionLabel: string;
	options: { ocr: 'always' };
	/** Regions found (for tests and the scoreboard). */
	regions: number;
	/** Pages / slides with at least one region. */
	pages: number[];
}

/** "4 slides are pictures of text." / "1 page is a picture of text." */
export function ocrSuggestion(pages: readonly number[], deck: boolean, regions: number): OcrSuggestion {
	const n = pages.length;
	const unit = deck ? (n === 1 ? 'slide' : 'slides') : n === 1 ? 'page' : 'pages';
	return {
		id: 'pdf-ocr',
		message: n === 1 ? `1 ${unit} is a picture of text.` : `${n} ${unit} are pictures of text.`,
		actionLabel: `Read ${n} ${unit} with OCR`,
		options: { ocr: 'always' },
		regions,
		pages: [...pages]
	};
}

export interface ConvertPdfResult extends ConvertResult {
	/** Extracted figure images (empty unless `images` is on). */
	images: ImageFile[];
	/** Picture-of-text detection and OCR (absent when OCR is off). */
	ocr?: OcrReport;
}

export interface OcrReport {
	/** Regions detected as pictures of text: page + figure id (undefined for a scanned page). */
	detected: Array<{ page: number; scanned: boolean; table?: boolean }>;
	/** Regions read (OCR ran and the result was confirmed as text); `tables`: Markdown tables rebuilt from it. */
	read: Array<{ page: number; ms: number; conf: number; words: number; tables?: number }>;
	/** Regions OCR'd whose result was dropped (not text; for a table, why its grid is not clean). */
	rejected: Array<{ page: number; conf: number; reason?: string }>;
	/** Time to start the OCR engine (download + init), ms. */
	initMs?: number;
	/** OCR clean-up (iteration 4): every word changed, before → after. */
	corrections?: Correction[];
}

export async function convertPdf(pdfjs: PdfjsLib, data: Uint8Array, o: ConvertPdfOptions): Promise<ConvertPdfResult> {
	const doc = await openPdf(pdfjs, data, o.assets, o.pdfWorker);
	try {
		const nums = parsePageRange(o.pages ?? '', doc.numPages);
		if (!nums.length) throw new ConversionError('invalid-options', `The page range "${o.pages}" has no pages in this ${doc.numPages}-page PDF.`);
		const pages: PageData[] = [];
		const failed: string[] = [];
		for (let i = 0; i < nums.length; i++) {
			if (o.signal?.aborted) throw new ConversionError('cancelled');
			o.onProgress?.((i / nums.length) * 0.88, `Page ${i + 1} of ${nums.length}`);
			try {
				pages.push(await extractPage(pdfjs, doc, nums[i]!));
			} catch (e) {
				if (e instanceof ConversionError) throw e;
				// one unreadable page should not sink the document
				failed.push(`page ${nums[i]}: ${e instanceof Error ? e.message : String(e)}`);
				pages.push({ num: nums[i]!, width: 612, height: 792, items: [], images: [] });
			}
		}
		if (o.signal?.aborted) throw new ConversionError('cancelled');
		o.onProgress?.(0.9, 'Building Markdown');
		const lang = await documentLanguage(doc);
		const features = featuresOf(o.features);
		const aopts = { lang, blockOrder: features.blockOrder, textlessPages: features.textlessPages, wrappedTables: features.wrappedTables };
		let analysis = analyzePages(pages, aopts);
		const mode = o.ocr ?? 'off';
		let report: OcrReport | undefined;
		const findOpts = { tables: features.tableOcr, gridClean: pixelGridClean, slides: features.textlessPages };
		if (mode !== 'off') {
			const regions = await findPictureText(pdfjs, doc, pages, analysis, o.signal, undefined, findOpts);
			if (o.signal?.aborted) throw new ConversionError('cancelled');
			report = { detected: regions.map((r) => (r.kind === 'table' ? { page: r.page, scanned: r.scanned, table: true } : { page: r.page, scanned: r.scanned })), read: [], rejected: [] };
			const runOcr = mode === 'always' && regions.length > 0 && !!o.ocrEngine;
			if (runOcr) {
				const read = await readRegions(pages, regions, o, report);
				// OCR could not start: the pictures of text say so (a label, never the "Turn on OCR" note with Always)
				if (!read) markUnread(analysis, regions.map((r) => ({ ...r, textless: false })));
				const fills = read ?? [];
				// a page with no real text (a scan, a pasted slide, iteration 4.3) is analysed again with its OCR text as
				// its content; everywhere else OCR only fills its picture: real text is analysed once and never changes (D18)
				const own = fills.filter((f) => !f.figureId || f.textless);
				if (own.length) {
					let withOcr = pages.slice();
					for (const f of own) withOcr = withOcr.map((p) => (p.num === f.page ? withOcrText(p, f, f.items, f.tables, f.pictures) : p));
					const nums = new Set(own.map((f) => f.page));
					const re = analyzePages(withOcr, { ...aopts, ownPages: features.textlessPages ? nums : undefined });
					analysis = features.textlessPages ? splicePages(analysis, re, nums, pages[0]!.num) : re;
				}
				analysis = fillFigures(analysis, fills.filter((f) => f.figureId && !f.textless), features.blockOrder);
			} else if (regions.length) {
				const nums = [...new Set(regions.map((r) => r.page))].sort((a, b) => a - b);
				if (mode === 'ask' || !o.ocrEngine) o.onSuggest?.(ocrSuggestion(nums, analysis.info.deck, regions.length));
				markUnread(analysis, regions);
			}
		} else if (analysis.textless.size) {
			// OCR off: a picture of text on a page with no text layer says that OCR can read it (iteration 4.3); a photo
			// stays a figure, a blank page stays empty
			const only = new Set(analysis.figures.filter((f) => analysis.textless.has(f.page)).map((f) => f.id));
			if (only.size) markUnread(analysis, await findPictureText(pdfjs, doc, pages, analysis, o.signal, undefined, { ...findOpts, only }));
		}
		let images: ImageFile[] = [];
		let figureImages: Map<string, string> | undefined;
		let equationImages: Map<string, string> | undefined;
		const draw = o.images && o.target === 'md' && features.renderRegions && o.canvas ? o.canvas : null;
		if (o.images && o.target === 'md' && analysis.figures.length) {
			o.onProgress?.(0.97, 'Saving images');
			// figures: 2 pt around them
			const byNum = new Map(pages.map((p) => [p.num, p]));
			const render = draw ? async (figs: FigureRef[]) => new Map([...(await renderRegions(doc, figs.map((f) => ({ key: f.id, page: f.page, box: withMargin(withRules(f.box, byNum.get(f.page)), 2) })), draw, o.signal))].map(([k, v]) => [k, v.bytes])) : undefined;
			const r = await extractFigureImages(pdfjs, doc, analysis.figures, o.signal, render);
			if (o.signal?.aborted) throw new ConversionError('cancelled');
			images = r.files;
			figureImages = r.paths;
		}
		if (draw && analysis.equations.length) {
			o.onProgress?.(0.98, 'Saving images');
			// equations: a third of the text size around them (limits and scripts reach past the glyph boxes)
			const eqs = analysis.equations.slice(0, Math.max(0, MAX_TOTAL - images.length));
			const r = await renderRegions(doc, eqs.map((e) => ({ key: e.id, page: e.page, box: withMargin(e.box, Math.max(2, e.size / 3)) })), draw, o.signal);
			if (o.signal?.aborted) throw new ConversionError('cancelled');
			equationImages = new Map();
			let n = 0;
			for (const e of eqs) {
				const im = r.get(e.id);
				if (!im) continue;
				const path = `images/equation-${++n}.png`;
				equationImages.set(e.id, path);
				images.push({ path, type: 'image/png', bytes: im.bytes });
			}
		}
		o.onProgress?.(0.99, 'Building Markdown');
		const res = renderAnalysis(analysis, { target: o.target, flavor: o.flavor ?? 'gfm', pageBreaks: o.pageBreaks ?? 'none', figureImages, ...(equationImages?.size ? { equationImages } : {}), ...(features.creditLines ? { credits: { images: !!o.images } } : {}) });
		guardEmpty(res.text, pages, failed);
		return report ? { ...res, images, ocr: report } : { ...res, images };
	} catch (e) {
		if (e instanceof ConversionError) throw e;
		throw mapOpenError(e);
	} finally {
		await closePdf(doc);
	}
}

/** Shown instead of writing an empty file when pdf.js failed or the PDF's text went missing (D26). */
export const EMPTY_RESULT_MESSAGE = "This PDF's text couldn't be read, so no empty file was saved. Try again, or try another browser.";

/**
 * Never hand back an empty file for a PDF that has text, or when pdf.js reported errors (D26). An older WebKit made
 * pdf.js's modern build fail on every page and the result was an empty .md with no error. A PDF that really has no
 * text and no errors (blank pages) still gives its (empty) output.
 */
export function guardEmpty(text: string, pages: readonly PageData[], failed: readonly string[]): void {
	if (text.trim() !== '') return;
	const hasText = pages.some((p) => p.items.some((it) => it.str.trim() !== ''));
	if (!failed.length && !hasText) return;
	const detail = failed.length ? `pdf.js failed on ${failed.length} of ${pages.length} pages (${failed[0]})` : `the PDF has text on ${pages.filter((p) => p.items.some((it) => it.str.trim() !== '')).length} pages but the output is empty`;
	throw new ConversionError('internal', EMPTY_RESULT_MESSAGE, { detail });
}

/**
 * A drawn figure's box grown to the rules (axes, frames) that cross it, then to the text runs it cuts through (axis
 * labels), so a chart keeps its axes and labels.
 */
function withRules(b: Box, p: PageData | undefined): Box {
	let box = { ...b };
	const grow = (r: Box) => {
		if (r.x0 <= box.x1 && box.x0 <= r.x1 && r.y0 <= box.y1 && box.y0 <= r.y1) box = { x0: Math.min(box.x0, r.x0), y0: Math.min(box.y0, r.y0), x1: Math.max(box.x1, r.x1), y1: Math.max(box.y1, r.y1) };
	};
	for (let pass = 0; pass < 2; pass++) for (const r of p?.rules ?? []) grow(r);
	for (const it of p?.items ?? []) if (it.str.trim()) grow({ x0: it.x, y0: it.y - 0.8 * it.size, x1: it.x + it.w, y1: it.y + 0.25 * it.size });
	return box;
}

/** Picture-of-text figures that were not read keep a placeholder that says so. */
function markUnread(a: Analysis, regions: readonly PictureTextRegion[]): void {
	const ids = new Set(regions.filter((r) => !r.textless).map((r) => r.figureId).filter(Boolean));
	for (const b of a.blocks) if (b.kind === 'figure' && b.id && ids.has(b.id)) b.label = 'picture of text, not read';
	// a page with no text layer whose picture is text: one note for the page, in place of its first such picture
	const notes = new Map(regions.filter((r) => r.textless && r.figureId).map((r) => [r.figureId!, r.page]));
	if (!notes.size) return;
	const noted = new Set<number>();
	a.blocks = a.blocks.flatMap((b): Block[] => {
		if (b.kind !== 'figure' || !b.id || !notes.has(b.id)) return [b];
		const page = notes.get(b.id)!;
		if (noted.has(page)) return [];
		noted.add(page);
		return [{ kind: 'note', text: `Page ${page} has no text. Turn on OCR to read it.`, page }];
	});
	a.figures = a.figures.filter((f) => !notes.has(f.id));
}

/**
 * OCR every region, confirm it reads as text, and put the words on the page as ordinary text items. Returns the
 * new pages, or null when nothing was read.
 */
/** What OCR read for one region: text items and tables, to fill its picture (never to touch the page's real text). */
export interface OcrFill {
	page: number;
	/** The figure the region was (its placeholder is replaced); undefined for a whole scanned page. */
	figureId?: string;
	box: PictureTextRegion['box'];
	items: TextItem[];
	tables: OcrTable[];
	/** On a page with no text layer: the OCR text is the page's content (iteration 4.3). */
	textless?: boolean;
	/** Parts of the picture that stay pictures (a table inside a pasted slide whose grid is not clean). */
	pictures?: Box[];
}

/**
 * OCR every region and confirm it reads as text (a table region also needs a clean grid). Returns what each region
 * read; regions that fail are left out, so their picture stays exactly as without OCR.
 */
async function readRegions(pages: readonly PageData[], regions: readonly PictureTextRegion[], o: ConvertPdfOptions, report: OcrReport): Promise<OcrFill[] | null> {
	let engine: OcrEngine;
	const t0 = performance.now();
	o.onProgress?.(0.91, 'Loading OCR');
	try {
		engine = await o.ocrEngine!(o.ocrLanguage || 'eng', (step) => o.onProgress?.(0.91, `Loading OCR (${step})`));
	} catch (e) {
		o.onWarn?.(`OCR could not start, so pictures of text were not read (${errorText(e)}).`);
		return null;
	}
	report.initMs = performance.now() - t0;
	// the lexicon comes from the real text only (the pages as extracted, before any OCR text is added)
	const lex = featuresOf(o.features).ocrCleanup ? buildLexicon(pages, o.ocrLanguage || 'eng') : null;
	if (lex) report.corrections = [];
	const clean = (res: OcrResult, page: number) => {
		if (lex) report.corrections!.push(...cleanOcrResult(lex, res, page));
	};
	const fills: OcrFill[] = [];
	const realOf = (num: number) => pages.find((p) => p.num === num)?.items ?? [];
	// pictures of text first, tables after: tesseract's results depend a little on what it read before, so text
	// regions are read exactly as without table OCR
	regions = [...regions.filter((r) => r.kind !== 'table'), ...regions.filter((r) => r.kind === 'table')];
	// While tesseract works on a picture, repeat the current progress: a heartbeat for the queue's stall watchdog
	// (a long but healthy recognition is not a hang). Same fraction and label, so nothing on screen changes.
	let beat: [number, string] = [0.91, 'Reading pictures (OCR)'];
	engine.onActivity?.(() => o.onProgress?.(beat[0], beat[1]));
	try {
		for (let i = 0; i < regions.length; i++) {
			if (o.signal?.aborted) throw new ConversionError('cancelled');
			const r = regions[i]!;
			beat = [0.91 + (0.08 * i) / regions.length, `Reading picture ${i + 1} of ${regions.length} (OCR)`];
			o.onProgress?.(beat[0], beat[1]);
			const t = performance.now();
			if (r.kind === 'table') {
				// OCR words that duplicate the page's real text are dropped (`ocrItems`), never the real text
				let reason = '';
				const tr = await readTable(engine, r, realOf(r.page), (res) => clean(res, r.page), (w) => (reason = w));
				if (!tr) {
					report.rejected.push({ page: r.page, conf: 0, reason });
					continue;
				}
				fills.push({ page: r.page, figureId: r.figureId, box: r.box, items: tr.items, tables: tr.tables, ...(r.textless ? { textless: true } : {}) });
				report.read.push({ page: r.page, ms: performance.now() - t, conf: tr.conf, words: tr.words, tables: tr.tables.length });
				continue;
			}
			// a slide pasted in as one picture (page with no text layer): its ruled tables are read with the table rules
			// (a clean grid becomes a table, otherwise that part stays a picture) and blanked out of the text OCR
			const tables: OcrTable[] = [];
			const tableItems: TextItem[] = [];
			const pictures: Box[] = [];
			let gray = r.gray;
			if (r.textless && featuresOf(o.features).tableOcr) {
				const grids = findGrids(r.gray, r.width, r.height);
				if (grids.length) gray = r.gray.slice();
				for (const g of grids) {
					const tr = await readTable(engine, { ...r, kind: 'table', parts: [g] }, realOf(r.page), (res) => clean(res, r.page));
					if (tr) ((tables.push(...tr.tables), tableItems.push(...tr.items)));
					else pictures.push({ x0: r.box.x0 + g.x0 / r.scale, y0: r.box.y0 + g.y0 / r.scale, x1: r.box.x0 + g.x1 / r.scale, y1: r.box.y0 + g.y1 / r.scale });
					const bg = backgroundOf(r.gray);
					for (let y = g.y0; y < g.y1; y++) gray.fill(bg, y * r.width + g.x0, y * r.width + g.x1);
				}
			}
			const res = dropNoise(await engine.recognize(encodePgm(gray, r.width, r.height)));
			if (!looksLikeText(res)) {
				report.rejected.push({ page: r.page, conf: res.conf });
				continue;
			}
			await rereadScripts(engine, res, r);
			clean(res, r.page);
			const ms = performance.now() - t;
			const items = [...ocrItems(res, r, realOf(r.page)), ...tableItems];
			fills.push({ page: r.page, figureId: r.figureId, box: r.box, items, tables, ...(r.textless ? { textless: true } : {}), ...(pictures.length ? { pictures } : {}) });
			report.read.push({ page: r.page, ms, conf: res.conf, words: items.length });
		}
	} finally {
		engine.onActivity?.(undefined);
		await engine.terminate().catch(() => undefined);
	}
	return fills;
}

function errorText(e: unknown): string {
	if (e instanceof Error) return e.message;
	if (typeof e === 'string') return e;
	const m = (e as { message?: unknown } | null)?.message;
	if (typeof m === 'string') return m;
	try {
		return JSON.stringify(e) ?? String(e);
	} catch {
		return String(e);
	}
}
