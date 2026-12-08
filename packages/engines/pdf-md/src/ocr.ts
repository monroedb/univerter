/**
 * OCR for picture-of-text regions (D15) with tesseract.js, fully self-hosted.
 *
 * The OCR engine is injected (`OcrFactory`), like pdf.js: the browser engine builds one over tesseract.js's ESM
 * build with its worker, WASM core and language data served from our origin (`engine-assets.json`), Node builds
 * one over the CommonJS build with local files (`ocr-node.ts`). Nothing here imports tesseract.js, so nothing
 * OCR-related downloads unless OCR actually runs.
 *
 * Pixels go in as a greyscale PGM (Leptonica reads PNM natively; no codec, no canvas). Words come back with boxes,
 * and are turned into ordinary positioned text items on the page, so the normal pipeline (lines, lists, headings,
 * paragraphs) shapes the Markdown: never `<br>`-joined soup.
 */
import { fontInfoFromName } from './extract.ts';
import type { PictureTextRegion } from './picture-text.ts';
import type { Box, OcrTable, PageData, TextItem } from './types.ts';

export type OcrMode = 'off' | 'ask' | 'always';

export interface OcrWord {
	text: string;
	/** 0–100. */
	conf: number;
	/** Pixel box in the image. */
	box: Box;
	/** Symbols with their boxes and tesseract's superscript flag (when available). */
	symbols?: OcrSymbol[];
}

export interface OcrSymbol {
	text: string;
	box: Box;
	/** Tesseract's superscript flag, or set after a raised run was re-read. */
	sup?: boolean;
	sub?: boolean;
	/** Re-read and found not to be a superscript (an asterisk sits high but is not raised). */
	flat?: boolean;
}

export interface OcrLine {
	words: OcrWord[];
	box: Box;
	/** Baseline y (px) at the line's left and right ends. */
	baseline: { x0: number; y0: number; x1: number; y1: number } | null;
	/** Row height (px): x-height + ascenders, a font-size estimate. */
	rowHeight: number;
	descenders: number;
}

export interface OcrResult {
	lines: OcrLine[];
	/** Mean word confidence, 0–100. */
	conf: number;
}

/** 'page': automatic layout. 'script': one short line of digits / letters / operators (a superscript crop). 'line': one line of text (a table cell, iteration 4). */
export type OcrPageMode = 'page' | 'script' | 'line';

export interface OcrEngine {
	recognize(image: Uint8Array, mode?: OcrPageMode): Promise<OcrResult>;
	terminate(): Promise<void>;
	/**
	 * Called (with 0..1) while a recognition is under way, so a long but healthy OCR job keeps reporting activity to
	 * the queue's stall watchdog. `undefined` stops it.
	 */
	onActivity?(fn: ((fraction: number) => void) | undefined): void;
}

/** Where tesseract.js progress messages go once start-up is over (set by `tesseractEngine`). */
export interface TesseractListener {
	current?: (m: { status?: string; progress?: number }) => void;
}

/**
 * Creates an OCR engine for one language (tesseract code: "eng", "fra"…). Called at most once per conversion.
 * `onStep` reports start-up steps ("engine", "language data 40%"…) so a slow first download shows progress.
 */
export type OcrFactory = (lang: string, onStep?: (step: string) => void) => Promise<OcrEngine>;

/**
 * `T.createWorker` that can't hang on a start-up error. tesseract.js 7 swallows a failure while loading the language
 * data or initialising (its start-up chain ends in `.catch(() => {})`) and only reports it to `errorHandler`, so
 * createWorker() would never settle and the file would sit at "Loading OCR" forever. Here such an error rejects, so
 * the caller converts without OCR and says so. Start-up steps go to `onStep`; later progress (recognition) doesn't.
 */
export async function startTesseract(
	T: TesseractLib,
	lang: string,
	options: object,
	onStep?: (step: string) => void,
	listener?: TesseractListener
): Promise<TesseractWorker> {
	let starting = true;
	let fail!: (e: Error) => void;
	const failed = new Promise<never>((_, reject) => (fail = reject));
	try {
		return await Promise.race([
			T.createWorker(lang, 1 /* OEM.LSTM_ONLY */, {
				...options,
				logger: (m: { status?: string; progress?: number }) => {
					if (!starting) return listener?.current?.(m);
					const step = ocrStep(m);
					if (step) onStep?.(step);
				},
				errorHandler: (e: unknown) => {
					if (starting) fail(new Error(`OCR start-up failed: ${String((e as Error)?.message ?? e)}`));
				}
			}),
			failed
		]);
	} finally {
		starting = false;
	}
}

/**
 * `startTesseract`, tried twice: a one-off failed download of the engine or language data (seen once in a stressed
 * Firefox batch) shouldn't cost the user their OCR. The second failure is reported.
 */
export async function startTesseractWithRetry(
	T: TesseractLib,
	lang: string,
	options: object,
	onStep?: (step: string) => void,
	retryDelayMs = 500,
	listener?: TesseractListener
): Promise<TesseractWorker> {
	try {
		return await startTesseract(T, lang, options, onStep, listener);
	} catch {
		onStep?.('retrying');
		await new Promise((r) => setTimeout(r, retryDelayMs));
		return startTesseract(T, lang, options, onStep, listener);
	}
}

/** tesseract.js start-up statuses → short step names for the "Loading OCR (…)" label. */
export function ocrStep(m: { status?: string; progress?: number }): string | undefined {
	const name =
		m.status === 'loading tesseract core'
			? 'engine'
			: m.status === 'loading language traineddata'
				? 'language data'
				: m.status === 'initializing tesseract' || m.status === 'initializing api'
					? 'starting'
					: undefined;
	if (!name) return undefined;
	const p = typeof m.progress === 'number' && m.progress > 0 && m.progress < 1 ? ` ${Math.round(m.progress * 100)}%` : '';
	return name + p;
}

/** Greyscale pixels → binary PGM (P5). */
export function encodePgm(gray: Uint8Array, width: number, height: number): Uint8Array {
	const head = new TextEncoder().encode(`P5\n${width} ${height}\n255\n`);
	const out = new Uint8Array(head.length + gray.length);
	out.set(head, 0);
	out.set(gray, head.length);
	return out;
}

/* ---- tesseract.js adapter (shared by the browser and Node factories) ---- */

interface TBbox {
	x0: number;
	y0: number;
	x1: number;
	y1: number;
}
interface TData {
	confidence?: number;
	blocks?: Array<{
		paragraphs?: Array<{
			lines?: Array<{
				bbox: TBbox;
				baseline?: TBbox & { has_baseline?: boolean };
				rowAttributes?: { rowHeight?: number; row_height?: number; descenders?: number; ascenders?: number };
				words?: Array<{ text: string; confidence: number; bbox: TBbox; symbols?: Array<{ text: string; bbox: TBbox; is_superscript?: boolean; is_subscript?: boolean }> }>;
			}>;
		}>;
	}> | null;
}
export interface TesseractWorker {
	recognize(image: Uint8Array, options?: object, output?: object): Promise<{ data: TData }>;
	setParameters?(p: Record<string, string>): Promise<unknown>;
	terminate(): Promise<unknown>;
}
export interface TesseractLib {
	createWorker(langs: string, oem?: number, options?: object, config?: object): Promise<TesseractWorker>;
}

/** Wrap a tesseract.js worker as an `OcrEngine`. */
export function tesseractEngine(worker: TesseractWorker, listener?: TesseractListener): OcrEngine {
	let current: OcrPageMode | null = null;
	return {
		onActivity(fn) {
			if (!listener) return;
			listener.current = fn ? (m) => (m.status === 'recognizing text' && typeof m.progress === 'number' ? fn(m.progress) : undefined) : undefined;
		},
		async recognize(image, mode = 'page') {
			if (current === null) {
				// PGM carries no resolution; say 300 dpi so tesseract does not guess (and log about it)
				await worker.setParameters?.({ user_defined_dpi: '300' });
				current = 'page';
			}
			if (mode !== current && worker.setParameters) {
				// PSM 3 = automatic page segmentation, PSM 7 = a single text line
				await worker.setParameters(
					mode === 'script'
						? { tessedit_pageseg_mode: '7', tessedit_char_whitelist: '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ+-*.,()=' }
						: { tessedit_pageseg_mode: mode === 'line' ? '7' : '3', tessedit_char_whitelist: '' }
				);
				current = mode;
			}
			const { data } = await worker.recognize(image, {}, { blocks: true, text: false, hocr: false, tsv: false });
			const lines: OcrLine[] = [];
			let sum = 0;
			let n = 0;
			for (const b of data.blocks ?? [])
				for (const p of b.paragraphs ?? [])
					for (const l of p.lines ?? []) {
						const words: OcrWord[] = [];
						for (const w of l.words ?? []) {
							const text = (w.text ?? '').trim();
							if (!text) continue;
							words.push({
								text,
								conf: w.confidence,
								box: { ...w.bbox },
								symbols: w.symbols?.map((s) => ({ text: s.text, box: { ...s.bbox }, sup: !!s.is_superscript, sub: !!s.is_subscript }))
							});
							sum += w.confidence;
							n++;
						}
						if (!words.length) continue;
						const ra = l.rowAttributes ?? {};
						const bl = l.baseline && l.baseline.has_baseline !== false ? { x0: l.baseline.x0, y0: l.baseline.y0, x1: l.baseline.x1, y1: l.baseline.y1 } : null;
						lines.push({ words, box: { ...l.bbox }, baseline: bl, rowHeight: Number(ra.rowHeight ?? ra.row_height ?? 0), descenders: Number(ra.descenders ?? 0) });
					}
			return { lines, conf: n ? sum / n : 0 };
		},
		async terminate() {
			await worker.terminate();
		}
	};
}

/* ---- confirmation: is what came back text? ---- */

const REAL_WORD = /^[\p{L}][\p{L}'’-]*[\p{L}]$|^\p{N}+(?:[.,]\p{N}+)*%?$/u;

/** OCR output that reads like text: enough confident words, mostly real words (letters with vowels, numbers). */
export function looksLikeText(r: OcrResult): boolean {
	const words = r.lines.flatMap((l) => l.words);
	if (words.length < 6 || r.conf < 55) return false;
	const tokens = words.map((w) => w.text.replace(/^[("“‘'[]+|[)"”’'\],.;:!?]+$/g, ''));
	const real = tokens.filter((t) => REAL_WORD.test(t) && (!/^\p{L}+$/u.test(t) || /[aeiouyàâäéèêëîïôöùûüœæ]/i.test(t) || t.length <= 3)).length;
	const confident = words.filter((w) => w.conf >= 60).length;
	return real / words.length >= 0.6 && confident / words.length >= 0.5;
}

/**
 * Drop OCR lines that are noise: a low-confidence line (mean < 50) with no real word (4+ letters, normal casing)
 * and no multi-digit number, or a lone 1–3 character line below 70 (a mark or a stray symbol read as "13", "a").
 * These come from equations and decorations inside a picture of text.
 */
export function dropNoise(r: OcrResult): OcrResult {
	const realWord = (t: string) => /^[A-Za-z][a-z]{3,}$/.test(t.replace(/^[("“‘'[]+|[)"”’'\],.;:!?]+$/g, '')) || /\d[\d.,]*\d/.test(t);
	const lines = r.lines.filter((l) => {
		const conf = l.words.reduce((a, w) => a + w.conf, 0) / l.words.length;
		if (conf < 50 && !l.words.some((w) => realWord(w.text))) return false;
		if (l.words.length === 1 && l.words[0]!.text.length <= 3 && conf < 70) return false;
		return true;
	});
	return lines.length === r.lines.length ? r : { ...r, lines };
}

/* ---- superscripts ---- */

/** Baseline y (px) of an OCR line at x. */
export function baselineAt(l: OcrLine, x: number): number {
	if (l.baseline) {
		const { x0, y0, x1, y1 } = l.baseline;
		return x1 !== x0 ? y0 + ((y1 - y0) * (x - x0)) / (x1 - x0) : y0;
	}
	return l.box.y1 - (l.descenders || 0);
}

/** The line's letter height (row height, or the median word height). */
export function rowHeightOf(l: OcrLine): number {
	if (l.rowHeight > 0) return l.rowHeight;
	const hs = l.words.map((w) => w.box.y1 - w.box.y0).sort((a, b) => a - b);
	return hs[hs.length >> 1] ?? 10;
}

/**
 * Raised, smaller runs of symbols inside a word (exponents: "1.045¹⁰", "(1−1/1.045¹⁰)"), as [start, end) symbol
 * indexes. A run must follow a letter, digit or closing bracket.
 */
export function raisedRuns(w: OcrWord, l: OcrLine): Array<[number, number]> {
	const sym = w.symbols ?? [];
	if (sym.length < 2 || sym.map((x) => x.text).join('') !== w.text) return [];
	const rowH = rowHeightOf(l);
	const base = baselineAt(l, (w.box.x0 + w.box.x1) / 2);
	const high = (x: OcrSymbol) => x.box.y1 < base - rowH * 0.22 && x.box.y1 - x.box.y0 < rowH * 0.8;
	const raised = (x: OcrSymbol) => !x.flat && (!!x.sup || (high(x) && !/^['’"”`^*-]$/.test(x.text)));
	const out: Array<[number, number]> = [];
	for (let a = 1; a < sym.length; a++) {
		if (!raised(sym[a]!) || raised(sym[a - 1]!)) continue;
		if (!/[\p{L}\p{N})\]]$/u.test(sym[a - 1]!.text)) continue;
		let b = a;
		// a raised "10" can come back as "1°" or "'°": keep high quote / degree marks in the run
		while (b < sym.length && (raised(sym[b]!) || (/^['’°]$/.test(sym[b]!.text) && high(sym[b]!)))) b++;
		// an exponent has a letter or digit in it, or "°" / a quote mark (tesseract's reading of a small raised digit);
		// a raised "=" or "-" is an operator drawn high
		if (b - a <= 6 && sym.slice(a, b).some((x) => /[\p{L}\p{N}°'’]/u.test(x.text))) out.push([a, b]);
		a = b;
	}
	return out;
}

/** Crop a box (px) out of a greyscale image, scale it up `k` times and pad it with the background. */
export function cropScaled(gray: Uint8Array, W: number, H: number, b: Box, k: number, pad: number): { gray: Uint8Array; width: number; height: number } {
	const x0 = Math.max(0, Math.floor(b.x0) - 2);
	const y0 = Math.max(0, Math.floor(b.y0) - 2);
	const x1 = Math.min(W, Math.ceil(b.x1) + 2);
	const y1 = Math.min(H, Math.ceil(b.y1) + 2);
	const w = Math.max(1, x1 - x0);
	const h = Math.max(1, y1 - y0);
	// background: the brighter of the crop's corners
	const corners = [gray[y0 * W + x0]!, gray[y0 * W + x1 - 1]!, gray[(y1 - 1) * W + x0]!, gray[(y1 - 1) * W + x1 - 1]!];
	const bg = Math.max(...corners);
	const OW = w * k + 2 * pad;
	const OH = h * k + 2 * pad;
	const out = new Uint8Array(OW * OH).fill(bg);
	for (let y = 0; y < h * k; y++) {
		// bilinear sampling keeps strokes smooth
		const sy = Math.min(h - 1, (y + 0.5) / k - 0.5);
		const ya = Math.max(0, Math.floor(sy));
		const yb = Math.min(h - 1, ya + 1);
		const fy = Math.max(0, sy - ya);
		for (let x = 0; x < w * k; x++) {
			const sx = Math.min(w - 1, (x + 0.5) / k - 0.5);
			const xa = Math.max(0, Math.floor(sx));
			const xb = Math.min(w - 1, xa + 1);
			const fx = Math.max(0, sx - xa);
			const g = (yy: number, xx: number) => gray[(y0 + yy) * W + x0 + xx]!;
			const v = (g(ya, xa) * (1 - fx) + g(ya, xb) * fx) * (1 - fy) + (g(yb, xa) * (1 - fx) + g(yb, xb) * fx) * fy;
			out[(y + pad) * OW + x + pad] = v;
		}
	}
	return { gray: out, width: OW, height: OH };
}

/**
 * Re-read raised tails (exponents) on their own: tesseract reads a small raised "10" as "1°" inside a word. Each tail
 * is cropped, scaled up 3×, and read as one line restricted to digits, letters and operators. The word's symbols
 * are replaced by the re-read text flagged as a superscript.
 */
export async function rereadScripts(engine: OcrEngine, r: OcrResult, img: { gray: Uint8Array; width: number; height: number }, budget = 40): Promise<number> {
	let n = 0;
	for (const l of r.lines)
		for (const w of l.words) {
			const runs = raisedRuns(w, l);
			if (!runs.length) continue;
			const sym = (w.symbols ?? []).slice();
			// right to left, so earlier indexes stay valid
			for (const [a, b] of runs.reverse()) {
				if (n >= budget) return n;
				const run = sym.slice(a, b);
				const box = run.reduce((q, x) => ({ x0: Math.min(q.x0, x.box.x0), y0: Math.min(q.y0, x.box.y0), x1: Math.max(q.x1, x.box.x1), y1: Math.max(q.y1, x.box.y1) }), { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });
				const crop = cropScaled(img.gray, img.width, img.height, box, 3, 12);
				n++;
				const res = await engine.recognize(encodePgm(crop.gray, crop.width, crop.height), 'script');
				const text = res.lines.flatMap((x) => x.words.map((y) => y.text)).join('');
				if (text === '*' || (text && !/[\p{L}\p{N}]/u.test(text))) sym.splice(a, b - a, { text, box, flat: true });
				else if (/^[\p{L}\p{N}+\-.,()=]{1,6}$/u.test(text) && res.conf >= 40) sym.splice(a, b - a, { text, box, sup: true });
			}
			w.symbols = sym;
			w.text = sym.map((x) => x.text).join('');
		}
	return n;
}

/* ---- OCR words → positioned text items on the page ---- */

const OCR_FONT = fontInfoFromName('OCR');
const BULLETS = /^[•●○◦▪■□◆◇►▶➢➤✓✔·∙*+«»©®°eo\-–—]$/;

/**
 * Turn OCR lines into text items in page coordinates (points, top-down), one item per word, sized from the row
 * height. A leading one-symbol "word" much smaller than the line's letters is a bullet (tesseract reads "•" as
 * "e", "©" or "«"). Symbols tesseract flags as superscripts (or small raised digits at a word's end) become their
 * own raised run, which the line builder turns into `<sup>`. Words overlapping the page's real text are dropped.
 */
export function ocrItems(r: OcrResult, region: Pick<PictureTextRegion, 'box' | 'scale'>, real: readonly TextItem[] = []): TextItem[] {
	const s = region.scale;
	const X = (px: number) => region.box.x0 + px / s;
	const Y = (px: number) => region.box.y0 + px / s;
	const realBoxes = real.map((it) => ({ x0: it.x, y0: it.y - it.size * 0.8, x1: it.x + it.w, y1: it.y + it.size * 0.2 }));
	const covered = (b: Box) => realBoxes.some((rb) => Math.min(rb.x1, b.x1) - Math.max(rb.x0, b.x0) > 0.5 * (b.x1 - b.x0) && Math.min(rb.y1, b.y1) - Math.max(rb.y0, b.y0) > 0.5 * (b.y1 - b.y0));
	const out: TextItem[] = [];
	// row heights vary with the letters a line happens to have ("return." has no descender): lines within 25 % of
	// the region's median share its size, so one paragraph keeps one size; clearly bigger lines (titles) keep theirs
	const heights = r.lines.map(rowHeightOf).sort((a, b) => a - b);
	const med = heights[heights.length >> 1] ?? 0;
	for (const l of r.lines) {
		const own = rowHeightOf(l);
		const rowH = med && Math.abs(own - med) <= 0.25 * med ? med : own;
		const baseAt = (x: number) => baselineAt(l, x);
		const size = Math.max(4, (rowH * 1.15) / s);
		l.words.forEach((w, wi) => {
			let text = w.text;
			const wh = w.box.y1 - w.box.y0;
			if (wi === 0 && l.words.length > 1 && text.length === 1 && BULLETS.test(text) && wh < rowH * 0.75) {
				const next = l.words[1]!;
				if (next.box.x0 - w.box.x1 > wh * 0.6) text = '•';
			}
			const box = { x0: X(w.box.x0), y0: Y(w.box.y0), x1: X(w.box.x1), y1: Y(w.box.y1) };
			if (covered(box)) return;
			// split raised small runs (exponents) off: "1.045¹⁰" → "1.045" + a raised run "10" (+ the rest)
			const sym = w.symbols ?? [];
			const runs = raisedRuns(w, l);
			const y = Y(baseAt((w.box.x0 + w.box.x1) / 2));
			if (!runs.length) {
				out.push({ str: text, x: box.x0, y, w: Math.max(1, box.x1 - box.x0), size, font: OCR_FONT });
				return;
			}
			const part = (a: number, b: number, raised: boolean) => {
				const xs = sym.slice(a, b);
				if (!xs.length) return;
				const bb = xs.reduce((q, x) => ({ x0: Math.min(q.x0, x.box.x0), y0: Math.min(q.y0, x.box.y0), x1: Math.max(q.x1, x.box.x1), y1: Math.max(q.y1, x.box.y1) }), { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });
				const x0 = a === 0 ? box.x0 : X(bb.x0);
				out.push({ str: xs.map((x) => x.text).join(''), x: x0, y: raised ? Y(bb.y1) : y, w: Math.max(1, X(bb.x1) - x0), size: raised ? size * 0.65 : size, font: OCR_FONT });
			};
			let at = 0;
			for (const [a, b] of runs) {
				part(at, a, false);
				part(a, b, true);
				at = b;
			}
			part(at, sym.length, false);
		});
	}
	return out;
}

/** Replace a region's picture by its OCR'd text: drop the images inside the region and add the items. */
export function withOcrText(p: PageData, region: Pick<PictureTextRegion, 'box'>, items: readonly TextItem[], tables: readonly OcrTable[] = [], keep: readonly Box[] = []): PageData {
	const b = region.box;
	const ov = (i: Box) => Math.max(0, Math.min(i.x1, b.x1) - Math.max(i.x0, b.x0)) * Math.max(0, Math.min(i.y1, b.y1) - Math.max(i.y0, b.y0));
	const inside = (i: Box) => ov(i) >= 0.8 * Math.max(1e-6, (i.x1 - i.x0) * (i.y1 - i.y0));
	// `keep`: parts of the picture that stay pictures (they become figures of their own)
	const out: PageData = { ...p, items: [...p.items, ...items], images: [...p.images.filter((i) => !inside(i)), ...keep], ...(keep.length ? { imageParts: [...(p.imageParts ?? []).filter((i) => !inside(i)), ...keep] } : p.imageParts ? { imageParts: p.imageParts.filter((i) => !inside(i)) } : {}) };
	return tables.length ? { ...out, ocrTables: [...(p.ocrTables ?? []), ...tables] } : out;
}
