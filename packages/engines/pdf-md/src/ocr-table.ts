/**
 * Table screenshots (iteration 4, D18): rebuild a picture of a table as a Markdown table from OCR word boxes.
 *
 *  1. The rulings found by detection (`picture-text.ts`, thin strokes) are painted over with the background before
 *     OCR: tesseract reads vertical rules as "|" and underlines spoil the digits above them. Small text is scaled up.
 *  2. Words → rows: words that overlap vertically form a row (tesseract's own lines are ignored: it often reads a
 *     table column by column). Consecutive rows much closer than the table's usual row gap, with no ruling between
 *     them, are one row with wrapped cells (a two-line header).
 *  3. Rows → cells: a row is cut where the gap between words is wider than the text height, or where a vertical
 *     ruling passes.
 *  4. Columns: the vertical rulings when there are some, else the gutters no row (or at most a fifth of the rows)
 *     crosses. A cell that crosses a column boundary does not fit; rows that do not fit at the top or bottom stay
 *     plain text (a title, a note under the table), and one in the middle means the grid is not consistent.
 *  5. The table needs two columns that each hold text in two rows and most of the words; otherwise null, and the
 *     caller writes plain OCR lines instead.
 */
import { cropScaled, encodePgm, looksLikeText, ocrItems, type OcrEngine, type OcrLine, type OcrResult, type OcrWord } from './ocr.ts';
import { cropGray, inkMask, textLikeness, type PictureTextRegion, type Stroke } from './picture-text.ts';
import type { Box, OcrTable, TextItem } from './types.ts';

export interface PlacedWord {
	w: OcrWord;
	line: OcrLine;
}

export interface OcrGrid {
	/** rows × columns × words (reading order). The first row is the header. */
	cells: PlacedWord[][][];
	/** px box of the table (words and rulings). */
	box: Box;
	/** Words that are not part of the grid (a title above, a note below), in their OCR lines. */
	outside: OcrResult;
	/** Column bands (px) and row boxes of the grid, for re-reading empty cells. */
	cols?: Array<[number, number]>;
	rows?: Box[];
}

export interface Rulings {
	/** Horizontal rulings: y centre and x extent (px). */
	h: Array<{ y: number; x0: number; x1: number }>;
	/** Vertical rulings: x centre and y extent (px). */
	v: Array<{ x: number; y0: number; y1: number }>;
}

/** Thin strokes (from `textLikeness`) as rulings; vertical ones must span a good part of the table's height. */
export function rulingsOf(h: readonly Stroke[], v: readonly Stroke[], H: number): Rulings {
	return {
		h: h.map((k) => ({ y: (k.a0 + k.a1) / 2, x0: k.b0, x1: k.b1 })),
		v: v.filter((k) => k.b1 - k.b0 >= 0.3 * H).map((k) => ({ x: (k.a0 + k.a1) / 2, y0: k.b0, y1: k.b1 }))
	};
}

/** The background grey (the histogram's most common value). */
export function backgroundOf(gray: Uint8Array): number {
	const hist = new Uint32Array(256);
	for (let i = 0; i < gray.length; i++) hist[gray[i]!]!++;
	let best = 255;
	for (let i = 0; i < 256; i++) if (hist[i]! > hist[best]!) best = i;
	return best;
}

/** Paint thin strokes (and a pixel around them) with the background. Returns a copy. */
export function eraseStrokes(gray: Uint8Array, W: number, H: number, h: readonly Stroke[], v: readonly Stroke[]): Uint8Array {
	const out = gray.slice();
	const bg = backgroundOf(gray);
	for (const k of h) for (let y = Math.max(0, k.a0 - 1); y < Math.min(H, k.a1 + 1); y++) out.fill(bg, y * W + Math.max(0, k.b0), y * W + Math.min(W, k.b1));
	for (const k of v)
		for (let y = Math.max(0, k.b0); y < Math.min(H, k.b1); y++)
			for (let x = Math.max(0, k.a0 - 1); x < Math.min(W, k.a1 + 1); x++) out[y * W + x] = bg;
	return out;
}

/**
 * Underlines and short rules under cell text (thin horizontal ink runs at least 1.5 × the text height long), as
 * strokes. Characters never have such runs; a filled block does, but it is thick, so it is left alone.
 */
export function underlines(gray: Uint8Array, W: number, H: number, textH: number): Stroke[] {
	const ink = inkMask(gray);
	const minLen = Math.max(12, Math.round(1.5 * textH));
	const maxThick = Math.max(3, Math.round(0.15 * textH));
	const mark = new Uint8Array(W * H);
	for (let y = 0; y < H; y++) {
		let x = 0;
		while (x < W) {
			if (!ink[y * W + x]) {
				x++;
				continue;
			}
			let e = x;
			while (e < W && ink[y * W + e]) e++;
			if (e - x >= minLen) mark.fill(1, y * W + x, y * W + e);
			x = e;
		}
	}
	// group marked rows into strokes; a stroke thicker than maxThick is a fill, not an underline
	const out: Stroke[] = [];
	const done = new Uint8Array(W * H);
	for (let y = 0; y < H; y++)
		for (let x = 0; x < W; x++) {
			if (!mark[y * W + x] || done[y * W + x]) continue;
			let x1 = x;
			while (x1 < W && mark[y * W + x1]) x1++;
			let y1 = y;
			while (y1 < H && mark[y1 * W + x] && mark[y1 * W + ((x + x1) >> 1)]) y1++;
			for (let yy = y; yy < y1; yy++) done.fill(1, yy * W + x, yy * W + x1);
			if (y1 - y <= maxThick) out.push({ a0: y, a1: y1, b0: x, b1: x1 });
		}
	return out;
}

/**
 * One table part ready for OCR: rulings and underlines painted over, filled bands (a dark header with light text)
 * inverted, small text scaled up (tesseract reads text 20–40 px high best). `k` is the scale applied.
 */
export function prepareTable(gray: Uint8Array, W: number, H: number, s: { hRules?: Stroke[]; vRules?: Stroke[]; fillBands?: Stroke[]; lineH: number; cells?: { lineH: number } }): { gray: Uint8Array; width: number; height: number; k: number; rulings: Rulings } {
	const textH = s.cells?.lineH || s.lineH || 20;
	let g = gray;
	const bg = backgroundOf(g);
	for (const b of s.fillBands ?? []) {
		let sum = 0;
		let n = 0;
		for (let y = b.a0; y < b.a1; y++) for (let x = b.b0; x < b.b1; x += 4) ((sum += g[y * W + x]!), n++);
		if (!n || sum / n > bg - 60) continue;
		if (g === gray) g = gray.slice();
		// inverted, the fill becomes a mid grey: stretch it back to white so the text stands out
		const y0 = Math.max(0, b.a0 - 1);
		const y1 = Math.min(H, b.a1 + 1);
		const hist = new Uint32Array(256);
		for (let y = y0; y < y1; y++) for (let x = 0; x < W; x++) hist[(g[y * W + x] = 255 - g[y * W + x]!)]!++;
		let m = 0;
		for (let i = 0; i < 256; i++) if (hist[i]! > hist[m]!) m = i;
		for (let y = y0; y < y1; y++) for (let x = 0; x < W; x++) g[y * W + x] = Math.min(255, Math.round((g[y * W + x]! * 255) / Math.max(1, m)));
	}
	const under = underlines(g, W, H, textH);
	g = eraseStrokes(g, W, H, [...(s.hRules ?? []), ...under], s.vRules ?? []);
	const k = textH < 14 ? 3 : textH < 24 ? 2 : 1;
	const rulings = rulingsOf(s.hRules ?? [], s.vRules ?? [], H);
	if (k > 1) {
		g = scaleUp(g, W, H, k);
		for (const h of rulings.h) ((h.y *= k), (h.x0 *= k), (h.x1 *= k));
		for (const v of rulings.v) ((v.x *= k), (v.y0 *= k), (v.y1 *= k));
	}
	return { gray: g, width: W * k, height: H * k, k, rulings };
}

/** Bilinear upscale by an integer factor. */
function scaleUp(gray: Uint8Array, W: number, H: number, k: number): Uint8Array {
	const OW = W * k;
	const out = new Uint8Array(OW * H * k);
	for (let y = 0; y < H * k; y++) {
		const sy = Math.min(H - 1, Math.max(0, (y + 0.5) / k - 0.5));
		const ya = Math.floor(sy);
		const yb = Math.min(H - 1, ya + 1);
		const fy = sy - ya;
		for (let x = 0; x < OW; x++) {
			const sx = Math.min(W - 1, Math.max(0, (x + 0.5) / k - 0.5));
			const xa = Math.floor(sx);
			const xb = Math.min(W - 1, xa + 1);
			const fx = sx - xa;
			const top = gray[ya * W + xa]! * (1 - fx) + gray[ya * W + xb]! * fx;
			const bot = gray[yb * W + xa]! * (1 - fx) + gray[yb * W + xb]! * fx;
			out[y * OW + x] = top * (1 - fy) + bot * fy;
		}
	}
	return out;
}

const median = (xs: number[]) => {
	if (!xs.length) return 0;
	const s = xs.slice().sort((a, b) => a - b);
	return s[s.length >> 1]!;
};
const hOf = (b: Box) => b.y1 - b.y0;
const union = (bs: Box[]): Box => bs.reduce((q, b) => ({ x0: Math.min(q.x0, b.x0), y0: Math.min(q.y0, b.y0), x1: Math.max(q.x1, b.x1), y1: Math.max(q.y1, b.y1) }), { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });

interface Row {
	words: PlacedWord[];
	box: Box;
}

interface Segment {
	words: PlacedWord[];
	x0: number;
	x1: number;
}

/** A word that is a leftover of a ruling or a stray mark, not text. */
const junk = (w: OcrWord) => /^[|¦!\[\]_—–-]+$/.test(w.text) || (w.conf < 30 && w.text.length <= 2 && !/\d/.test(w.text));

/** Words → rows by vertical overlap (chained), top to bottom. */
function rowsOf(words: PlacedWord[]): Row[] {
	const rows: Row[] = [];
	const sorted = words.slice().sort((a, b) => (a.w.box.y0 + a.w.box.y1) / 2 - (b.w.box.y0 + b.w.box.y1) / 2);
	const overlaps = (a: Box, b: Box) => Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) >= 0.5 * Math.min(hOf(a), hOf(b));
	for (const pw of sorted) {
		const hit = rows.filter((r) => overlaps(r.box, pw.w.box));
		if (!hit.length) {
			rows.push({ words: [pw], box: { ...pw.w.box } });
			continue;
		}
		// a word that overlaps several rows (a tall bracket, a two-line cell) joins them into one
		const keep = hit[0]!;
		keep.words.push(pw);
		for (const r of hit.slice(1)) {
			keep.words.push(...r.words);
			rows.splice(rows.indexOf(r), 1);
		}
		keep.box = union(keep.words.map((x) => x.w.box));
	}
	return rows.sort((a, b) => a.box.y0 - b.box.y0);
}

/** A horizontal ruling between two rows (across the words of both). */
function ruledBetween(a: Row, b: Row, r: Rulings): boolean {
	const x0 = Math.min(a.box.x0, b.box.x0);
	const x1 = Math.max(a.box.x1, b.box.x1);
	return r.h.some((h) => h.y > a.box.y1 - 2 && h.y < b.box.y0 + 2 && Math.min(h.x1, x1) - Math.max(h.x0, x0) > 0.5 * (x1 - x0));
}

/** Rows much closer than the usual row gap, with no ruling between them, are one row (wrapped cells). */
function joinWrapped(rows: Row[], r: Rulings, textH: number): Row[] {
	if (rows.length < 3) return rows;
	const gaps = rows.slice(1).map((b, i) => b.box.y0 - rows[i]!.box.y1);
	const usual = median(gaps);
	const out: Row[] = [rows[0]!];
	for (let i = 1; i < rows.length; i++) {
		const prev = out[out.length - 1]!;
		const row = rows[i]!;
		const gap = row.box.y0 - prev.box.y1;
		if (gap < 0.5 * usual && gap < 0.8 * textH && !ruledBetween(prev, row, r)) {
			prev.words.push(...row.words);
			prev.box = union([prev.box, row.box]);
		} else out.push(row);
	}
	return out;
}

/** A row's words → cell segments: cut at wide gaps and at vertical rulings. */
function segmentsOf(row: Row, r: Rulings, textH: number): Segment[] {
	const ws = row.words.slice().sort((a, b) => a.w.box.x0 - b.w.box.x0);
	const segs: Segment[] = [];
	for (const pw of ws) {
		const last = segs[segs.length - 1];
		const b = pw.w.box;
		const cy = (b.y0 + b.y1) / 2;
		const ruled = last && r.v.some((v) => v.x > last.x1 - 2 && v.x < b.x0 + 2 && cy >= v.y0 - textH && cy <= v.y1 + textH);
		// words of one cell can sit on two lines (a wrapped header): only a gap on the same line cuts
		const sameLine = last && last.words.some((x) => Math.min(x.w.box.y1, b.y1) - Math.max(x.w.box.y0, b.y0) > 0.3 * Math.min(hOf(x.w.box), hOf(b)));
		const overlapX = last && b.x0 < last.x1;
		if (last && !ruled && (overlapX || (sameLine ? b.x0 - last.x1 <= textH : b.x0 - last.x1 <= 0.3 * textH))) {
			last.words.push(pw);
			last.x1 = Math.max(last.x1, b.x1);
		} else segs.push({ words: [pw], x0: b.x0, x1: b.x1 });
	}
	return segs;
}

/** Column boundaries (px, ascending, including the outer edges). */
function columnBounds(rows: Segment[][], r: Rulings, x0: number, x1: number, textH: number): number[] {
	const inner = r.v.map((v) => v.x).filter((x) => x > x0 + textH && x < x1 - textH);
	if (inner.length) return [x0, ...inner.sort((a, b) => a - b), x1];
	const w = Math.ceil(x1 - x0) + 1;
	const cover = new Uint16Array(w);
	for (const segs of rows) for (const s of segs) for (let x = Math.max(0, Math.floor(s.x0 - x0)); x < Math.min(w, Math.ceil(s.x1 - x0)); x++) cover[x]!++;
	const allowed = Math.floor(rows.length * 0.2);
	const bounds = [x0];
	let run = -1;
	for (let x = 0; x <= w; x++) {
		const free = x < w && cover[x]! <= allowed;
		if (free && run < 0) run = x;
		else if (!free && run >= 0) {
			if (x - run >= 0.5 * textH && run > 0 && x < w) bounds.push(x0 + (run + x) / 2);
			run = -1;
		}
	}
	bounds.push(x1);
	return bounds;
}

/**
 * Build the grid from OCR words (px, one table part). `textH` is the usual text height (px). Null when the words do
 * not form a consistent grid.
 */
export function buildGrid(res: OcrResult, r: Rulings, textH: number, why?: (reason: string) => void): OcrGrid | null {
	const no = (reason: string) => (why?.(reason), null);
	const words: PlacedWord[] = [];
	for (const line of res.lines) for (const w of line.words) if (!junk(w)) words.push({ w, line });
	if (words.length < 4) return no('fewer than 4 words');
	textH = textH || median(words.map((x) => hOf(x.w.box)));
	const rows = joinWrapped(rowsOf(words), r, textH);
	if (rows.length < 3) return no('fewer than 3 rows');
	const segs = rows.map((row) => segmentsOf(row, r, textH));
	const all = union(words.map((x) => x.w.box));
	const vx = r.v.map((v) => v.x);
	const x0 = Math.min(all.x0, ...vx) - 1;
	const x1 = Math.max(all.x1, ...vx) + 1;
	// gutters from the rows with two or more cells (a title or a note does not shape the columns)
	const multi = segs.filter((s) => s.length >= 2);
	if (multi.length < 2) return no('fewer than 2 rows with two cells');
	const bounds = columnBounds(multi, r, x0, x1, textH);
	const nCols = bounds.length - 1;
	if (nCols < 2) return no('one column');
	// a cell boundary also falls in any gap between two words that a column boundary passes through (a narrow gutter
	// below the end of the rulings); words themselves are never cut
	for (const ss of segs)
		for (let k = 0; k < ss.length; k++) {
			const sg = ss[k]!;
			const ws = sg.words.slice().sort((p, q) => p.w.box.x0 - q.w.box.x0);
			for (let i = 1; i < ws.length; i++) {
				const gl = Math.max(...ws.slice(0, i).map((x) => x.w.box.x1));
				const gr = ws[i]!.w.box.x0;
				if (gr > gl && bounds.slice(1, -1).some((bx) => bx > gl && bx < gr)) {
					const left = ws.slice(0, i);
					const right = ws.slice(i);
					ss.splice(k, 1, { words: left, x0: sg.x0, x1: gl }, { words: right, x0: gr, x1: Math.max(...right.map((x) => x.w.box.x1)) });
					break;
				}
			}
		}
	const tol = 0.25 * textH;
	const colOf = (s: Segment): number => {
		let best = -1;
		let bestOv = 0;
		for (let c = 0; c < nCols; c++) {
			const ov = Math.min(s.x1, bounds[c + 1]!) - Math.max(s.x0, bounds[c]!);
			if (ov > bestOv) ((bestOv = ov), (best = c));
		}
		return best;
	};
	const fits = (s: Segment) => {
		const c = colOf(s);
		return c >= 0 && s.x0 >= bounds[c]! - tol && s.x1 <= bounds[c + 1]! + tol;
	};
	// a row fits when each of its cells sits inside one column band
	const ok = segs.map((ss) => ss.every(fits));
	// the table: the longest run of fitting rows
	let best: [number, number] = [0, -1];
	for (let i = 0; i < rows.length; i++) {
		if (!ok[i]) continue;
		let j = i;
		while (j + 1 < rows.length && ok[j + 1]) j++;
		if (j - i > best[1] - best[0]) best = [i, j];
		i = j;
	}
	const [a, b] = best;
	if (b - a < 2) return no('fewer than 3 rows line up');
	// rows outside the run (a title above, a note below): at most two on each side, each set apart from the table by a
	// ruling or a gap clearly wider than the table's row gaps
	const gaps = rows.slice(a + 1, b + 1).map((row, i) => row.box.y0 - rows[a + i]!.box.y1);
	const usualGap = median(gaps);
	const apart = (p: Row, q: Row) => ruledBetween(p, q, r) || q.box.y0 - p.box.y1 >= 1.5 * usualGap + 0.3 * textH;
	if (a > 2 || rows.length - 1 - b > 2) return no('more than two rows outside the grid');
	if (a > 0 && !apart(rows[a - 1]!, rows[a]!)) return no('a row above the grid is not set apart');
	if (b < rows.length - 1 && !apart(rows[b]!, rows[b + 1]!)) return no('a row below the grid is not set apart');
	// body rows: one text line each (a cell wrapped onto several lines is prose unless rulings separate every row),
	// the first column filled, an even row pitch
	const body = rows.slice(a + 1, b + 1);
	// a body row holds one cell per column (two cells in one band means a wide gap inside a cell, or misread columns);
	// the header may (its wrapped lines are joined)
	if (segs.slice(a + 1, b + 1).some((ss) => new Set(ss.map(colOf)).size !== ss.length)) return no('two cells in one column');
	const ruledRows = body.every((row, i) => ruledBetween(i ? body[i - 1]! : rows[a]!, row, r));
	if (!ruledRows && body.some((row) => textLines(row.words) > 1)) return no('wrapped cells without rulings between rows');
	if (!ruledRows) {
		const pitch = body.slice(1).map((row, i) => (row.box.y0 + row.box.y1) / 2 - (body[i]!.box.y0 + body[i]!.box.y1) / 2);
		const m = median(pitch);
		if (pitch.some((p) => p < 0.65 * m || p > 1.5 * m)) return no('uneven row pitch');
	}
	let cells: PlacedWord[][][] = [];
	for (let i = a; i <= b; i++) {
		const row: PlacedWord[][] = Array.from({ length: nCols }, () => []);
		for (const s of segs[i]!) row[colOf(s)]!.push(...s.words);
		cells.push(row.map(readingOrder));
	}
	// empty columns (a ruling at the table's edge) go
	const keep = [...Array(nCols).keys()].filter((c) => cells.some((row) => row[c]!.length));
	cells = cells.map((row) => keep.map((c) => row[c]!));
	if (keep.length < 2) return no('one filled column');
	// a body row with an empty first column is the continuation of wrapped cells when it holds prose (a cell of 4+
	// words or one starting in lower case); short values there are fine (a totals line, a value under a symbol)
	const loose = cells.slice(1).filter((row) => !row[0]!.length);
	const prose = (c: PlacedWord[]) => c.length >= 4 || /^\p{Ll}/u.test(c[0]?.w.text ?? '');
	if (loose.some((row) => row.some(prose))) return no('a body row continues wrapped prose (empty first column)');
	if (loose.length > (cells.length - 1) / 3) return no('many body rows with an empty first column');
	const filledCols = keep.map((_, c) => cells.filter((row) => row[c]!.length).length);
	if (filledCols.some((n) => n < 2)) return no('a column with fewer than two filled cells');
	if (cells[0]!.filter((c) => c.length).length < 0.5 * keep.length) return no('a sparse header');
	const filled = cells.reduce((n, row) => n + row.filter((c) => c.length).length, 0);
	if (filled / (cells.length * keep.length) < 0.6) return no('fewer than 60 % of cells filled');
	const inTable = new Set(cells.flat(2).map((x) => x.w));
	if (inTable.size < 0.6 * words.length) return no('fewer than 60 % of the words in the grid');
	const conf = [...inTable].reduce((n, w) => n + w.conf, 0) / inTable.size;
	if (conf < 60) return no(`mean confidence ${conf.toFixed(0)} < 60`);
	// the words left over, in their OCR lines
	const outside: OcrResult = { conf: res.conf, lines: [] };
	for (const line of res.lines) {
		const rest = line.words.filter((w) => !inTable.has(w) && !junk(w));
		if (rest.length) outside.lines.push({ ...line, words: rest, box: union(rest.map((w) => w.box)) });
	}
	return { cells, box: union([...[...inTable].map((w) => w.box)]), outside, cols: keep.map((c) => [bounds[c]!, bounds[c + 1]!] as [number, number]), rows: rows.slice(a, b + 1).map((r) => r.box) };
}

/** How many text lines a row's words sit on (word centres more than half a text height apart start a new line). */
function textLines(ws: readonly PlacedWord[]): number {
	const ys = ws.map((x) => (x.w.box.y0 + x.w.box.y1) / 2).sort((p, q) => p - q);
	const h = median(ws.map((x) => hOf(x.w.box)));
	let n = ys.length ? 1 : 0;
	for (let i = 1; i < ys.length; i++) if (ys[i]! - ys[i - 1]! > 0.6 * h) n++;
	return n;
}

/** A cell's words in reading order: by line (overlapping vertically), then left to right. */
function readingOrder(ws: PlacedWord[]): PlacedWord[] {
	return ws.slice().sort((p, q) => {
		const a = p.w.box;
		const b = q.w.box;
		const same = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > 0.5 * Math.min(hOf(a), hOf(b));
		return same ? a.x0 - b.x0 : a.y0 - b.y0;
	});
}

/** One cell's words as an OCR result (their own lines), so they become items like any OCR text. */
export function cellResult(ws: readonly PlacedWord[], conf: number): OcrResult {
	const byLine = new Map<OcrLine, OcrWord[]>();
	for (const { w, line } of ws) (byLine.get(line) ?? byLine.set(line, []).get(line)!).push(w);
	return { conf, lines: [...byLine].map(([line, words]) => ({ ...line, words, box: union(words.map((w) => w.box)) })) };
}

/**
 * A table's OCR result reads as text: like `looksLikeText`, but numbers may be written ".105", "-.015", "$1,000",
 * "(4%)", and four words are enough.
 */
export function looksLikeTable(r: OcrResult): boolean {
	const words = r.lines.flatMap((l) => l.words).filter((w) => !junk(w));
	if (words.length < 4 || r.conf < 50) return false;
	const num = /^[(\-−–—+]?[$€£]?[.,]?\d[\d.,]*%?\)?$/;
	const real = words.filter((w) => num.test(w.text) || looksLikeText({ conf: 100, lines: [{ words: Array(6).fill(w), box: w.box, baseline: null, rowHeight: 0, descenders: 0 }] })).length;
	return real / words.length >= 0.6;
}

/** A cell whose words OCR was unsure of, re-read alone as one line at twice the size (a leading "." is often lost). */
async function rereadCells(engine: OcrEngine, grid: OcrGrid, img: { gray: Uint8Array; width: number; height: number }, textH: number, budget = 24): Promise<number> {
	let n = 0;
	// an empty cell with ink in it: a word OCR skipped (iteration 4.3: a short bold header such as "Q1")
	if (grid.cols && grid.rows) {
		const ink = inkMask(img.gray);
		for (let r = 0; r < grid.cells.length && n < budget; r++)
			for (let c = 0; c < grid.cols.length; c++) {
				if (grid.cells[r]![c]!.length) continue;
				const box = { x0: Math.round(grid.cols[c]![0] + 0.2 * textH), x1: Math.round(grid.cols[c]![1] - 0.2 * textH), y0: Math.round(grid.rows[r]!.y0), y1: Math.round(grid.rows[r]!.y1) };
				if (box.x1 - box.x0 < textH || box.y1 <= box.y0) continue;
				let dots = 0;
				for (let y = Math.max(0, box.y0); y < Math.min(img.height, box.y1); y++) for (let x = Math.max(0, box.x0); x < Math.min(img.width, box.x1); x++) dots += ink[y * img.width + x]!;
				if (dots < 0.3 * textH * textH) continue;
				const crop = cropScaled(img.gray, img.width, img.height, box, 2, 12);
				n++;
				const res = await engine.recognize(encodePgm(crop.gray, crop.width, crop.height), 'line');
				const text = res.lines.flatMap((l) => l.words.map((w) => w.text)).join(' ');
				const line = grid.cells[r]!.flat()[0]?.line ?? grid.cells.flat(2)[0]?.line;
				if (!text || res.conf < 60 || !line || !/[\p{L}\p{N}]/u.test(text)) continue;
				grid.cells[r]![c] = [{ w: { text, conf: res.conf, box }, line }];
			}
	}
	for (const row of grid.cells)
		for (let c = 0; c < row.length; c++) {
			const ws = row[c]!;
			if (!ws.length || ws.length > 3 || n >= budget) continue;
			const minConf = Math.min(...ws.map((x) => x.w.conf));
			const text = ws.map((x) => x.w.text).join(' ');
			if (minConf >= 80 || text.length > 14) continue;
			const box = union(ws.map((x) => x.w.box));
			const pad = 0.3 * textH;
			const crop = cropScaled(img.gray, img.width, img.height, { x0: box.x0 - pad, y0: box.y0 - pad, x1: box.x1 + pad, y1: box.y1 + pad }, 2, 12);
			n++;
			const res = await engine.recognize(encodePgm(crop.gray, crop.width, crop.height), 'line');
			const words = res.lines.flatMap((l) => l.words);
			const again = words.map((w) => w.text).join(' ');
			if (!again || again === text || res.conf < Math.max(70, minConf + 10) || Math.abs(again.length - text.length) > 2) continue;
			row[c] = [{ w: { text: again, conf: res.conf, box }, line: ws[0]!.line }];
		}
	return n;
}

/**
 * Tesseract drops the leading point of numbers written ".15". A number cell whose word starts with a digit gets it
 * back when the image has a lone dot right before the word, on its baseline, with nothing above it.
 */
export function restoreLeadingDots(grid: OcrGrid, ink: Uint8Array, W: number, H: number, textH: number): number {
	let n = 0;
	for (const row of grid.cells)
		for (const ws of row) {
			const first = ws[0];
			if (!first || !/^\d[\d,]*(?:\.\d+)?%?$/.test(first.w.text)) continue;
			const b = first.w.box;
			const h = b.y1 - b.y0;
			// the first blob of ink columns from a little left of the word (the box may or may not include the dot)
			const xa = Math.max(0, Math.round(b.x0 - 0.7 * h));
			const xb = Math.min(W, Math.round(b.x0 + 0.8 * h));
			const ya = Math.max(0, Math.round(b.y0 - 0.1 * h));
			const yb = Math.min(H, Math.round(b.y1 + 0.1 * h));
			const colInk = (x: number) => {
				let lo = Infinity;
				let hi = -Infinity;
				let c = 0;
				for (let y = ya; y < yb; y++) if (ink[y * W + x]) ((c += 1), (lo = Math.min(lo, y)), (hi = Math.max(hi, y)));
				return { c, lo, hi };
			};
			let x = xa;
			while (x < xb && !colInk(x).c) x++;
			if (x >= xb) continue;
			let cnt = 0;
			let top = Infinity;
			let bottom = -Infinity;
			const bx0 = x;
			for (; x < xb; x++) {
				const k = colInk(x);
				if (!k.c) break;
				cnt += k.c;
				top = Math.min(top, k.lo);
				bottom = Math.max(bottom, k.hi);
			}
			const dw = x - bx0;
			const dh = bottom - top + 1;
			// then a gap and the digit
			let next = x;
			while (next < xb && !colInk(next).c) next++;
			if (next >= xb || next === x) continue;
			if (top < b.y1 - 0.35 * h || dw > 0.3 * h || dh > 0.3 * h || dw < 0.06 * h || dh < 0.06 * h || cnt < 0.5 * dw * dh || Math.max(dw, dh) > 2 * Math.min(dw, dh)) continue;
			first.w = { ...first.w, text: '.' + first.w.text, box: { ...b, x0: Math.min(b.x0, bx0) }, symbols: undefined };
			n++;
		}
	return n;
}

export interface TableRead {
	/** Items for the words outside the tables (titles, notes) and for parts that are not a consistent grid. */
	items: TextItem[];
	tables: OcrTable[];
	conf: number;
	words: number;
}

/**
 * OCR a table-screenshot region part by part and rebuild its tables. Null unless every part reads as text and gives a
 * clean grid (`buildGrid`): the caller then leaves the picture exactly as it was.
 */
export async function readTable(engine: OcrEngine, r: PictureTextRegion, real: readonly TextItem[], clean?: (res: OcrResult) => void, why?: (reason: string) => void): Promise<TableRead | null> {
	const out: TableRead = { items: [], tables: [], conf: 0, words: 0 };
	let confSum = 0;
	for (const part of r.parts ?? [{ x0: 0, y0: 0, x1: r.width, y1: r.height }]) {
		const crop = cropGray(r.gray, r.width, part);
		const stats = textLikeness(crop.gray, crop.width, crop.height);
		const prep = prepareTable(crop.gray, crop.width, crop.height, stats);
		const textH = (stats.cells?.lineH || stats.lineH) * prep.k;
		const res = await engine.recognize(encodePgm(prep.gray, prep.width, prep.height));
		if (!looksLikeTable(res)) return (why?.('not text'), null);
		clean?.(res);
		const where = { box: { x0: r.box.x0 + part.x0 / r.scale, y0: r.box.y0 + part.y0 / r.scale, x1: r.box.x0 + part.x1 / r.scale, y1: r.box.y0 + part.y1 / r.scale }, scale: r.scale * prep.k };
		const grid = buildGrid(res, prep.rulings, textH, why);
		// D18 rule 2: a table picture becomes a table only when its grid is clean; otherwise the region stays a picture
		// (no plain-OCR fallback with the columns interleaved)
		if (!grid) return null;
		const n = res.lines.reduce((k, l) => k + l.words.length, 0);
		out.words += n;
		confSum += res.conf * n;
		await rereadCells(engine, grid, prep, textH);
		restoreLeadingDots(grid, inkMask(prep.gray), prep.width, prep.height, textH);
		const cells = grid.cells.map((row) => row.map((ws) => (ws.length ? ocrItems(cellResult(ws, res.conf), where, real) : [])));
		const b = grid.box;
		out.tables.push({ box: { x0: where.box.x0 + b.x0 / where.scale, y0: where.box.y0 + b.y0 / where.scale, x1: where.box.x0 + b.x1 / where.scale, y1: where.box.y0 + b.y1 / where.scale }, cells });
		out.items.push(...ocrItems(grid.outside, where, real));
	}
	if (!out.words) return null;
	out.conf = confSum / out.words;
	return out;
}

/**
 * The grid test on pixels, before any OCR (detection, and so Ask's "Read N slides"): one part is prepared as for OCR
 * (rulings and underlines erased, filled bands inverted), its ink rows give text lines and each line's ink runs, cut at
 * gaps wider than half the text height, give word boxes; the same `buildGrid` rules then apply. A table picture whose
 * rows and columns do not line up is not a table candidate at all.
 */
export function pixelGridClean(gray: Uint8Array, W: number, H: number, part: Box, why?: (reason: string) => void): boolean {
	const crop = cropGray(gray, W, part);
	const stats = textLikeness(crop.gray, crop.width, crop.height);
	const prep = prepareTable(crop.gray, crop.width, crop.height, stats);
	const w = prep.width;
	const h = prep.height;
	const ink = inkMask(prep.gray);
	const rowInk = new Uint32Array(h);
	for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) rowInk[y]! += ink[y * w + x]!;
	const minInk = Math.max(2, w * 0.002);
	const bands: Array<[number, number]> = [];
	for (let y = 0, start = -1, gap = 0; y <= h; y++) {
		const on = y < h && rowInk[y]! >= minInk;
		if (on) ((start = start < 0 ? y : start), (gap = 0));
		else if (start >= 0 && (++gap > 1 || y === h)) {
			if (y - gap + 1 - start >= 4) bands.push([start, y - gap + 1]);
			start = -1;
			gap = 0;
		}
	}
	const textH = median(bands.map(([a, b]) => b - a));
	if (!textH) return (why?.('no text lines'), false);
	const lines: OcrLine[] = [];
	for (const [y0, y1] of bands) {
		const col = new Uint8Array(w);
		for (let y = y0; y < y1; y++) for (let x = 0; x < w; x++) if (ink[y * w + x]) col[x] = 1;
		const words: OcrWord[] = [];
		for (let x = 0; x < w; ) {
			while (x < w && !col[x]) x++;
			if (x >= w) break;
			let e = x;
			let gap = 0;
			while (e < w && gap <= 0.5 * textH) ((gap = col[e] ? 0 : gap + 1), e++);
			const x1 = e - gap;
			words.push({ text: 'X', conf: 100, box: { x0: x, y0, x1, y1 } });
			x = e;
		}
		if (words.length) lines.push({ words, box: union(words.map((q) => q.box)), baseline: null, rowHeight: y1 - y0, descenders: 0 });
	}
	return !!buildGrid({ lines, conf: 100 }, prep.rulings, textH, why);
}

/**
 * Ruled grids inside a bigger picture (a table on a slide pasted in as one picture, iteration 4.3): thin straight ink
 * runs (horizontal ≥ 5 % of the width, vertical ≥ 5 % of the height, at most 6 px thick) that cross or touch each other
 * form a cluster; a cluster with ≥ 2 horizontal and ≥ 2 vertical rules, or ≥ 3 horizontal rules over the same span, is a
 * grid, unless more than 35 % of its box is ink (a solid band cut by light letters). Returns the grids' px boxes with
 * 24 px of margin.
 */
export function findGrids(gray: Uint8Array, W: number, H: number): Box[] {
	const ink = inkMask(gray);
	type Seg = { h: boolean; x0: number; y0: number; x1: number; y1: number };
	const segs: Seg[] = [];
	const minH = Math.max(40, 0.05 * W);
	const minV = Math.max(30, 0.05 * H);
	// horizontal runs, grouped across consecutive rows into thin strokes
	const runs = (n: number, len: number, at: (i: number, j: number) => boolean, min: number, h: boolean) => {
		const open: Seg[] = [];
		for (let i = 0; i < n; i++) {
			for (let j = 0; j < len; ) {
				if (!at(i, j)) {
					j++;
					continue;
				}
				let e = j;
				while (e < len && at(i, e)) e++;
				if (e - j >= min) {
					const o = open.find((s) => (h ? s.y1 : s.x1) === i && Math.abs((h ? s.x0 : s.y0) - j) <= 3 && Math.abs((h ? s.x1 : s.y1) - e) <= 3);
					if (o) h ? (o.y1 = i + 1) : (o.x1 = i + 1);
					else open.push(h ? { h, x0: j, x1: e, y0: i, y1: i + 1 } : { h, y0: j, y1: e, x0: i, x1: i + 1 });
				}
				j = e;
			}
		}
		for (const s of open) if ((h ? s.y1 - s.y0 : s.x1 - s.x0) <= 6) segs.push(s);
	};
	runs(H, W, (y, x) => !!ink[y * W + x], minH, true);
	runs(W, H, (x, y) => !!ink[y * W + x], minV, false);
	if (segs.length < 3 || segs.length > 400) return [];
	const parent = segs.map((_, i) => i);
	const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
	const near = (a: Seg, b: Seg) => a.x0 <= b.x1 + 3 && b.x0 <= a.x1 + 3 && a.y0 <= b.y1 + 3 && b.y0 <= a.y1 + 3;
	for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) if (near(segs[i]!, segs[j]!)) parent[find(i)] = find(j);
	const groups = new Map<number, Seg[]>();
	segs.forEach((sg, i) => (groups.get(find(i)) ?? groups.set(find(i), []).get(find(i))!).push(sg));
	const out: Box[] = [];
	for (const g of groups.values()) {
		const hs = g.filter((sg) => sg.h);
		const vs = g.filter((sg) => !sg.h);
		const stacked = hs.length >= 3 && hs.every((sg) => Math.abs(sg.x0 - hs[0]!.x0) <= 0.05 * W && Math.abs(sg.x1 - hs[0]!.x1) <= 0.05 * W);
		if (!((hs.length >= 2 && vs.length >= 2) || stacked)) continue;
		const b = union(g);
		// a grid is mostly paper; a solid dark area (a title band cut by its light letters) is not one
		let dark = 0;
		for (let y = b.y0; y < b.y1; y++) for (let x = b.x0; x < b.x1; x++) dark += ink[y * W + x]!;
		if (dark > 0.35 * (b.x1 - b.x0) * (b.y1 - b.y0)) continue;
		// a margin of paper around the grid: tesseract drops a column that touches the crop's edge
		const m = 24;
		out.push({ x0: Math.max(0, b.x0 - m), y0: Math.max(0, b.y0 - m), x1: Math.min(W, b.x1 + m), y1: Math.min(H, b.y1 + m) });
	}
	return out;
}
