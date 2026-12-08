/**
 * Extraction layer: the only module that talks to pdf.js. Produces plain `PageData` (positioned text items with
 * font info, merged image boxes) for the pure layout / Markdown layers.
 *
 * pdf.js is passed in (not imported) so the same code runs in the browser worker and in the Node runner. Both use
 * pdf.js's legacy build (`pdfjs-dist/legacy/build/pdf.mjs`): the modern build calls recent built-ins
 * (`Map.prototype.getOrInsertComputed`, `Math.sumPrecise`) that older Safari/WebKit lacks, and there every page came
 * back without text (docs/DECISIONS.md D26).
 */
import { ConversionError } from '@univerter/core';
import { isSymbolFontName } from './symbol-font-map.ts';
import { mapItemText } from './text.ts';
import { OffscreenCanvasFactory } from './render.ts';
import type { Box, FontInfo, Glyph, LinkBox, PageData, Rule, TextItem } from './types.ts';

/* Minimal structural types for the parts of pdf.js we use (keeps this file free of a pdf.js import). */
export type Matrix = [number, number, number, number, number, number];
interface PdfjsTextItem {
	str: string;
	transform: number[];
	width: number;
	height: number;
	fontName: string;
	dir?: string;
}
interface StructNode {
	role?: string;
	lang?: string;
	type?: string;
	id?: string;
	children?: StructNode[];
}
interface PdfjsPage {
	view: number[];
	rotate: number;
	getViewport(p: { scale: number }): { transform: number[]; width: number; height: number };
	getTextContent(p?: object): Promise<{ items: Array<PdfjsTextItem | { type: string }>; styles: Record<string, unknown> }>;
	getOperatorList(p?: object): Promise<{ fnArray: number[]; argsArray: unknown[][] }>;
	getStructTree?(): Promise<StructNode | null>;
	getAnnotations?(p?: object): Promise<Array<{ subtype?: string; url?: string; unsafeUrl?: string; rect?: number[] }>>;
	commonObjs: { get(id: string): unknown; has?(id: string): boolean };
	cleanup?(): void;
}
export interface PdfjsDocument {
	numPages: number;
	getMetadata?(): Promise<{ info?: { Language?: string | null } }>;
	getPage(n: number): Promise<PdfjsPage>;
	/** pdf.js ≥ 5 destroys through the loading task. */
	loadingTask?: { destroy(): Promise<void> };
	destroy?(): Promise<void>;
}

/** Free the document and its pdf.js worker. */
export async function closePdf(doc: PdfjsDocument): Promise<void> {
	try {
		await (doc.loadingTask ? doc.loadingTask.destroy() : doc.destroy?.());
	} catch {
		/* already gone */
	}
}
export interface PdfjsLib {
	getDocument(src: object): { promise: Promise<PdfjsDocument>; destroy?(): Promise<void> };
	OPS: Record<string, number>;
}

/** Where pdf.js finds its CMaps, standard fonts and WASM decoders (our own origin in the app, files in Node). */
export interface PdfAssets {
	cMapUrl?: string;
	standardFontDataUrl?: string;
	wasmUrl?: string;
	iccUrl?: string;
}

/** Image paint operators examined one by one per page; beyond this the rest are folded into one box. */
export const IMAGE_OP_CAP = 400;
/** Path operators examined per page (only used to bound work; vector boxes are not emitted in iteration 1). */
const MAX_OPS_SCANNED = 200_000;

/** True inside a (dedicated/module) Web Worker: no DOM. */
const IN_WORKER = typeof (globalThis as { document?: unknown }).document === 'undefined' && typeof (globalThis as { WorkerGlobalScope?: unknown }).WorkerGlobalScope !== 'undefined';

export async function openPdf(pdfjs: PdfjsLib, data: Uint8Array, assets: PdfAssets = {}, worker?: unknown): Promise<PdfjsDocument> {
	if (data.byteLength === 0) throw new ConversionError('empty-input');
	const task = pdfjs.getDocument({
		data,
		// an explicit PDFWorker (the engine's nested worker) is shared by documents and not destroyed with them
		...(worker ? { worker } : {}),
		// In a Web Worker (the app) there is no `document`; pdf.js 6 computes its useWorkerFetch default from
		// `document.baseURI` and throws. Pass it explicitly there so pdf.js's own worker fetches cmaps/fonts/wasm from our
		// origin. Node and the main thread keep pdf.js's default.
		...(IN_WORKER ? { useWorkerFetch: true } : {}),
		// rendering regions ("Include images", iteration 4) inside a worker: pdf.js's scratch canvases must be
		// OffscreenCanvas (its default factory uses `document`)
		...(IN_WORKER && typeof OffscreenCanvas !== 'undefined' ? { CanvasFactory: OffscreenCanvasFactory } : {}),
		cMapUrl: assets.cMapUrl,
		cMapPacked: true,
		standardFontDataUrl: assets.standardFontDataUrl,
		wasmUrl: assets.wasmUrl,
		iccUrl: assets.iccUrl,
		useSystemFonts: false,
		disableFontFace: true,
		fontExtraProperties: true,
		isEvalSupported: false,
		isOffscreenCanvasSupported: false,
		isImageDecoderSupported: false,
		enableXfa: false,
		stopAtErrors: false,
		verbosity: 0
	});
	try {
		return await task.promise;
	} catch (e) {
		throw mapOpenError(e);
	}
}

export function mapOpenError(e: unknown): ConversionError {
	const name = typeof e === 'object' && e !== null ? String((e as { name?: unknown }).name ?? '') : '';
	const msg = e instanceof Error ? e.message : String(e);
	if (name === 'PasswordException') return new ConversionError('password-protected', undefined, { detail: msg, cause: e });
	if (name === 'ConversionError') return e as ConversionError;
	return new ConversionError('corrupt-input', undefined, { detail: `${name || 'Error'}: ${msg}`, cause: e });
}

const fontCache = new WeakMap<object, Map<string, FontInfo>>();

function fontInfoFor(page: PdfjsPage, id: string, cache: Map<string, FontInfo>): FontInfo {
	const hit = cache.get(id);
	if (hit) return hit;
	let raw: { name?: string; bold?: boolean; black?: boolean; italic?: boolean } | undefined;
	try {
		raw = page.commonObjs.get(id) as typeof raw;
	} catch {
		raw = undefined;
	}
	const name = String(raw?.name ?? id).replace(/^[A-Z]{6}\+/, '');
	const info = fontInfoFromName(name, raw);
	cache.set(id, info);
	return info;
}

export function fontInfoFromName(name: string, flags?: { bold?: boolean; black?: boolean; italic?: boolean }): FontInfo {
	const n = name.replace(/^[A-Z]{6}\+/, '');
	const bold = !!flags?.bold || !!flags?.black || /bold|black|heavy|semibold|demibold|demi\b|extrabold|ultrabold|[-,](?:b|bd|bld)$/i.test(n);
	const italic = !!flags?.italic || /italic|oblique|[-,](?:i|it)$|[a-z]It$/i.test(n);
	const mono = /courier|mono|consol|menlo|inconsolata|lucidaconsole|typewriter|cmtt|sfmono|codepro/i.test(n);
	return { name: n, bold, italic, mono, symbol: isSymbolFontName(n) || /^(wingdings|webdings|opensymbol)/i.test(n) };
}

function mul(m1: readonly number[], m2: readonly number[]): Matrix {
	return [
		m1[0]! * m2[0]! + m1[2]! * m2[1]!,
		m1[1]! * m2[0]! + m1[3]! * m2[1]!,
		m1[0]! * m2[2]! + m1[2]! * m2[3]!,
		m1[1]! * m2[2]! + m1[3]! * m2[3]!,
		m1[0]! * m2[4]! + m1[2]! * m2[5]! + m1[4]!,
		m1[1]! * m2[4]! + m1[3]! * m2[5]! + m1[5]!
	];
}

function boxOf(m: readonly number[], x0: number, y0: number, x1: number, y1: number): Box {
	const pts = [
		[x0, y0],
		[x1, y0],
		[x0, y1],
		[x1, y1]
	].map(([x, y]) => [m[0]! * x! + m[2]! * y! + m[4]!, m[1]! * x! + m[3]! * y! + m[5]!]);
	const xs = pts.map((p) => p[0]!);
	const ys = pts.map((p) => p[1]!);
	return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

const touches = (a: Box, b: Box, tol: number) => a.x0 <= b.x1 + tol && b.x0 <= a.x1 + tol && a.y0 <= b.y1 + tol && b.y0 <= a.y1 + tol;
const union = (a: Box, b: Box): Box => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) });

/** Merge boxes that overlap or touch (within `tol`) until stable. */
export function mergeBoxes(boxes: Box[], tol = 2): Box[] {
	let out = boxes.slice();
	let changed = true;
	while (changed && out.length > 1) {
		changed = false;
		const next: Box[] = [];
		for (const b of out) {
			const hit = next.find((n) => touches(n, b, tol));
			if (hit) {
				Object.assign(hit, union(hit, b));
				changed = true;
			} else next.push({ ...b });
		}
		out = next;
	}
	return out;
}

/** Most rules / fills kept per page (bounds work on vector-heavy pages). */
const MAX_RULES = 3000;
/** A painted shape thinner than this (pt) is a rule. */
const RULE_MAX_THICKNESS = 3;

export interface GraphicsResult {
	glyphs: Glyph[];
	images: Box[];
	marks: Box[];
	rules: Rule[];
	fills: Box[];
	capped: boolean;
	/** Image placements in paint order (objId + transform), for "Include images". */
	placements: ImagePlacement[];
}

export interface ImagePlacement {
	/** pdf.js object id (page `objs`, or `commonObjs` when it starts with "g_"); null for inline images. */
	id: string | null;
	/** Inline image data (pdf.js passes it in the operator arguments). */
	inline?: unknown;
	/** Unit square → viewport transform. */
	ctm: Matrix;
	box: Box;
}

/**
 * Walk the operator list keeping the CTM, and collect image boxes, small marks (vector bullets), thin rules and
 * filled rectangles (viewport coordinates).
 */
/** Font facts the glyph walk needs (resolved from pdf.js's font objects). */
export interface GlyphFont {
	info: FontInfo;
	/** fontMatrix[0]: glyph width units → text space (0.001 for most fonts). */
	fm0: number;
	vertical: boolean;
}

/** Glyphs kept per page. */
const MAX_GLYPHS = 40_000;

export function collectGraphics(pdfjs: PdfjsLib, ops: { fnArray: number[]; argsArray: unknown[][] }, vt: readonly number[], pageW = Infinity, pageH = Infinity, fontOf?: (id: string) => GlyphFont | null): GraphicsResult {
	const O = pdfjs.OPS;
	const IMG = new Set([O.paintImageXObject, O.paintInlineImageXObject, O.paintImageMaskXObject, O.paintImageXObjectRepeat, O.paintImageMaskXObjectRepeat, O.paintInlineImageXObjectGroup, O.paintImageMaskXObjectGroup, O.paintSolidColorImageMask].filter((n): n is number => typeof n === 'number'));
	let ctm: Matrix = [vt[0]!, vt[1]!, vt[2]!, vt[3]!, vt[4]!, vt[5]!];
	let lineWidth = 1;
	// text state (pdf.js canvas semantics: Tm resets at BT, Tc/Tw/Tz/TL/Ts/Tf live in the graphics state)
	interface TextState {
		font: GlyphFont | null;
		size: number;
		dir: number;
		cs: number;
		ws: number;
		hs: number;
		lead: number;
		rise: number;
	}
	let tst: TextState = { font: null, size: 0, dir: 1, cs: 0, ws: 0, hs: 1, lead: 0, rise: 0 };
	let tm: number[] = [1, 0, 0, 1, 0, 0];
	let tx = 0;
	let ty = 0;
	let lx = 0;
	let ly = 0;
	const glyphs: Glyph[] = [];
	const moveText = (x: number, y: number) => {
		tx = lx += x;
		ty = ly += y;
	};
	const showText = (arr: unknown) => {
		const f = tst.font;
		if (!f || !tst.size || f.vertical || !Array.isArray(arr)) return;
		const m = mul(ctm, tm);
		const hs = tst.hs * tst.dir;
		const adv = tst.size * f.fm0;
		let x = 0;
		for (const g of arr as Array<number | { unicode?: string; width?: number; isSpace?: boolean } | null>) {
			if (g === null || g === undefined) continue;
			if (typeof g === 'number') {
				x -= (g * tst.size) / 1000;
				continue;
			}
			const w = (g.width ?? 0) * adv;
			const spacing = (g.isSpace ? tst.ws : 0) + tst.cs;
			const ch = g.unicode ?? '';
			if (ch.trim() && glyphs.length < MAX_GLYPHS) {
				// glyph origin and advance in text space → viewport (upright text only)
				const gx0 = tx + x * hs;
				const gx1 = tx + (x + w) * hs;
				const gy = ty + tst.rise;
				const p0x = m[0] * gx0 + m[2] * gy + m[4];
				const p0y = m[1] * gx0 + m[3] * gy + m[5];
				const p1x = m[0] * gx1 + m[2] * gy + m[4];
				const size = Math.abs(m[3]) * tst.size;
				if (Math.abs(m[1]) < 0.05 * Math.abs(m[0]) && m[0] > 0 && m[3] < 0 && size > 0) {
					const text = mapItemText(ch, f.info);
					if (text.trim()) glyphs.push({ ch: text, x0: Math.min(p0x, p1x), x1: Math.max(p0x, p1x), y: p0y, size, font: f.info });
				}
			}
			x += w + spacing * tst.dir;
		}
		tx += x * hs;
	};
	const stack: Array<{ ctm: Matrix; lineWidth: number; tst: TextState }> = [];
	const boxes: Box[] = [];
	const placements: ImagePlacement[] = [];
	let seen = 0;
	let capped = false;
	let capBox: Box | null = null;
	// small filled or stroked shapes (vector list bullets: Chrome / Word draw discs and squares as paths)
	const marks: Box[] = [];
	const rules: Rule[] = [];
	const fills: Box[] = [];
	const STROKE = new Set([O.stroke, O.closeStroke, O.fillStroke, O.eoFillStroke, O.closeFillStroke, O.closeEOFillStroke].filter((n): n is number => typeof n === 'number'));
	const FILL = new Set([O.fill, O.eoFill, O.fillStroke, O.eoFillStroke, O.closeFillStroke, O.closeEOFillStroke].filter((n): n is number => typeof n === 'number'));
	const pageArea = pageW * pageH;
	const scale = () => Math.max(Math.hypot(ctm[0], ctm[1]), Math.hypot(ctm[2], ctm[3]));
	const pt = (x: number, y: number): [number, number] => [ctm[0] * x + ctm[2] * y + ctm[4], ctm[1] * x + ctm[3] * y + ctm[5]];
	const addRule = (b: Box) => {
		if (rules.length >= MAX_RULES) return;
		const w = b.x1 - b.x0;
		const h = b.y1 - b.y0;
		if (w < 0.5 && h < 0.5) return;
		rules.push({ ...b, dir: w >= h ? 'h' : 'v' });
	};
	const n = Math.min(ops.fnArray.length, MAX_OPS_SCANNED);
	for (let i = 0; i < n; i++) {
		const fn = ops.fnArray[i]!;
		const args = ops.argsArray[i];
		if (fn === O.save) stack.push({ ctm, lineWidth, tst: { ...tst } });
		else if (fn === O.restore) {
			const st = stack.pop();
			if (st) ({ ctm, lineWidth, tst } = st);
		} else if (fn === O.transform) ctm = mul(ctm, Array.from(args as ArrayLike<number>));
		else if (fontOf && fn === O.beginText) {
			tm = [1, 0, 0, 1, 0, 0];
			tx = ty = lx = ly = 0;
		} else if (fontOf && fn === O.setFont) {
			const size = Number((args as unknown[])?.[1] ?? 0);
			tst.font = fontOf(String((args as unknown[])?.[0] ?? ''));
			tst.size = Math.abs(size);
			tst.dir = size < 0 ? -1 : 1;
		} else if (fontOf && fn === O.setTextMatrix) {
			const a = (args as unknown[])?.[0] as ArrayLike<number> | undefined;
			const arr = a && typeof a === 'object' && a.length === 6 ? Array.from(a) : Array.from((args ?? []) as ArrayLike<number>).slice(0, 6);
			if (arr.length === 6) tm = arr;
			tx = ty = lx = ly = 0;
		} else if (fontOf && fn === O.moveText) moveText(Number(args?.[0] ?? 0), Number(args?.[1] ?? 0));
		else if (fontOf && fn === O.setLeadingMoveText) {
			tst.lead = Number(args?.[1] ?? 0);
			moveText(Number(args?.[0] ?? 0), Number(args?.[1] ?? 0));
		} else if (fontOf && fn === O.nextLine) moveText(0, tst.lead);
		else if (fontOf && fn === O.setLeading) tst.lead = -Number(args?.[0] ?? 0);
		else if (fontOf && fn === O.setCharSpacing) tst.cs = Number(args?.[0] ?? 0);
		else if (fontOf && fn === O.setWordSpacing) tst.ws = Number(args?.[0] ?? 0);
		else if (fontOf && fn === O.setHScale) tst.hs = Number(args?.[0] ?? 100) / 100;
		else if (fontOf && fn === O.setTextRise) tst.rise = Number(args?.[0] ?? 0);
		else if (fontOf && (fn === O.showText || fn === O.showSpacedText)) showText(args?.[0]);
		else if (fontOf && fn === O.nextLineShowText) {
			moveText(0, tst.lead);
			showText(args?.[0]);
		} else if (fontOf && fn === O.nextLineSetSpacingShowText) {
			tst.ws = Number(args?.[0] ?? 0);
			tst.cs = Number(args?.[1] ?? 0);
			moveText(0, tst.lead);
			showText(args?.[2]);
		}
		else if (fn === O.setLineWidth) lineWidth = Number((args as number[])?.[0] ?? 1) || 0;
		else if (fn === O.paintFormXObjectBegin) {
			stack.push({ ctm, lineWidth, tst: { ...tst } });
			// pdf.js passes the form matrix as a typed array
			const m = args?.[0] as ArrayLike<number> | null | undefined;
			if (m && typeof m === 'object' && m.length === 6) ctm = mul(ctm, Array.from(m));
		} else if (fn === O.paintFormXObjectEnd) {
			const st = stack.pop();
			if (st) ({ ctm, lineWidth, tst } = st);
		} else if (fn === O.constructPath) {
			const op = args?.[0] as number;
			const mm = args?.[2] as ArrayLike<number> | null | undefined;
			const stroke = STROKE.has(op);
			const fill = FILL.has(op);
			if (!stroke && !fill) continue;
			if (marks.length < 4000 && mm && mm.length >= 4) {
				const b = boxOf(ctm, mm[0]!, mm[1]!, mm[2]!, mm[3]!);
				const w = b.x1 - b.x0;
				const h = b.y1 - b.y0;
				if (w >= 1.5 && h >= 1.5 && w <= 9 && h <= 9 && w / h > 0.5 && w / h < 2) marks.push(b);
			}
			if (rules.length >= MAX_RULES && fills.length >= MAX_RULES) continue;
			const data = (args?.[1] as ArrayLike<ArrayLike<number> | null> | undefined)?.[0];
			if (!data || typeof data.length !== 'number') continue;
			walkPath(data, pt, (seg) => {
				// stroked axis-aligned segment: a rule as thick as the pen
				if (!stroke) return;
				const half = Math.max(0.25, (lineWidth * scale()) / 2);
				const [ax, ay, bx, by] = seg;
				if (Math.abs(ay - by) < 0.75 && Math.abs(ax - bx) >= 2) addRule({ x0: Math.min(ax, bx), y0: ay - half, x1: Math.max(ax, bx), y1: ay + half });
				else if (Math.abs(ax - bx) < 0.75 && Math.abs(ay - by) >= 2) addRule({ x0: ax - half, y0: Math.min(ay, by), x1: ax + half, y1: Math.max(ay, by) });
			}, (rect) => {
				const w = rect.x1 - rect.x0;
				const h = rect.y1 - rect.y0;
				if (fill) {
					if (Math.min(w, h) <= RULE_MAX_THICKNESS) addRule(rect);
					else if (fills.length < MAX_RULES && w * h < pageArea * 0.5 && w >= 4 && h >= 4) fills.push(rect);
				}
				if (stroke && !(fill && Math.min(w, h) <= RULE_MAX_THICKNESS)) {
					// a stroked rectangle: its four edges are rules (cell borders)
					const half = Math.max(0.25, (lineWidth * scale()) / 2);
					if (w * h >= pageArea * 0.9) return;
					addRule({ x0: rect.x0, y0: rect.y0 - half, x1: rect.x1, y1: rect.y0 + half });
					addRule({ x0: rect.x0, y0: rect.y1 - half, x1: rect.x1, y1: rect.y1 + half });
					addRule({ x0: rect.x0 - half, y0: rect.y0, x1: rect.x0 + half, y1: rect.y1 });
					addRule({ x0: rect.x1 - half, y0: rect.y0, x1: rect.x1 + half, y1: rect.y1 });
				}
			});
		} else if (IMG.has(fn)) {
			const b = boxOf(ctm, 0, 0, 1, 1);
			seen++;
			if (seen > IMAGE_OP_CAP) {
				capped = true;
				capBox = capBox ? union(capBox, b) : b;
				continue;
			}
			if (fn === O.paintImageXObject && typeof args?.[0] === 'string') placements.push({ id: args[0] as string, ctm, box: b });
			else if (fn === O.paintInlineImageXObject && args?.[0]) placements.push({ id: null, inline: args[0], ctm, box: b });
			const last = boxes[boxes.length - 1];
			if (last && touches(last, b, 1)) Object.assign(last, union(last, b));
			else boxes.push(b);
		}
	}
	if (capBox) boxes.push(capBox);
	return { glyphs, images: mergeBoxes(boxes, 2), marks, rules, fills, capped, placements };
}

/**
 * Walk pdf.js path data (DrawOPS: 0 moveTo, 1 lineTo, 2 curveTo, 3 quadraticCurveTo, 4 closePath) in viewport
 * coordinates. Calls `onSeg` for each straight segment and `onRect` for each closed axis-aligned rectangle.
 */
function walkPath(data: ArrayLike<number>, pt: (x: number, y: number) => [number, number], onSeg: (s: [number, number, number, number]) => void, onRect: (b: Box) => void): void {
	let sub: Array<[number, number]> = [];
	let curved = false;
	let cx = 0;
	let cy = 0;
	const endSub = (closed: boolean) => {
		if (!curved && sub.length >= 4 && sub.length <= 40) {
			// rectangle: every edge axis-aligned and every point on the bounding box (PowerPoint adds collinear
			// midpoints to underline bars)
			const pts = sub.slice();
			const first = pts[0]!;
			const last = pts[pts.length - 1]!;
			const closes = Math.abs(first[0] - last[0]) < 0.5 && Math.abs(first[1] - last[1]) < 0.5;
			if (closes) pts.pop();
			if (pts.length >= 4 && (closed || closes)) {
				const xs = pts.map((p) => p[0]);
				const ys = pts.map((p) => p[1]);
				const b = { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
				let axis = true;
				for (let k = 0; k < pts.length && axis; k++) {
					const a = pts[k]!;
					const c = pts[(k + 1) % pts.length]!;
					if (Math.abs(a[0] - c[0]) > 0.5 && Math.abs(a[1] - c[1]) > 0.5) axis = false;
					const onEdge = Math.abs(a[0] - b.x0) < 0.5 || Math.abs(a[0] - b.x1) < 0.5 || Math.abs(a[1] - b.y0) < 0.5 || Math.abs(a[1] - b.y1) < 0.5;
					if (!onEdge) axis = false;
				}
				if (axis) {
					onRect(b);
					sub = [];
					curved = false;
					return;
				}
			}
		}
		for (let k = 1; k < sub.length; k++) onSeg([sub[k - 1]![0], sub[k - 1]![1], sub[k]![0], sub[k]![1]]);
		if (closed && sub.length > 2) onSeg([sub[sub.length - 1]![0], sub[sub.length - 1]![1], sub[0]![0], sub[0]![1]]);
		sub = [];
		curved = false;
	};
	let i = 0;
	const len = data.length;
	let guard = 0;
	while (i < len && guard++ < 20000) {
		const op = data[i]!;
		if (op === 0) {
			endSub(false);
			[cx, cy] = pt(data[i + 1]!, data[i + 2]!);
			sub.push([cx, cy]);
			i += 3;
		} else if (op === 1) {
			[cx, cy] = pt(data[i + 1]!, data[i + 2]!);
			sub.push([cx, cy]);
			i += 3;
		} else if (op === 2) {
			curved = true;
			[cx, cy] = pt(data[i + 5]!, data[i + 6]!);
			i += 7;
		} else if (op === 3) {
			curved = true;
			[cx, cy] = pt(data[i + 3]!, data[i + 4]!);
			i += 5;
		} else if (op === 4) {
			endSub(true);
			i += 1;
		} else break;
	}
	endSub(false);
}

/** External links (http, https, mailto) with their boxes. Internal links (destinations) are ignored. */
async function linkBoxes(page: PdfjsPage, vt: readonly number[]): Promise<LinkBox[]> {
	let annots: Awaited<ReturnType<NonNullable<PdfjsPage['getAnnotations']>>> = [];
	try {
		annots = (await page.getAnnotations?.({ intent: 'display' })) ?? [];
	} catch {
		return [];
	}
	const out: LinkBox[] = [];
	for (const a of annots) {
		if (a.subtype !== 'Link' || !a.rect || a.rect.length < 4) continue;
		const url = String(a.url ?? a.unsafeUrl ?? '').trim();
		if (!/^(https?:\/\/|mailto:)[^\s<>()]+$/i.test(url)) continue;
		out.push({ box: boxOf(vt, a.rect[0]!, a.rect[1]!, a.rect[2]!, a.rect[3]!), url });
		if (out.length >= 500) break;
	}
	return out;
}

/** The document's declared language: the catalog `/Lang` (pdf.js `info.Language`). */
export async function documentLanguage(doc: PdfjsDocument): Promise<string | undefined> {
	try {
		const lang = (await doc.getMetadata?.())?.info?.Language;
		return typeof lang === 'string' && lang.trim() ? lang.trim() : undefined;
	} catch {
		return undefined;
	}
}

interface Owner {
	tag: number;
	role: string;
	lang?: string;
	/** Inside a table (an enclosing Table / TR / TD / TH element). */
	cell?: boolean;
}

/**
 * Map marked-content ids to the structure element that directly contains them, with the language declared on it
 * or an enclosing element. The root's own language (the Document element) is the document default, returned apart.
 */
async function structTags(page: PdfjsPage): Promise<{ tags: Map<string, Owner>; rootLang?: string }> {
	const out = new Map<string, Owner>();
	let rootLang: string | undefined;
	let tree: StructNode | null = null;
	try {
		tree = (await page.getStructTree?.()) ?? null;
	} catch {
		tree = null;
	}
	if (!tree) return { tags: out };
	let next = 0;
	const walk = (n: StructNode, owner: Owner | null, depth: number) => {
		if (depth > 200) return;
		if (n.type === 'content' && n.id) {
			if (owner) out.set(n.id, owner);
			return;
		}
		// depth 0 is the tree root, depth 1 the Document element: their language is the document default
		const own = typeof n.lang === 'string' && n.lang.trim() ? n.lang.trim() : undefined;
		if (own && depth <= 1) rootLang ??= own;
		const lang = (depth > 1 ? own : undefined) ?? owner?.lang;
		const cell = !!owner?.cell || (!!n.role && /^(?:Table|TR|TH|TD|THead|TBody|TFoot)$/.test(n.role));
		const me: Owner | null = n.role ? { tag: next++, role: n.role, ...(lang ? { lang } : {}), ...(cell ? { cell } : {}) } : owner;
		for (const c of n.children ?? []) walk(c, me, depth + 1);
	};
	walk(tree, null, 0);
	return { tags: out, rootLang };
}

/** Extract one page. Text items are mapped to Unicode by font; rotated text (chart axis labels) is dropped. */
export async function extractPage(pdfjs: PdfjsLib, doc: PdfjsDocument, num: number): Promise<PageData> {
	const page = await doc.getPage(num);
	const vp = page.getViewport({ scale: 1 });
	const vt = vp.transform;
	// The operator list resolves the fonts (names, flags) in commonObjs and gives us image placements.
	const ops = await page.getOperatorList();
	let cache = fontCache.get(doc);
	if (!cache) fontCache.set(doc, (cache = new Map()));
	const fcache = cache;
	const glyphFonts = new Map<string, GlyphFont | null>();
	const fontOf = (id: string): GlyphFont | null => {
		if (glyphFonts.has(id)) return glyphFonts.get(id)!;
		let raw: { fontMatrix?: ArrayLike<number>; vertical?: boolean } | undefined;
		try {
			raw = page.commonObjs.get(id) as typeof raw;
		} catch {
			raw = undefined;
		}
		const gf = raw ? { info: fontInfoFor(page, id, fcache), fm0: Number(raw.fontMatrix?.[0] ?? 0.001) || 0.001, vertical: !!raw.vertical } : null;
		glyphFonts.set(id, gf);
		return gf;
	};
	const { glyphs, images, marks, rules, fills, capped, placements } = collectGraphics(pdfjs, ops, vt, vp.width, vp.height, fontOf);
	const links = await linkBoxes(page, vt);
	const { tags, rootLang } = await structTags(page);
	const tc = await page.getTextContent({ includeMarkedContent: tags.size > 0, disableNormalization: true });
	const mc: Array<string | null> = [];
	const items: TextItem[] = [];
	for (const raw of tc.items) {
		const kind = (raw as { type?: string }).type;
		if (kind === 'beginMarkedContentProps' || kind === 'beginMarkedContent') {
			mc.push((raw as { id?: string }).id ?? null);
			continue;
		}
		if (kind === 'endMarkedContent') {
			mc.pop();
			continue;
		}
		const it = raw as PdfjsTextItem;
		if (typeof it.str !== 'string' || it.str === '' || !it.transform) continue;
		let owner: Owner | undefined;
		for (let k = mc.length - 1; k >= 0 && !owner; k--) owner = mc[k] ? tags.get(mc[k]!) : undefined;
		const t = mul(vt, it.transform);
		// t maps text space to viewport space (y down): upright text has a > 0, b ≈ 0, c ≈ 0, d < 0
		// (c ≠ 0 alone is a shear: synthetic italic, used for Greek letters in equations)
		const size = Math.abs(t[3]);
		const xScale = Math.hypot(t[0], t[1]);
		if (size <= 0 || xScale <= 0) continue;
		if (Math.abs(t[1]) > 0.05 * xScale || Math.abs(t[2]) > 0.6 * size || t[0] < 0 || t[3] > 0) continue; // rotated / mirrored
		const font = fontInfoFor(page, it.fontName, cache);
		const str = mapItemText(it.str, font);
		if (str === '') continue;
		// width is the advance in user space; on pages rotated by 90° pdf.js reports it as the height
		const w = Math.abs(page.rotate % 180 === 0 ? it.width : it.height || it.width);
		const base: TextItem = { str, x: t[4], y: t[5], w, size, font };
		items.push(owner ? { ...base, tag: owner.tag, role: owner.role, ...(owner.lang ? { lang: owner.lang } : {}), ...(owner.cell ? { cell: true } : {}) } : base);
	}
	page.cleanup?.();
	// each picture's own box (not merged with the pictures it touches): a template logo over a pasted slide stays apart
	const seen = new Set<string>();
	const parts: Box[] = [];
	for (const pl of placements.slice(0, 200)) {
		const k = [pl.box.x0, pl.box.y0, pl.box.x1, pl.box.y1].map((v) => Math.round(v)).join(',');
		if (!seen.has(k)) (seen.add(k), parts.push({ ...pl.box }));
	}
	const data: PageData = { num, width: vp.width, height: vp.height, items, images, marks, imageOpsCapped: capped, rules, fills, links, glyphs, imageParts: parts };
	return rootLang ? { ...data, lang: rootLang } : data;
}
