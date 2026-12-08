/**
 * Picture-of-text detection (D15): slides or pages whose content is an image of text (a screenshot of a slide or a
 * document) and scanned pages without a text layer. Never photos, charts or diagrams.
 *
 * Cheap by design, and it never loads the OCR engine:
 *  1. geometry: a figure that covers a good part of the page with little real text over it, or a page with no
 *     text layer whose images cover most of it;
 *  2. pixels: the figure's decoded images (pdf.js image objects, no rendering) composited at their own
 *     resolution, then simple statistics typical of text: two tones (a background and ink, few mid tones), and
 *     ink in horizontal bands of text-line height with many short ink runs (characters) along each band.
 * OCR (`ocr.ts`) confirms afterwards: a result whose confidence or word structure is not text is dropped.
 */
import { collectGraphics, type PdfjsDocument, type PdfjsLib } from './extract.ts';
import { composite, layersIn, type PageObjs, type Pixels } from './images.ts';
import { pictureSig, type Analysis } from './pipeline.ts';
import type { Box, PageData } from './types.ts';

/** A region to read with OCR, with its pixels (greyscale) and where they sit on the page. */
export interface PictureTextRegion {
	page: number;
	/** Figure id when the region is a figure placeholder (`figureId`), else undefined (a whole scanned page). */
	figureId?: string;
	/** Region on the page (points, top-down). */
	box: Box;
	/** True for a page with no text layer. */
	scanned: boolean;
	/** On a page with no text layer (iteration 4.3): its OCR text is analysed as the page's content. */
	textless?: boolean;
	stats: TextStats;
	/** 'table': a table screenshot (iteration 4), rebuilt as a Markdown table from OCR word boxes. Default 'text'. */
	kind?: 'text' | 'table';
	/** Table screenshots side by side in one figure: their px boxes in the region's image (else one part). */
	parts?: Box[];
	/** Greyscale pixels of the region (row-major), `scale` px per point. */
	gray: Uint8Array;
	width: number;
	height: number;
	scale: number;
}

export interface TextStats {
	/** Share of ink pixels (the minority tone). */
	ink: number;
	/** Share of mid-tone pixels (photos and gradients are high). */
	mid: number;
	/** Ink bands that look like text lines. */
	lines: number;
	/** Share of the inked height (first to last ink row) covered by text-like bands. */
	textRows: number;
	/** Share of the ink inside text-like bands (charts and diagrams keep much of theirs outside). */
	textInk: number;
	/** Share of the ink in long straight runs (rules, axes, bars, arrows). */
	ruleInk: number;
	/** Rows with ink outside text lines, as a share of the inked height (chart and diagram areas). */
	graphic: number;
	/** Median ink transitions per band height along text-like bands (characters). */
	density: number;
	/** Median text-line height in px. */
	lineH: number;
	/** Distinct colours on a sparse grid (photos are high). */
	colours: number;
	verdict: boolean;
	/** Thin horizontal / vertical rule strokes (table rulings), px. Iteration 4, table screenshots. */
	hRules?: Stroke[];
	vRules?: Stroke[];
	/** Share of the rule ink in thick strokes (bars), not thin rulings or full-width bands. */
	thickRuleInk?: number;
	/** Thick full-width bands (filled table headers / rows). */
	bands?: number;
	fillBands?: Stroke[];
	/**
	 * Text-line statistics with wide gaps (table cells) taken out of each band's extent and filled bands masked out
	 * (table verdict only); `ruleInk` includes the bands' ink, `bandInk` is just theirs.
	 */
	cells?: { lines: number; textInk: number; graphic: number; density: number; lineH: number; ruleInk: number; bandInk: number };
	/** A table screenshot (ruled grid of text): set by `tableVerdict`, never together with `verdict`. */
	table?: boolean;
	/** A whole slide pasted as one picture on a page with no text layer (iteration 4.3): set by `slideVerdict`. */
	slide?: boolean;
	/** Share of the ink in bars (thick strokes that are not full-width bands). */
	barInk?: number;
}

/** A straight ink stroke in px: `a0..a1` across (its thickness), `b0..b1` along it. */
export interface Stroke {
	a0: number;
	a1: number;
	b0: number;
	b1: number;
}

const area = (b: Box) => Math.max(0, b.x1 - b.x0) * Math.max(0, b.y1 - b.y0);
const overlapArea = (a: Box, b: Box) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));

/** RGB → grey (Rec. 601 luma). */
export function toGray(rgb: Uint8Array, width: number, height: number): Uint8Array {
	const g = new Uint8Array(width * height);
	for (let i = 0, j = 0; j < g.length; i += 3, j++) g[j] = (rgb[i]! * 77 + rgb[i + 1]! * 150 + rgb[i + 2]! * 29) >> 8;
	return g;
}

function otsu(hist: Uint32Array, total: number): number {
	let sum = 0;
	for (let i = 0; i < 256; i++) sum += i * hist[i]!;
	let sumB = 0;
	let wB = 0;
	let best = 0;
	let t = 127;
	for (let i = 0; i < 256; i++) {
		wB += hist[i]!;
		if (!wB) continue;
		const wF = total - wB;
		if (!wF) break;
		sumB += i * hist[i]!;
		const mB = sumB / wB;
		const mF = (sum - sumB) / wF;
		const v = wB * wF * (mB - mF) * (mB - mF);
		if (v > best) {
			best = v;
			t = i;
		}
	}
	return t;
}

const median = (xs: number[]) => {
	if (!xs.length) return 0;
	const s = xs.slice().sort((a, b) => a - b);
	return s[s.length >> 1]!;
};

/**
 * Text-likeness statistics of a greyscale image. A picture of text has a dominant background, a minority of ink
 * (1–35 %), few mid tones, and ink organised in horizontal bands of similar height, each with many short ink runs.
 */
export function textLikeness(gray: Uint8Array, W: number, H: number, colours = 0): TextStats {
	const hist = new Uint32Array(256);
	for (let i = 0; i < gray.length; i++) hist[gray[i]!]!++;
	const total = gray.length;
	const t = otsu(hist, total);
	let nDark = 0;
	let sDark = 0;
	let sLight = 0;
	for (let i = 0; i < 256; i++) {
		if (i <= t) {
			nDark += hist[i]!;
			sDark += i * hist[i]!;
		} else sLight += i * hist[i]!;
	}
	const nLight = total - nDark;
	const mDark = nDark ? sDark / nDark : 0;
	const mLight = nLight ? sLight / nLight : 255;
	const darkInk = nDark <= nLight;
	const gap = mLight - mDark;
	let mid = 0;
	for (let i = 0; i < 256; i++) if (i > mDark + 0.25 * gap && i < mLight - 0.25 * gap) mid += hist[i]!;
	const isInk = (v: number) => (darkInk ? v <= t : v > t);
	const inkTotal = darkInk ? nDark : nLight;
	const ink = inkTotal / total;
	// long straight ink runs are rules, axes, bars and arrows, not characters: mask them out of the text analysis
	const mask = new Uint8Array(W * H);
	for (let i = 0; i < mask.length; i++) mask[i] = isInk(gray[i]!) ? 1 : 0;
	const maxH = Math.max(60, W * 0.2);
	const maxV = Math.max(40, H * 0.12);
	let ruleInk = 0;
	for (let y = 0; y < H; y++) {
		let x = 0;
		while (x < W) {
			if (!mask[y * W + x]) {
				x++;
				continue;
			}
			let e = x;
			while (e < W && mask[y * W + e]) e++;
			if (e - x >= maxH) for (let k = x; k < e; k++) mask[y * W + k] = 2;
			x = e;
		}
	}
	for (let x = 0; x < W; x++) {
		let y = 0;
		while (y < H) {
			if (!mask[y * W + x]) {
				y++;
				continue;
			}
			let e = y;
			while (e < H && mask[e * W + x]) e++;
			if (e - y >= maxV) for (let k = y; k < e; k++) mask[k * W + x] = 2;
			y = e;
		}
	}
	for (let i = 0; i < mask.length; i++) if (mask[i] === 2) ruleInk++;
	const strokes = ruleStrokes(mask, W, H, maxH, maxV);
	const minInk = Math.max(2, W * 0.004);
	type Cand = { y0: number; y1: number; d: number };
	/** Row profile of a mask → bands of ink rows → text-line candidates (plain, and with wide gaps taken out). */
	const profile = (m: Uint8Array) => {
		const rowInk = new Uint32Array(H);
		let inkTop = -1;
		let inkBottom = -1;
		for (let y = 0; y < H; y++) {
			let c = 0;
			const o = y * W;
			for (let x = 0; x < W; x++) if (m[o + x] === 1) c++;
			rowInk[y] = c;
			if (c) {
				if (inkTop < 0) inkTop = y;
				inkBottom = y;
			}
		}
		const bands: Array<[number, number]> = [];
		let start = -1;
		let gapRun = 0;
		for (let y = 0; y <= H; y++) {
			const on = y < H && rowInk[y]! >= minInk;
			if (on) {
				if (start < 0) start = y;
				gapRun = 0;
			} else if (start >= 0) {
				gapRun++;
				if (gapRun > 1 || y === H) {
					bands.push([start, y - gapRun + 1]);
					start = -1;
					gapRun = 0;
				}
			}
		}
		const cand: Cand[] = [];
		// iteration 4 (table screenshots): the same test with wide gaps (table cells) taken out of the band's extent
		const cand2: Cand[] = [];
		for (const [y0, y1] of bands) {
			const h = y1 - y0;
			if (h < 5 || h > Math.max(12, H * 0.3)) continue;
			// transitions along the band's middle half, and the band's ink extent
			let trans = 0;
			let rows = 0;
			let xMin = W;
			let xMax = 0;
			const cols = new Uint8Array(W);
			for (let y = y0 + Math.floor(h / 4); y < y1 - Math.floor(h / 4); y++) {
				const o = y * W;
				let prev = false;
				for (let x = 0; x < W; x++) {
					const on = m[o + x] === 1;
					if (on !== prev) trans++;
					if (on) {
						cols[x] = 1;
						if (x < xMin) xMin = x;
						if (x > xMax) xMax = x;
					}
					prev = on;
				}
				rows++;
			}
			if (!rows || xMax <= xMin) continue;
			const d = trans / rows / Math.max(1, (xMax - xMin) / h);
			if (d >= 1 && d <= 12 && xMax - xMin >= 2 * h) cand.push({ y0, y1, d });
			let covered = xMax - xMin + 1;
			for (let x = xMin, run = 0; x <= xMax; x++) {
				if (cols[x]) run = 0;
				else if (++run === 2 * h) covered -= 2 * h;
				else if (run > 2 * h) covered--;
			}
			const d2 = trans / rows / Math.max(1, covered / h);
			if (d2 >= 1 && d2 <= 12 && covered >= 2 * h) cand2.push({ y0, y1, d: d2 });
		}
		const lineStats = (cs: Cand[]) => {
			const dens: number[] = [];
			const heights: number[] = [];
			let textRows = 0;
			let textInk = 0;
			const inText = new Uint8Array(H);
			// a text line is no taller than about twice the typical line (a title); taller bands are graphics
			const typical = median(cs.map((c) => c.y1 - c.y0));
			for (const c of cs) {
				const h = c.y1 - c.y0;
				if (h > Math.max(12, typical * 2.2)) continue;
				dens.push(c.d);
				heights.push(h);
				textRows += h;
				for (let y = c.y0; y < c.y1; y++) {
					textInk += rowInk[y]!;
					inText[y] = 1;
				}
			}
			// rows with ink outside text lines: chart and diagram areas (lines, curves, labels scattered over them)
			let graphicRows = 0;
			for (let y = Math.max(0, inkTop); y <= inkBottom; y++) if (rowInk[y]! > 0 && !inText[y]) graphicRows++;
			return {
				lines: dens.length,
				textRows: inkBottom > inkTop ? textRows / (inkBottom - inkTop + 1) : 0,
				textInk: inkTotal ? textInk / inkTotal : 0,
				graphic: inkBottom > inkTop ? graphicRows / (inkBottom - inkTop + 1) : 0,
				density: median(dens),
				lineH: median(heights)
			};
		};
		return { plain: () => lineStats(cand), cells: () => lineStats(cand2) };
	};
	const ls = profile(mask).plain();
	const stats: TextStats = {
		ink,
		mid: mid / total,
		lines: ls.lines,
		textRows: ls.textRows,
		textInk: ls.textInk,
		ruleInk: inkTotal ? ruleInk / inkTotal : 0,
		graphic: ls.graphic,
		density: ls.density,
		lineH: ls.lineH,
		colours,
		verdict: false
	};
	stats.verdict = isPictureOfText(stats);
	if (stats.verdict) return stats;
	// table screenshots (iteration 4): thin rulings, thick strokes (bars), and full-width filled bands (a header or
	// row filled with a dark colour and light text), which are masked out of the cell statistics
	const strokeArea = (k: Stroke) => (k.a1 - k.a0) * (k.b1 - k.b0);
	const fillBands = strokes.h.filter((k) => k.a1 - k.a0 > 8 && k.b1 - k.b0 >= 0.8 * W);
	let m2 = mask;
	let ruleInk2 = ruleInk;
	let bandInk = 0;
	if (fillBands.length) {
		m2 = mask.slice();
		// the whole rows: a band's fill is cut where light text or a cell border crosses it
		for (const b of fillBands)
			for (let y = b.a0; y < b.a1; y++)
				for (let x = 0; x < W; x++) {
					const v = m2[y * W + x]!;
					if (v) bandInk++;
					if (v === 1) {
						m2[y * W + x] = 2;
						ruleInk2++;
					}
				}
	}
	const cs = profile(m2).cells();
	const thin = Math.max(5, 0.25 * (cs.lineH || stats.lineH));
	const inBand = (k: Stroke) => fillBands.some((b) => k.a0 >= b.b0 && k.a1 <= b.b1 && k.b0 >= b.a0 - 4 && k.b1 <= b.a1 + 4);
	stats.hRules = strokes.h.filter((k) => k.a1 - k.a0 <= thin);
	stats.vRules = strokes.v.filter((k) => k.a1 - k.a0 <= thin && !inBand(k));
	const thick = [...strokes.h.filter((k) => !fillBands.includes(k)), ...strokes.v.filter((k) => !inBand(k))].filter((k) => k.a1 - k.a0 > thin).reduce((n, k) => n + strokeArea(k), 0);
	stats.thickRuleInk = ruleInk2 ? Math.min(1, thick / ruleInk2) : 0;
	// bars (a bar chart): thick strokes, well over the text-stroke and rule widths, measured with the full-width bands
	// cleared (a band's columns would otherwise look like bars)
	const barMin = Math.max(8, 0.3 * (cs.lineH || stats.lineH));
	let barStrokes = strokes;
	if (fillBands.length) {
		const m3 = mask.slice();
		for (const b of fillBands) m3.fill(0, Math.max(0, b.a0 - 1) * W, Math.min(H, b.a1 + 1) * W);
		barStrokes = ruleStrokes(m3, W, H, maxH, maxV);
	}
	const bars = [...barStrokes.h, ...barStrokes.v].filter((k) => k.a1 - k.a0 > barMin).reduce((n, k) => n + strokeArea(k), 0);
	stats.barInk = inkTotal ? Math.min(1, bars / inkTotal) : 0;
	stats.bands = fillBands.length;
	stats.fillBands = fillBands;
	stats.cells = { lines: cs.lines, textInk: cs.textInk, graphic: cs.graphic, density: cs.density, lineH: cs.lineH, ruleInk: inkTotal ? ruleInk2 / inkTotal : 0, bandInk: inkTotal ? bandInk / inkTotal : 0 };
	return stats;
}

/**
 * Long straight runs (mask value 2) grouped into strokes: consecutive rows (columns) that each hold a run of at
 * least `minH` (`minV`) px. A stroke's extent along it is the union of those runs.
 */
function ruleStrokes(mask: Uint8Array, W: number, H: number, minH: number, minV: number): { h: Stroke[]; v: Stroke[] } {
	const scan = (n: number, len: number, at: (i: number, j: number) => boolean, min: number): Stroke[] => {
		const out: Stroke[] = [];
		let cur: Stroke | null = null;
		for (let i = 0; i <= n; i++) {
			let b0 = Infinity;
			let b1 = -Infinity;
			if (i < n) {
				let run = 0;
				for (let j = 0; j <= len; j++) {
					if (j < len && at(i, j)) run++;
					else {
						if (run >= min) {
							b0 = Math.min(b0, j - run);
							b1 = Math.max(b1, j);
						}
						run = 0;
					}
				}
			}
			if (b1 > b0) {
				if (cur) {
					cur.a1 = i + 1;
					cur.b0 = Math.min(cur.b0, b0);
					cur.b1 = Math.max(cur.b1, b1);
				} else cur = { a0: i, a1: i + 1, b0, b1 };
			} else if (cur) {
				out.push(cur);
				cur = null;
			}
		}
		return out;
	};
	return {
		h: scan(H, W, (y, x) => mask[y * W + x] === 2, minH),
		v: scan(W, H, (x, y) => mask[y * W + x] === 2, minV)
	};
}

/**
 * A whole slide pasted in as one picture, on a page with no text layer (iteration 4.3, `textlessPages`): the picture
 * covers ≥ 50 % of the page, and with rules and full-width filled bands (a coloured title bar, a table header) masked out,
 * it is text: ≥ 3 text lines (gaps for table cells allowed), ≥ 75 % of the remaining ink in them, ≤ 20 % of the inked
 * height outside them, few mid tones (≤ 20 %: not a photo), and almost no bars (≤ 10 % of the ink: not a bar chart).
 */
export function slideVerdict(s: TextStats, box: Box, pageW: number, pageH: number): boolean {
	const c = s.cells;
	if (!c || (box.x1 - box.x0) * (box.y1 - box.y0) < 0.5 * pageW * pageH) return false;
	if (c.lines < 3 || s.ink < 0.005 || s.ink > 0.6 || s.mid > 0.2 || c.lineH < 6 || c.density < 1) return false;
	if ((s.barInk ?? 1) > 0.1 || c.ruleInk - c.bandInk > 0.7) return false;
	return c.textInk / Math.max(0.01, 1 - c.ruleInk) >= 0.75 && c.graphic <= 0.2;
}

/** The decision on the statistics (thresholds measured on a private set of lecture decks; see docs/pdf-md-engine.md). */
export function isPictureOfText(s: TextStats): boolean {
	return s.lines >= 3 && s.ink >= 0.005 && s.ink <= 0.4 && s.mid <= 0.2 && s.textInk >= 0.8 && s.graphic <= 0.2 && s.ruleInk <= 0.3 && s.density >= 1.2 && s.lineH >= 6;
}

/**
 * A table screenshot (iteration 4): text in rows between thin rulings. Not a picture of text by `isPictureOfText`
 * because its rules hold much of the ink (vertical rules, header lines, underlines). The tests: the ink outside the
 * rules is nearly all in text lines; the rules are thin (bars and filled bands are thick); at least two rulings
 * span most of the table one way, which a chart's axes rarely do (two axes are one horizontal and one vertical).
 */
export function tableVerdict(s: TextStats, W: number, H: number): boolean {
	const c = s.cells;
	if (s.verdict || !c) return false;
	if (c.lines < 3 || s.ink < 0.005 || s.ink > 0.4 || s.mid > 0.2 || c.lineH < 6) return false;
	if (c.ruleInk < 0.02 || c.ruleInk - c.bandInk > 0.7 || (s.thickRuleInk ?? 1) > 0.15) return false;
	if (c.textInk / Math.max(0.01, 1 - c.ruleInk) < 0.75 || c.graphic > 0.25 || c.density < 1) return false;
	const longH = (s.hRules ?? []).filter((k) => k.b1 - k.b0 >= 0.5 * W).length + (s.bands ?? 0);
	const longV = (s.vRules ?? []).filter((k) => k.b1 - k.b0 >= 0.3 * H).length;
	return longH >= 2 || longV >= 2 || (!!s.bands && c.lines >= 4);
}

/** Ink mask (1 = ink, the minority tone after an Otsu threshold), as `textLikeness` sees it. */
export function inkMask(gray: Uint8Array): Uint8Array {
	const hist = new Uint32Array(256);
	for (let i = 0; i < gray.length; i++) hist[gray[i]!]!++;
	const t = otsu(hist, gray.length);
	let dark = 0;
	for (let i = 0; i <= t; i++) dark += hist[i]!;
	const darkInk = dark <= gray.length - dark;
	const m = new Uint8Array(gray.length);
	for (let i = 0; i < gray.length; i++) m[i] = (darkInk ? gray[i]! <= t : gray[i]! > t) ? 1 : 0;
	return m;
}

/** Copy a px box out of a greyscale image. */
export function cropGray(gray: Uint8Array, W: number, b: Box): { gray: Uint8Array; width: number; height: number } {
	const w = b.x1 - b.x0;
	const h = b.y1 - b.y0;
	const out = new Uint8Array(w * h);
	for (let y = 0; y < h; y++) out.set(gray.subarray((b.y0 + y) * W + b.x0, (b.y0 + y) * W + b.x1), y * w);
	return { gray: out, width: w, height: h };
}

/**
 * Several pictures side by side in one figure box (two table screenshots pasted next to each other): the
 * separate images' boxes in px, when they do not overlap. Empty when the figure is one picture.
 */
export function layerParts(layers: ReadonlyArray<{ box: Box }>, clip: Box, scale: number, W: number, H: number): Box[] {
	const boxes: Box[] = [];
	for (const l of layers) {
		const b = { x0: Math.max(clip.x0, l.box.x0), y0: Math.max(clip.y0, l.box.y0), x1: Math.min(clip.x1, l.box.x1), y1: Math.min(clip.y1, l.box.y1) };
		if (b.x1 - b.x0 < 10 || b.y1 - b.y0 < 10) continue;
		const hit = boxes.find((o) => overlapArea(o, b) > 0);
		if (hit) ((hit.x0 = Math.min(hit.x0, b.x0)), (hit.y0 = Math.min(hit.y0, b.y0)), (hit.x1 = Math.max(hit.x1, b.x1)), (hit.y1 = Math.max(hit.y1, b.y1)));
		else boxes.push(b);
	}
	if (boxes.length < 2 || boxes.length > 4) return [];
	return boxes
		.sort((a, b) => a.x0 - b.x0 || a.y0 - b.y0)
		.map((b) => ({ x0: Math.max(0, Math.floor((b.x0 - clip.x0) * scale)), y0: Math.max(0, Math.floor((b.y0 - clip.y0) * scale)), x1: Math.min(W, Math.ceil((b.x1 - clip.x0) * scale)), y1: Math.min(H, Math.ceil((b.y1 - clip.y0) * scale)) }))
		.filter((b) => b.x1 - b.x0 >= 24 && b.y1 - b.y0 >= 24);
}

/**
 * Judge each part of a figure made of several pictures on its own. Returns the parts when every one is a table
 * screenshot or a picture of text and at least one is a table; null otherwise.
 */
export function splitTables(gray: Uint8Array, W: number, H: number, parts: Box[]): Box[] | null {
	if (parts.length < 2) return null;
	let tables = 0;
	for (const b of parts) {
		const c = cropGray(gray, W, b);
		const s = textLikeness(c.gray, c.width, c.height);
		const table = tableVerdict(s, c.width, c.height);
		if (!s.verdict && !table) return null;
		if (table) tables++;
	}
	return tables ? parts : null;
}

/** Geometry: figures and pages worth looking at (big enough, little real text over them). */
export function candidateBoxes(pages: readonly PageData[], analysis: Analysis): Array<{ page: number; box: Box; figureId?: string; scanned: boolean }> {
	const byNum = new Map(pages.map((p) => [p.num, p]));
	const out: Array<{ page: number; box: Box; figureId?: string; scanned: boolean }> = [];
	for (const f of analysis.figures) {
		const p = byNum.get(f.page);
		if (!p) continue;
		const pa = p.width * p.height;
		if (area(f.box) < pa * 0.08 || f.box.x1 - f.box.x0 < p.width * 0.2 || f.box.y1 - f.box.y0 < p.height * 0.12) continue;
		// real text over the picture: a figure with its own text layer is not a picture of text
		let chars = 0;
		for (const it of p.items) {
			const b = { x0: it.x, y0: it.y - it.size * 0.8, x1: it.x + it.w, y1: it.y + it.size * 0.2 };
			if (overlapArea(b, f.box) > 0.5 * area(b)) chars += it.str.replace(/\s+/g, '').length;
		}
		if (chars > 40) continue;
		out.push({ page: f.page, box: f.box, figureId: f.id, scanned: false });
	}
	for (const p of pages) {
		if (p.items.some((it) => it.str.trim())) continue;
		// iteration 4.3: a page with no text layer has its pictures as figures (above), not one page-wide scan region
		if (analysis.textless?.has(p.num)) continue;
		const pa = p.width * p.height;
		const covered = p.images.reduce((n, b) => n + overlapArea(b, { x0: 0, y0: 0, x1: p.width, y1: p.height }), 0);
		if (covered < pa * 0.3) continue;
		out.push({ page: p.num, box: { x0: 0, y0: 0, x1: p.width, y1: p.height }, scanned: true });
	}
	return out;
}

/** Most regions examined per document (bounds the cost on image-heavy files). */
const MAX_REGIONS = 80;
/** Pixel budget for detection + OCR: long side cap and px per point cap. */
const MAX_DIM = 2400;
const MAX_SCALE = 4;

/**
 * Find picture-of-text regions: geometry, then pixel statistics on the decoded images. Revisits only the pages
 * that have candidates (one operator list each).
 */
export async function findPictureText(
	pdfjs: PdfjsLib,
	doc: PdfjsDocument,
	pages: readonly PageData[],
	analysis: Analysis,
	signal?: AbortSignal,
	debug?: (msg: string) => void,
	/**
	 * `tables`: look for table screenshots too; `gridClean`: whether one part's rows and columns line up (D18 rule 2);
	 * `slides`: pictures filling a page with no text layer may be whole slides (iteration 4.3); `only`: examine just
	 * these figures (OCR off: the pages with no text layer).
	 */
	opts: { tables?: boolean; gridClean?: (gray: Uint8Array, W: number, H: number, part: Box) => boolean; slides?: boolean; only?: ReadonlySet<string> } = {}
): Promise<PictureTextRegion[]> {
	const cands = candidateBoxes(pages, analysis)
		.filter((c) => !opts.only || (c.figureId && opts.only.has(c.figureId)))
		.slice(0, MAX_REGIONS);
	const out: PictureTextRegion[] = [];
	const byPage = new Map<number, typeof cands>();
	for (const c of cands) (byPage.get(c.page) ?? byPage.set(c.page, []).get(c.page)!).push(c);
	for (const [num, cs] of byPage) {
		if (signal?.aborted) break;
		let page: PageObjs;
		try {
			page = (await doc.getPage(num)) as unknown as PageObjs;
		} catch {
			continue;
		}
		try {
			const vp = page.getViewport({ scale: 1 });
			const ops = await page.getOperatorList();
			const { placements } = collectGraphics(pdfjs, ops, vp.transform);
			const cache = new Map<string, Pixels | null>();
			const textless = !!analysis.textless?.has(num);
			for (const c of cs) {
				let layers = await layersIn(page, placements, c.box, cache);
				// a page with no text layer: its template pictures (a footer logo painted over a pasted slide) are not content
				if (textless) layers = layers.filter((l) => !analysis.templates?.has(pictureSig(l.box)));
				if (!layers.length) continue;
				// a scanned page: just the images (its box is the page)
				const box = c.scanned ? layers.reduce((b, l) => ({ x0: Math.min(b.x0, l.box.x0), y0: Math.min(b.y0, l.box.y0), x1: Math.max(b.x1, l.box.x1), y1: Math.max(b.y1, l.box.y1) }), { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }) : c.box;
				const clip = { x0: Math.max(0, box.x0), y0: Math.max(0, box.y0), x1: Math.min(vp.width, box.x1), y1: Math.min(vp.height, box.y1) };
				const img = composite(clip, layers, MAX_DIM, MAX_SCALE);
				if (!img) continue;
				const gray = toGray(img.rgb, img.width, img.height);
				const stats = textLikeness(gray, img.width, img.height, img.colours);
				debug?.(`p${num} ${c.scanned ? 'scan' : 'fig'} ${JSON.stringify(clip, (_k, v) => (typeof v === 'number' ? Math.round(v) : v))} ${img.width}x${img.height} ${JSON.stringify(stats, (_k, v) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : v))}`);
				let parts: Box[] | undefined;
				if (!stats.verdict && opts.tables && !c.scanned) {
					// iteration 4: table screenshots (one table, or several side by side)
					stats.table = tableVerdict(stats, img.width, img.height);
					if (!stats.table) {
						const split = splitTables(gray, img.width, img.height, layerParts(layers, clip, img.scale, img.width, img.height));
						if (split) ((stats.table = true), (parts = split));
					}
					debug?.(`  table: ${stats.table}${parts ? ` parts ${parts.length}` : ''} h ${stats.hRules?.length} v ${stats.vRules?.length} thick ${stats.thickRuleInk?.toFixed(2)}`);
				}
				// a whole slide pasted in as one picture (iteration 4.3): a title, bullets and maybe a small table, on a page
				// with no text layer; judged on its own terms (a title line is taller than the body, a table has rules)
				if (!stats.verdict && !stats.table && textless && opts.slides) stats.slide = slideVerdict(stats, clip, vp.width, vp.height);
				if (!stats.verdict && !stats.table && !stats.slide) continue;
				const region: PictureTextRegion = { page: num, figureId: c.figureId, box: clip, scanned: c.scanned, stats, gray, width: img.width, height: img.height, scale: img.scale };
				if (textless) region.textless = true;
				if (stats.table) {
					region.kind = 'table';
					region.parts = parts ?? [{ x0: 0, y0: 0, x1: img.width, y1: img.height }];
					// a table only when every part's grid lines up; otherwise not a candidate at all (as without table OCR)
					if (opts.gridClean && !region.parts.every((pt) => opts.gridClean!(gray, img.width, img.height, pt))) {
						debug?.('  table: grid not clean');
						continue;
					}
				}
				out.push(region);
			}
		} catch {
			/* a page we cannot decode is not a candidate */
		} finally {
			page.cleanup?.();
		}
	}
	return out;
}
