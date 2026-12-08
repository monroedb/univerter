/**
 * Reading order. A page's lines (and figure boxes) are segmented recursively:
 *  1. a vertical gutter that runs through the whole region splits it into columns (left first);
 *  2. otherwise the region is cut into horizontal bands at empty rows; consecutive bands that share a gutter
 *     (the column body under a full-width title) are merged and split again, so paragraph gaps that happen to
 *     line up across columns never interleave the columns;
 *  3. a leaf region is read top to bottom, left to right.
 * A gutter is rejected when the two sides look like the columns of a table (short, row-aligned fragments):
 * tables are read row by row and fragments on one baseline are joined back into one line.
 */
import { edgeTag, finishLine, lineText, markSpaces, type Line } from './lines.ts';
import { alignedTable, type Table } from './tables.ts';
import type { Box } from './types.ts';

export interface FigureElem {
	kind: 'figure';
	box: Box;
	page: number;
}
export interface TableElem {
	kind: 'table';
	box: Box;
	table: Table;
	page: number;
}
export type Elem = { kind: 'line'; line: Line; region: number } | (FigureElem & { region: number }) | (TableElem & { region: number });

interface Ext {
	x0: number;
	x1: number;
	top: number;
	bottom: number;
	size: number;
}

function ext(e: Elem): Ext {
	if (e.kind === 'line') return { x0: e.line.x0, x1: e.line.x1, top: e.line.top, bottom: e.line.bottom, size: e.line.size };
	return { x0: e.box.x0, x1: e.box.x1, top: e.box.y0, bottom: e.box.y1, size: 0 };
}

const median = (xs: number[]) => {
	if (!xs.length) return 0;
	const s = xs.slice().sort((a, b) => a - b);
	return s[Math.floor(s.length / 2)]!;
};

const textLen = (e: Elem) => (e.kind === 'line' ? e.line.spans.reduce((n, s) => n + s.text.trim().length, 0) : 0);

interface Gutter {
	x0: number;
	x1: number;
}

/** All x-intervals not covered by any element, at least `minGap` wide, strictly between elements. */
function gutters(elems: Elem[], minGap: number): Gutter[] {
	const iv = elems.map(ext).map((e) => [e.x0, e.x1] as const).sort((a, b) => a[0] - b[0]);
	const out: Gutter[] = [];
	let end = iv[0]?.[1] ?? 0;
	for (let i = 1; i < iv.length; i++) {
		const [a, b] = iv[i]!;
		if (a - end >= minGap) out.push({ x0: end, x1: a });
		end = Math.max(end, b);
	}
	return out;
}

/** True when a gutter separates real columns rather than the columns of a table / a tab-separated row. */
function isColumnGutter(elems: Elem[], g: Gutter): boolean {
	const mid = (g.x0 + g.x1) / 2;
	const left = elems.filter((e) => ext(e).x1 <= mid);
	const right = elems.filter((e) => ext(e).x0 >= mid);
	if (!left.length || !right.length) return false;
	const lLines = left.filter((e) => e.kind === 'line');
	const rLines = right.filter((e) => e.kind === 'line');
	if (!lLines.length || !rLines.length) return true; // text beside a figure / table
	// row alignment: share of lines on the smaller side that have a partner on the same baseline across the gutter
	const [small, big] = lLines.length <= rLines.length ? [lLines, rLines] : [rLines, lLines];
	let aligned = 0;
	for (const a of small) {
		const la = (a as { line: Line }).line;
		if (big.some((b) => Math.abs((b as { line: Line }).line.y - la.y) <= 0.3 * la.size)) aligned++;
	}
	const alignedShare = aligned / small.length;
	const medL = median(lLines.map(textLen));
	const medR = median(rLines.map(textLen));
	const short = Math.min(medL, medR) < 22;
	// iteration 4.1: side-by-side text boxes (a comparison slide, diagram labels) also have short, aligned lines, but
	// each side is running text: read them box by box, not as a table
	const flowingSides = () => {
		if (!blockOrder || !flowing(lLines.map(lineOf), rLines.map(lineOf))) return false;
		for (const e of [...lLines, ...rLines]) boxText.add(lineOf(e));
		return true;
	};
	if (alignedShare >= 0.6 && short) return flowingSides(); // table-like rows, unless both sides are running text
	if (small.length === 1 && alignedShare === 1 && Math.min(medL, medR) < 40) return false; // one tabbed row
	return true;
}

const lineOf = (e: Elem) => (e as { line: Line }).line;
const TABLE_ROLE = /^(?:Table|TR|TH|TD|THead|TBody|TFoot)$/i;
const SEMANTIC = /^(?:P|LBody|LI|Lbl|H\d?|Caption|BlockQuote|Quote|Note|Span)$/;
const roleOf = (l: Line) => l.spans.find((sp) => sp.text.trim())?.role;

/**
 * Both sides of a gutter are running text (iteration 4.1, `blockOrder`), not the columns of a table: on each side,
 * at least half of the lines stacked directly under another line continue it: the same structure element in a tagged
 * PDF, otherwise a line that starts in lower case under one that does not end a sentence. Never when a line is tagged as
 * a table cell, or when one structure element runs across the gutter (a row typed with tabs).
 */
function flowing(left: Line[], right: Line[]): boolean {
	const tags = (ls: Line[]) => new Set(ls.flatMap((l) => l.spans.map((sp) => sp.tag)).filter((t) => t !== undefined));
	const lt = tags(left);
	for (const t of tags(right)) if (lt.has(t)) return false;
	const l = textFlow(left);
	const r = textFlow(right);
	// one side reads as sentences that run on across line breaks, and the other is at least not tabular (no line
	// break there starts a new row: only titles, list items and continuations)
	return (l.strong && r.weak) || (l.weak && r.strong);
}

/**
 * How a side's lines follow each other. For each line, the nearest line directly below it (overlapping it, gap ≤ 0.6 ×
 * size) either **continues** it (the same structure element with a real role; else a lower-case start under a line that
 * does not end a sentence), is **neutral** (a new list item, or the text under a short bold box title), or is a
 * **break** (anything else: a new row, a new sentence). `strong`: ≥ 1 continuation and at least as many as breaks;
 * `weak`: strong, or no break at all in ≥ 2 lines that form one contiguous block (a box of short bullets, a title and
 * one sentence; iteration 4.3: not lines spaced apart by gaps, a table's label column). Never for lines inside a tagged
 * table.
 */
function textFlow(ls: Line[]): { strong: boolean; weak: boolean } {
	if (ls.length < 2 || ls.some((l) => l.spans.some((sp) => sp.cell || TABLE_ROLE.test(sp.role ?? '')))) return { strong: false, weak: false };
	let breaks = 0;
	let cont = 0;
	let gaps = 0;
	for (const a of ls) {
		let b: Line | undefined;
		for (const c of ls) if (c.y > a.y + 0.5 * a.size && Math.min(a.x1, c.x1) - Math.max(a.x0, c.x0) > 0 && (!b || c.y < b.y)) b = c;
		if (!b) continue;
		const size = Math.max(a.size, b.size);
		if (b.top - a.bottom > 0.6 * size) {
			gaps++;
			continue;
		}
		const ta = edgeTag(a, 'last');
		const tb = edgeTag(b, 'first');
		const tA = lineText(a);
		const tB = lineText(b);
		// a structure element with a real role (P, LBody, H2…) decides; a NonStruct / Div element per line says nothing
		if (ta !== undefined && tb !== undefined && SEMANTIC.test(roleOf(a) ?? '') && SEMANTIC.test(roleOf(b) ?? '')) {
			if (ta === tb) cont++;
			else if (!LIST_START.test(tB) && !boxTitle(a)) breaks++;
			continue;
		}
		// the next line continues the sentence: it starts in lower case under a line that does not end one
		if (!/[.!?:;]$/.test(tA) && /^\p{Ll}/u.test(tB)) cont++;
		// a new list item, or the text under a box title, is not a break in running text (nor a table row)
		else if (!LIST_START.test(tB) && !boxTitle(a)) breaks++;
	}
	const strong = cont >= 1 && cont >= breaks;
	// weak without flow evidence only for one contiguous block of lines (a box); lines spread out with gaps between
	// them are a table's label column, spaced by the wrapped cells beside it (iteration 4.3)
	return { strong, weak: strong || (breaks === 0 && gaps === 0 && (ls.some((l) => LIST_START.test(lineText(l))) || ls.some(boxTitle))) };
}

/** A line that starts a list item: a bullet glyph or a typed marker ("1.", "a)", "-"). */
const LIST_START = /^(?:[•◦▪▫■□●○◆◇❖➢➤►▶▸‣⁃∙·*–-]|\(?(?:\d{1,2}|[a-z])[.)])\s/u;

/** A box's title: a short bold line (≤ 6 words, no final full stop). */
function boxTitle(l: Line): boolean {
	const t = lineText(l);
	return l.bold > 0.8 && t.split(/\s+/).length <= 6 && !/[.!?]$/.test(t);
}

/** Iteration 4.1 switch (`blockOrder`), set per call of `readingOrder`. */
let blockOrder = true;
/** Iteration 4.3 switch (`wrappedTables`): aligned tables split a row's merged cells at the column boundaries. */
let wrappedTables = false;

/**
 * Lines of side-by-side text boxes found by `flowing` (iteration 4.1): `pageBlocks` lets their geometry, not a
 * meaningless per-line structure element (Chrome's NonStruct), decide where a box's paragraph ends.
 */
export const boxText = new WeakSet<Line>();

function minGapOf(elems: Elem[]): number {
	const sizes = elems.map(ext).filter((e) => e.size > 0).map((e) => e.size);
	return Math.max(8, 0.9 * (median(sizes) || 10));
}

/** The widest gutter of `cands` that separates real columns of `elems`. */
function bestGutter(elems: Elem[], cands: Gutter[] = gutters(elems, minGapOf(elems))): Gutter | null {
	let best: Gutter | null = null;
	for (const g of cands) {
		if (!isColumnGutter(elems, g)) continue;
		if (!best || g.x1 - g.x0 > best.x1 - best.x0) best = g;
	}
	return best;
}

function intersectAll(a: Gutter[], b: Gutter[]): Gutter[] {
	const out: Gutter[] = [];
	for (const x of a) for (const y of b) {
		const g = { x0: Math.max(x.x0, y.x0), x1: Math.min(x.x1, y.x1) };
		if (g.x1 - g.x0 > 2) out.push(g);
	}
	return out;
}

function bands(elems: Elem[]): Elem[][] {
	const sorted = elems.slice().sort((a, b) => ext(a).top - ext(b).top);
	const out: Elem[][] = [];
	let cur: Elem[] = [];
	let bottom = -Infinity;
	for (const e of sorted) {
		const x = ext(e);
		if (cur.length && x.top >= bottom) {
			out.push(cur);
			cur = [];
		}
		cur.push(e);
		bottom = cur.length === 1 ? x.bottom : Math.max(bottom, x.bottom);
	}
	if (cur.length) out.push(cur);
	return out;
}

/** Top-to-bottom, left-to-right order with rows clustered by baseline. */
function readingSort(elems: Elem[]): Elem[] {
	const keyY = (e: Elem) => (e.kind === 'line' ? e.line.y : e.box.y0);
	const sorted = elems.slice().sort((a, b) => keyY(a) - keyY(b));
	const out: Elem[] = [];
	let row: Elem[] = [];
	let rowY = 0;
	let rowSize = 0;
	const flush = () => {
		row.sort((a, b) => ext(a).x0 - ext(b).x0);
		out.push(...row);
		row = [];
	};
	for (const e of sorted) {
		const y = keyY(e);
		const size = e.kind === 'line' ? e.line.size : 0;
		if (row.length && Math.abs(y - rowY) > 0.3 * Math.max(1, Math.min(size || rowSize, rowSize || size))) flush();
		if (!row.length) {
			rowY = y;
			rowSize = size;
		}
		row.push(e);
	}
	flush();
	return out;
}

let regionCounter = 0;

/**
 * A leaf region whose rows hold several tab-separated fragments may be a table (the layout could not isolate it:
 * gutters too narrow, or rejected as table-like). The table replaces its rows; lines below it start a new region.
 */
function withTable(es: Elem[], region: number): Elem[] {
	const lines = es.filter((e): e is Elem & { kind: 'line' } => e.kind === 'line');
	if (lines.length < 6) return es;
	const t = alignedTable(lines.map((e) => e.line), wrappedTables);
	if (!t) return es;
	const keep = new Set([...t.before, ...t.after]);
	const after = new Set(t.after);
	const next = ++regionCounter;
	const out: Elem[] = es.filter((e) => e.kind !== 'line' || keep.has(e.line));
	for (const e of out) if (e.kind === 'line' && after.has(e.line)) e.region = next;
	out.push({ kind: 'table', box: t.table.box, table: t.table, page: lines[0]!.line.page, region });
	return out;
}

function segment(elems: Elem[], region: number, depth: number): Elem[] {
	const leaf = (es: Elem[], r: number) => {
		for (const e of es) e.region = r;
		return readingSort(withTable(es, r));
	};
	if (elems.length <= 1 || depth > 40) return leaf(elems, region);
	const split = (es: Elem[], g: Gutter) => {
		const mid = (g.x0 + g.x1) / 2;
		const left = es.filter((e) => ext(e).x1 <= mid);
		const right = es.filter((e) => ext(e).x1 > mid);
		return [...segment(left, ++regionCounter, depth + 1), ...segment(right, ++regionCounter, depth + 1)];
	};
	const g = bestGutter(elems);
	if (g) return split(elems, g);
	const bs = bands(elems);
	if (bs.length === 1) return leaf(elems, region);
	// Merge consecutive bands that share a raw gutter (the column body under a full-width title, a table), then
	// decide on the merged group whether the gutter separates columns: a lone band says too little.
	const minGap = minGapOf(elems);
	// an element crosses a gutter when it covers the gutter's middle (touching its edge is fine)
	const crosses = (es: Elem[], gs: Gutter[]) => gs.every((gg) => es.some((e) => ext(e).x0 < (gg.x0 + gg.x1) / 2 && ext(e).x1 > (gg.x0 + gg.x1) / 2));
	const shrink = (gs: Gutter[], es: Elem[]) =>
		gs.map((gg) => {
			const mid = (gg.x0 + gg.x1) / 2;
			let { x0, x1 } = gg;
			for (const e of es) {
				const x = ext(e);
				if (x.x1 <= mid) x0 = Math.max(x0, x.x1);
				else if (x.x0 >= mid) x1 = Math.min(x1, x.x0);
			}
			return { x0, x1: Math.max(x1, x0 + 0.1) };
		});
	const groups: Array<{ elems: Elem[]; gs: Gutter[] }> = [];
	for (const b of bs) {
		const gs = gutters(b, minGap);
		const last = groups[groups.length - 1];
		if (last && last.gs.length) {
			const both = gs.length ? intersectAll(last.gs, gs) : [];
			if (both.length) {
				last.elems.push(...b);
				last.gs = both;
				continue;
			}
			// a band that sits on one side of the gutter (one column runs longer) stays in the group
			if (!crosses(b, last.gs)) {
				last.elems.push(...b);
				last.gs = shrink(last.gs, b);
				continue;
			}
		}
		groups.push({ elems: b.slice(), gs });
	}
	const out: Elem[] = [];
	let pending: Elem[] | null = null; // a one-band group held back: it may be the header of a table below it
	const flushPending = () => {
		if (pending) out.push(...leaf(pending, region));
		pending = null;
	};
	for (const grp of groups) {
		// a column that starts higher than the others (boxes not top-aligned): its first lines form a band of their own
		// that sits wholly on one side of the gutters below; it belongs to that column (iteration 4.2, `blockOrder`)
		const words = (es: Elem[]) => es.every((e) => e.kind === 'line' && /\p{L}{2,}.*\s\p{L}{2,}/u.test(lineText(e.line)));
		if (blockOrder && pending && grp.gs.length && words(pending) && !crosses(pending, grp.gs)) {
			grp.elems.unshift(...pending);
			grp.gs = shrink(grp.gs, pending);
			pending = null;
		}
		const gg = grp.gs.length && grp.elems.length < elems.length ? bestGutter(grp.elems, grp.gs) : null;
		if (gg) {
			flushPending();
			out.push(...split(grp.elems, gg));
			continue;
		}
		if (pending && grp.gs.length) {
			// a table whose header line spans its gutter ("Year Return" over two columns) only reads as one with it
			const withHeader = [...(pending as Elem[]), ...grp.elems];
			const before = regionCounter;
			const tried = withTable(withHeader.map((e) => ({ ...e, region })), region);
			if (tried.some((e) => e.kind === 'table' && e.table.cells.length > 0) && tried.length < withHeader.length) {
				out.push(...readingSort(tried));
				pending = null;
				continue;
			}
			regionCounter = before;
		}
		flushPending();
		const single = !grp.gs.length && grp.elems.length <= 3 && grp.elems.every((e) => e.kind === 'line');
		if (single) pending = grp.elems;
		else out.push(...leaf(grp.elems, region));
	}
	flushPending();
	return out;
}

/** Join line fragments that ended up next to each other on one baseline (table rows, tab stops). */
function joinRows(order: Elem[]): Elem[] {
	const out: Elem[] = [];
	for (const e of order) {
		const prev = out[out.length - 1];
		if (prev && prev.kind === 'line' && e.kind === 'line' && prev.region === e.region) {
			const a = prev.line;
			const b = e.line;
			const similar = Math.abs(a.size - b.size) <= 0.15 * Math.max(a.size, b.size);
			if (similar && Math.abs(a.y - b.y) <= 0.3 * Math.min(a.size, b.size) && b.x0 >= a.x1 - 0.5 * Math.min(a.size, b.size)) {
				const spans = [...a.spans, ...b.spans.map((s, i) => (i === 0 ? { ...s, spaceBefore: true } : s))];
				const chars = (l: Line) => l.spans.reduce((n, s) => n + s.text.trim().length, 0);
				const ca = chars(a);
				const cb = chars(b);
				const w = (va: number, vb: number) => (ca + cb ? (va * ca + vb * cb) / (ca + cb) : 0);
				prev.line = {
					...a,
					spans,
					x1: Math.max(a.x1, b.x1),
					size: ca >= cb ? a.size : b.size,
					bold: w(a.bold, b.bold),
					italic: w(a.italic, b.italic),
					mono: w(a.mono, b.mono),
					joined: true
				} as Line;
				continue;
			}
		}
		out.push(e);
	}
	return out;
}

/** Order one page's lines, figures and tables for reading. Each returned element carries the id of its leaf region. */
export function readingOrder(lines: Line[], figures: FigureElem[], tables: TableElem[] = [], opts: { blockOrder?: boolean; wrappedTables?: boolean } = {}): Elem[] {
	blockOrder = opts.blockOrder !== false;
	wrappedTables = !!opts.wrappedTables;
	if (blockOrder) lines = splitChannels(lines);
	for (const l of lines) markSpaces(l);
	const elems: Elem[] = [...lines.map((line) => ({ kind: 'line' as const, line, region: 0 })), ...figures.map((f) => ({ ...f, region: 0 })), ...tables.map((t) => ({ ...t, region: 0 }))];
	regionCounter = 0;
	return joinRows(segment(elems, 0, 0));
}

/**
 * Two columns closer together than the line builder's joining gap come out as single lines that run across both
 * (iteration 4.2, `blockOrder`). Find a vertical channel through such lines: a gap between two of their runs (≥ 0.4
 * em) over a common x, where the right part starts at the same x (± 1 pt) as the column's other lines (a column's left
 * edge, not a word space in justified text); at least two lines on each side, and no other line in that vertical range
 * runs through it. The lines are cut there (between runs, never inside one) only when the two halves read as
 * side-by-side running text (`flowing`).
 */
function splitChannels(lines: Line[]): Line[] {
	type Cut = { line: Line; at: number; x0: number; x1: number; right: number };
	const cuts: Cut[] = [];
	for (const l of lines) {
		const sp = l.spans.filter((x) => x.text.trim());
		for (let i = 1; i < sp.length; i++) {
			const g0 = Math.max(...sp.slice(0, i).map((x) => x.x1));
			const g1 = sp[i]!.x0;
			if (g1 - g0 >= 0.4 * l.size && Math.min(...sp.slice(i).map((x) => x.x0)) >= g1 - 0.5) cuts.push({ line: l, at: l.spans.indexOf(sp[i]!), x0: g0, x1: g1, right: g1 });
		}
	}
	if (!cuts.length) return lines;
	let out = lines;
	const done = new Set<Line>();
	for (const c of cuts) {
		if (done.has(c.line)) continue;
		const byLine = new Map<Line, Cut>();
		for (const d of cuts) if (!done.has(d.line) && !byLine.has(d.line) && Math.abs(d.right - c.right) <= 1) byLine.set(d.line, d);
		const x0 = Math.max(...[...byLine.values()].map((d) => d.x0));
		const x1 = Math.min(...[...byLine.values()].map((d) => d.x1));
		if (x1 - x0 < 1) continue;
		const mid = (x0 + x1) / 2;
		// the column's other lines: not cut, starting at the same left edge, within a few lines of the cut ones
		const ys = [...byLine.keys()].map((l) => l.y);
		const near = (l: Line) => l.y >= Math.min(...ys) - 4 * l.size && l.y <= Math.max(...ys) + 4 * l.size;
		const aligned = lines.filter((l) => !byLine.has(l) && near(l) && Math.abs(l.x0 - c.right) <= 1);
		if (byLine.size + aligned.length < 2) continue;
		const all = [...byLine.keys(), ...aligned];
		const top = Math.min(...all.map((l) => l.top));
		const bottom = Math.max(...all.map((l) => l.bottom));
		const inRange = (l: Line) => l.top < bottom && l.bottom > top;
		const crossing = lines.some((l) => !byLine.has(l) && inRange(l) && l.spans.some((sp) => sp.text.trim() && sp.x0 < mid && sp.x1 > mid));
		if (crossing) continue;
		const halves = new Map<Line, [Line, Line]>();
		for (const [l, d] of byLine) halves.set(l, [finishLine(l.spans.slice(0, d.at), l.page), finishLine(l.spans.slice(d.at).map((sp, i) => (i === 0 ? { ...sp, spaceBefore: false } : sp)), l.page)]);
		const left = [...[...halves.values()].map((h) => h[0]), ...lines.filter((l) => !byLine.has(l) && inRange(l) && l.x1 <= mid)];
		const right = [...[...halves.values()].map((h) => h[1]), ...lines.filter((l) => !byLine.has(l) && inRange(l) && l.x0 >= mid)];
		if (left.length < 2 || right.length < 2 || !flowing(left, right)) continue;
		for (const l of byLine.keys()) done.add(l);
		out = out.flatMap((l) => halves.get(l) ?? [l]);
	}
	return out;
}
