/**
 * Equations. Built-up math (fractions, big operators with limits, bracket-piece stacks) is laid out in two
 * dimensions, which the line builder cannot read: numerators and denominators become separate "lines", and pdf.js
 * merges same-font runs across the gaps where other glyphs sit ("AssetValue aka NPV" around a "(").
 *
 * This module works on one page's text items and positioned glyphs, before lines are built:
 *  1. **Overlapping runs** on one baseline are rebuilt from their glyphs, so every character sits where it is drawn.
 *  2. **2D regions** are seeded by fraction bars (an isolated thin rule with glyphs centred above and below it, set
 *     apart from the baseline: not an underline), bracket pieces (⎛⎜⎝ ⎡⎢⎣ …) and big operators (∑ ∏ ∫) with limits,
 *     then merged when they overlap.
 *  3. Each region is **linearised** recursively: the widest bar splits it into numerator / denominator (`a / b`,
 *     bracketed when compound), bracket stacks collapse into one delimiter, operators take `<sub>` / `<sup>` limits,
 *     and the remaining main row takes raised / lowered glyphs as `<sup>` / `<sub>`.
 *  4. The region's items are replaced by **one synthetic item** on the surrounding baseline, carrying the rendered
 *     Markdown and plain text, so it joins its line ("So, speed = d<sub>1</sub> / t<sub>1</sub> = 120 / 2 = 60").
 *
 * When the linearisation is unsure (glyphs left over, an empty numerator, overlapping glyphs on one row), the region
 * becomes `*[Equation]*` instead of scrambled tokens.
 */
import type { Box, FontInfo, Glyph, MathText, Rule, TextItem } from './types.ts';

const BRACKET_PIECES: Record<string, string> = {
	'⎛': '(', '⎜': '(', '⎝': '(', '⎞': ')', '⎟': ')', '⎠': ')',
	'⎡': '[', '⎢': '[', '⎣': '[', '⎤': ']', '⎥': ']', '⎦': ']',
	'⎧': '{', '⎨': '{', '⎩': '{', '⎫': '}', '⎬': '}', '⎭': '}', '⎪': '|', '⎮': '|', '⎯': '-'
};
const BIG_OPS = new Set(['∑', '∏', '∫', '∮', '⋃', '⋂', 'Σ', 'Π']);
const DEBUG = !!(globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.PDFMD_DEBUG_MATH;
const BINARY = /^[=+−\-×÷±≈≤≥<>·∙≡→⇒]$/;

interface Tok {
	text: string;
	x0: number;
	x1: number;
	y: number;
	size: number;
	top: number;
	bottom: number;
	/** collapsed bracket stack / big operator */
	kind?: 'bracket' | 'op' | 'frac';
}

const gTop = (g: { y: number; size: number }) => g.y - 0.72 * g.size;
const gBottom = (g: { y: number; size: number }) => g.y + 0.22 * g.size;
const cxOf = (b: { x0: number; x1: number }) => (b.x0 + b.x1) / 2;

export interface MathResult {
	items: TextItem[];
	/** rules consumed as fraction bars (not underlines, not table borders) */
	bars: Set<Rule>;
	regions: number;
	lowConfidence: number;
}

/** Item ↔ glyph association: glyphs on the item's baseline inside its x-range, in the same font. */
function glyphsOf(it: TextItem, glyphs: readonly Glyph[]): Glyph[] {
	const tol = Math.max(0.5, 0.15 * it.size);
	return glyphs.filter((g) => Math.abs(g.y - it.y) <= tol && cxOf(g) >= it.x - 0.5 && cxOf(g) <= it.x + it.w + 0.5 && g.font.name === it.font.name && Math.abs(g.size - it.size) <= 0.1 * it.size);
}

/** Runs of glyphs (same baseline, font, size; small gaps) → text items, with spaces where the gap is wide. */
function itemsFromGlyphs(gs: Glyph[], tmpl: TextItem): TextItem[] {
	const sorted = gs.slice().sort((a, b) => a.x0 - b.x0);
	const out: TextItem[] = [];
	let cur: { str: string; x: number; x1: number; y: number; size: number; font: FontInfo } | null = null;
	const flush = () => {
		if (cur) out.push({ ...tmpl, str: cur.str, x: cur.x, w: cur.x1 - cur.x, y: cur.y, size: cur.size, font: cur.font, math: undefined });
		cur = null;
	};
	for (const g of sorted) {
		if (cur && cur.font === g.font && Math.abs(cur.size - g.size) < 0.1 * g.size && g.x0 - cur.x1 < 0.6 * g.size && g.x0 - cur.x1 > -0.3 * g.size) {
			if (g.x0 - cur.x1 > 0.2 * g.size) cur.str += ' ';
			cur.str += g.ch;
			cur.x1 = Math.max(cur.x1, g.x1);
			continue;
		}
		flush();
		cur = { str: g.ch, x: g.x0, x1: g.x1, y: g.y, size: g.size, font: g.font };
	}
	flush();
	return out;
}

/**
 * OpenSymbol's bottom bracket pieces share codes with Wingdings bullets, so a lone one arrives as "•". Under a column
 * of bracket pieces it is the bottom piece.
 */
function fixBracketBottoms(gs: Glyph[]): Glyph[] {
	const BOTTOM: Record<string, string> = { '(': '⎝', ')': '⎠', '[': '⎣', ']': '⎦', '{': '⎩', '}': '⎭' };
	return gs.map((g) => {
		if (g.ch !== '•') return g;
		const above = gs.find((p) => BRACKET_PIECES[p.ch] && Math.abs(p.x0 - g.x0) < 0.3 * g.size && g.y - p.y > 0 && g.y - p.y <= 1.3 * g.size);
		const kind = above ? BRACKET_PIECES[above.ch] : undefined;
		return kind && BOTTOM[kind] ? { ...g, ch: BOTTOM[kind]! } : g;
	});
}

/** Drop glyphs painted twice at (almost) the same place (fake bold, shadows). */
function dedupe(gs: readonly Glyph[]): Glyph[] {
	const out: Glyph[] = [];
	const seen = new Map<string, Glyph[]>();
	for (const g of gs) {
		const k = `${g.ch}@${Math.round(g.y)}`;
		const list = seen.get(k) ?? [];
		if (list.some((o) => Math.abs(o.x0 - g.x0) < 0.3 * Math.max(1, g.x1 - g.x0) + 0.5)) continue;
		list.push(g);
		seen.set(k, list);
		out.push(g);
	}
	return out;
}

/**
 * Same-baseline items whose boxes overlap (one run drawn "around" another): rebuild them from glyphs so their
 * characters interleave correctly.
 */
function fixOverlaps(items: TextItem[], glyphs: readonly Glyph[]): TextItem[] {
	const solid = items.map((it, i) => ({ it, i })).filter(({ it }) => it.str.trim());
	const rebuild = new Set<number>();
	// union-find: items that must be re-emitted together, left to right
	const parent = new Map<number, number>();
	const find = (i: number): number => {
		const p = parent.get(i) ?? i;
		if (p === i) return i;
		const r = find(p);
		parent.set(i, r);
		return r;
	};
	const join = (a: number, b: number) => {
		for (const k of [a, b]) if (!parent.has(k)) parent.set(k, k);
		parent.set(find(a), find(b));
	};
	for (let a = 0; a < solid.length; a++) {
		const A = solid[a]!.it;
		for (let b = a + 1; b < solid.length; b++) {
			const B = solid[b]!.it;
			const ov = Math.min(A.x + A.w, B.x + B.w) - Math.max(A.x, B.x);
			if (Math.abs(A.y - B.y) <= 0.2 * Math.min(A.size, B.size)) {
				// one baseline, overlapping runs
				if (ov > 0.3 * Math.min(A.size, B.size) && !(A.str === B.str && Math.abs(A.x - B.x) < 1)) {
					rebuild.add(solid[a]!.i);
					rebuild.add(solid[b]!.i);
					join(solid[a]!.i, solid[b]!.i);
				}
				continue;
			}
			// a run of small scripts spanning bigger text on a nearby baseline ("1 2 3 4" under "(1+r)×(1+r)×…")
			for (const [S, M, si, mi] of [[A, B, solid[a]!.i, solid[b]!.i], [B, A, solid[b]!.i, solid[a]!.i]] as const) {
				const mid = M.x + M.w / 2;
				if (S.size <= 0.85 * M.size && Math.abs(S.y - M.y) <= 0.6 * M.size && mid > S.x + 0.3 * S.size && mid < S.x + S.w - 0.3 * S.size && /\s/.test(S.str.trim())) {
					rebuild.add(si);
					join(si, mi);
				}
			}
		}
	}
	if (!rebuild.size) return items;
	const clusters = new Map<number, number[]>();
	for (const i of parent.keys()) {
		const r = find(i);
		(clusters.get(r) ?? clusters.set(r, []).get(r)!).push(i);
	}
	const member = new Map<number, number[]>();
	for (const c of clusters.values()) {
		c.sort((a, b) => a - b);
		for (const i of c) member.set(i, c);
	}
	const out: TextItem[] = [];
	items.forEach((it, i) => {
		const c = member.get(i);
		if (!c) return void out.push(it);
		if (c[0] !== i) return; // emitted with its cluster
		const rebuilt: TextItem[] = [];
		for (const k of c) {
			const src = items[k]!;
			const gs = rebuild.has(k) ? glyphsOf(src, glyphs) : [];
			if (gs.length) rebuilt.push(...itemsFromGlyphs(gs, src));
			else rebuilt.push(src);
		}
		out.push(...rebuilt.sort((a, b) => a.x - b.x));
	});
	return out;
}

interface Region extends Box {
	glyphs: Glyph[];
	bars: Rule[];
}

const overlaps = (a: Box, b: Box, tol = 0) => a.x0 < b.x1 + tol && b.x0 < a.x1 + tol && a.y0 < b.y1 + tol && b.y0 < a.y1 + tol;
const inX = (g: Glyph, b: { x0: number; x1: number }, tol: number) => cxOf(g) >= b.x0 - tol && cxOf(g) <= b.x1 + tol;

/** The vertically contiguous column of same-kind bracket pieces that contains `p`. */
function stackOf(p: Glyph, pieces: Glyph[], used: Set<Glyph>): Glyph[] {
	const same = pieces.filter((q) => !used.has(q) && BRACKET_PIECES[q.ch] === BRACKET_PIECES[p.ch] && Math.abs(q.x0 - p.x0) < 0.3 * p.size).sort((a, b) => a.y - b.y);
	const i = same.indexOf(p);
	let a = i;
	let b = i;
	while (a > 0 && same[a]!.y - same[a - 1]!.y <= 1.3 * p.size) a--;
	while (b < same.length - 1 && same[b + 1]!.y - same[b]!.y <= 1.3 * p.size) b++;
	return same.slice(a, b + 1);
}

/** Length of the horizontal line a rule belongs to: collinear pieces (± 1 pt) that touch or nearly touch (≤ 3 pt), joined. */
function collinearLength(r: Rule, rules: readonly Rule[]): number {
	const same = rules.filter((o) => o.dir === 'h' && Math.abs((o.y0 + o.y1) / 2 - (r.y0 + r.y1) / 2) <= 1).sort((a, b) => a.x0 - b.x0);
	let x0 = r.x0;
	let x1 = r.x1;
	for (let grew = true; grew; ) {
		grew = false;
		for (const o of same)
			if (o.x0 <= x1 + 3 && o.x1 >= x0 - 3 && (o.x0 < x0 || o.x1 > x1)) ((x0 = Math.min(x0, o.x0)), (x1 = Math.max(x1, o.x1)), (grew = true));
	}
	return x1 - x0;
}

/** Seeds: fraction bars, bracket stacks, big operators with limits. */
function findRegions(glyphs: Glyph[], rules: readonly Rule[], fills: readonly Box[], tableBorders = false): Region[] {
	const regions: Region[] = [];
	// fraction bars: isolated thin horizontal rules with a numerator above and a denominator below
	const thin = rules.filter((r) => r.dir === 'h' && r.y1 - r.y0 <= 2.5 && r.x1 - r.x0 >= 3 && r.x1 - r.x0 <= 500);
	for (const r of thin) {
		// table borders touch other rules or cell fills; a fraction bar stands alone
		const isolated = !rules.some((o) => o !== r && overlaps(o, r, 1) && (o.dir === 'v' || Math.abs(o.y0 - r.y0) > 2)) && !fills.some((f) => overlaps(f, r, 1));
		if (!isolated) continue;
		// iteration 4.3 (`wrappedTables`): one cell's piece of a table border is collinear with the next cells' pieces;
		// joined, they make a line at least 3 times longer than the piece: a border, not a fraction bar
		if (tableBorders && collinearLength(r, rules) >= 3 * (r.x1 - r.x0)) continue;
		const ry = (r.y0 + r.y1) / 2;
		const w = r.x1 - r.x0;
		// numerator / denominator: the rows next to the bar, nearest first, stopping at a row that runs on past the
		// bar's ends (a line of prose above or below the equation)
		const runsPast = (g0: Glyph) => {
			const row = glyphs.filter((g) => /[\p{L}\p{N}]/u.test(g.ch) && Math.abs(g.y - g0.y) < 0.15 * g0.size);
			return row.some((g) => (g.x0 > r.x1 + 0.2 * g0.size && g.x0 - r.x1 < 0.6 * g0.size) || (g.x1 < r.x0 - 0.2 * g0.size && r.x0 - g.x1 < 0.6 * g0.size));
		};
		const side = (cands: Glyph[], dirUp: boolean) => {
			const rows: Glyph[][] = [];
			for (const g of cands.slice().sort((a, b) => (dirUp ? b.y - a.y : a.y - b.y))) {
				const row = rows.find((rw) => Math.abs(rw[0]!.y - g.y) < 0.15 * g.size);
				if (row) row.push(g);
				else rows.push([g]);
			}
			const keep: Glyph[] = [];
			for (const row of rows) {
				if (row.some(runsPast)) break;
				keep.push(...row);
			}
			return keep;
		};
		const above = side(glyphs.filter((g) => inX(g, r, 0.5) && g.y < ry && ry - g.y >= 0.25 * g.size && ry - g.y <= 1.6 * g.size), true);
		const below = side(glyphs.filter((g) => inX(g, r, 0.5) && gTop(g) > ry - 0.15 * g.size && gTop(g) - ry <= 1.2 * g.size), false);
		if (!above.length || !below.length) continue;
		// text sitting right on the rule: it is an underline
		if (glyphs.some((g) => g.x1 > r.x0 && g.x0 < r.x1 && g.y <= ry + 0.05 * g.size && ry - g.y < 0.22 * g.size)) continue;
		// a numerator / denominator ends at the bar: a row that runs on past it is a line of text
		const runsOn = (gs: Glyph[]) =>
			gs.some((a) => glyphs.some((g) => /[\p{L}\p{N}]/u.test(g.ch) && Math.abs(g.y - a.y) < 0.15 * a.size && (g.x0 > r.x1 + 0.2 * a.size || g.x1 < r.x0 - 0.2 * a.size) && (Math.abs(g.x0 - r.x1) < 0.6 * a.size || Math.abs(r.x0 - g.x1) < 0.6 * a.size)));
		if (runsOn(above) || runsOn(below)) continue;
		// numerator / denominator sit inside the bar and roughly centred on it
		const span = (gs: Glyph[]) => ({ x0: Math.min(...gs.map((g) => g.x0)), x1: Math.max(...gs.map((g) => g.x1)) });
		const sa = span(above);
		const sb = span(below);
		const centred = (s: { x0: number; x1: number }) => Math.abs(cxOf(s) - cxOf(r)) <= 0.3 * w + 2 && s.x0 >= r.x0 - 0.4 * above[0]!.size && s.x1 <= r.x1 + 0.4 * above[0]!.size;
		if (!centred(sa) || !centred(sb)) continue;
		// a bar between two lines of prose is a separator, not a fraction
		const prose = (gs: Glyph[]) => gs.length > 40;
		if (prose(above) || prose(below)) continue;
		// table cells: a wide gap inside the numerator / denominator row
		const gapped = (gs: Glyph[]) => {
			const xs = gs.slice().sort((a, b) => a.x0 - b.x0);
			return xs.some((g, k) => k > 0 && Math.abs(g.y - xs[k - 1]!.y) < 0.15 * g.size && g.x0 - xs[k - 1]!.x1 > 1.2 * g.size);
		};
		if (gapped(above) || gapped(below)) continue;
		const gs = [...above, ...below];
		regions.push({ x0: r.x0, x1: r.x1, y0: Math.min(...gs.map(gTop)), y1: Math.max(...gs.map(gBottom)), glyphs: [], bars: [r] });
	}
	// bracket-piece stacks: two or more pieces in one column
	const pieces = glyphs.filter((g) => BRACKET_PIECES[g.ch] !== undefined && g.ch !== '⎯');
	const usedPiece = new Set<Glyph>();
	for (const p of pieces) {
		if (usedPiece.has(p)) continue;
		const col = stackOf(p, pieces, usedPiece);
		for (const q of col) usedPiece.add(q);
		regions.push({ x0: Math.min(...col.map((g) => g.x0)), x1: Math.max(...col.map((g) => g.x1)), y0: Math.min(...col.map(gTop)), y1: Math.max(...col.map(gBottom)), glyphs: [], bars: [] });
	}
	// big operators with something directly above or below
	for (const op of glyphs.filter((g) => BIG_OPS.has(g.ch))) {
		const w = op.x1 - op.x0;
		const near = (g: Glyph) => g !== op && g.size < op.size * 0.8 && cxOf(g) > op.x0 - 0.6 * w && cxOf(g) < op.x1 + 0.6 * w && (gBottom(g) <= gTop(op) + 0.25 * op.size || gTop(g) >= gBottom(op) - 0.25 * op.size) && Math.abs(g.y - op.y) < 1.3 * op.size;
		const seedLim = glyphs.filter(near);
		if (!seedLim.length) continue;
		// a limit is a short run centred on the operator, not a line of text passing over it
		const runOf = (g0: Glyph) => {
			const row = glyphs.filter((g) => Math.abs(g.y - g0.y) < 0.15 * g0.size && Math.abs(g.size - g0.size) < 0.15 * g0.size).sort((a, b) => a.x0 - b.x0);
			let a = row.indexOf(g0);
			let b = a;
			while (a > 0 && row[a]!.x0 - row[a - 1]!.x1 < 0.5 * g0.size) a--;
			while (b < row.length - 1 && row[b + 1]!.x0 - row[b]!.x1 < 0.5 * g0.size) b++;
			return row.slice(a, b + 1);
		};
		const lim = [...new Set(seedLim.flatMap(runOf))];
		if (lim.some((g) => g.x1 > op.x1 + 2 * w || g.x0 < op.x0 - 2 * w)) continue;
		const gs = [op, ...lim];
		regions.push({ x0: Math.min(...gs.map((g) => g.x0)), x1: Math.max(...gs.map((g) => g.x1)), y0: Math.min(...gs.map(gTop)), y1: Math.max(...gs.map(gBottom)), glyphs: [], bars: [] });
	}
	return regions;
}

/** Merge overlapping regions; a bracket stack takes in everything between an opening and its closing stack. */
function mergeRegions(regions: Region[], glyphs: Glyph[]): Region[] {
	let out = regions.slice();
	// pair opening and closing bracket stacks on the same rows
	const stacks = out.filter((r) => !r.bars.length && r.x1 - r.x0 < 30);
	for (const open of stacks) {
		const ch = glyphs.find((g) => cxOf(g) >= open.x0 && cxOf(g) <= open.x1 && g.y >= open.y0 && g.y <= open.y1 + 5 && BRACKET_PIECES[g.ch]);
		const o = ch ? BRACKET_PIECES[ch.ch] : undefined;
		const want = o === '(' ? ')' : o === '[' ? ']' : o === '{' ? '}' : undefined;
		if (!want) continue;
		const close = stacks
			.filter((c) => c.x0 > open.x1 && Math.abs(c.y0 - open.y0) < 0.4 * (open.y1 - open.y0) + 4)
			.filter((c) => glyphs.some((g) => cxOf(g) >= c.x0 && cxOf(g) <= c.x1 && g.y >= c.y0 && g.y <= c.y1 + 5 && BRACKET_PIECES[g.ch] === want))
			.sort((a, b) => a.x0 - b.x0)[0];
		if (close) {
			open.x1 = close.x1;
			open.y0 = Math.min(open.y0, close.y0);
			open.y1 = Math.max(open.y1, close.y1);
		}
	}
	let changed = true;
	while (changed) {
		changed = false;
		for (let i = 0; i < out.length && !changed; i++) {
			for (let j = i + 1; j < out.length; j++) {
				const a = out[i]!;
				const b = out[j]!;
				if (!overlaps(a, b, 0.5)) continue;
				out[i] = { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1), glyphs: [], bars: [...a.bars, ...b.bars] };
				out.splice(j, 1);
				changed = true;
				break;
			}
		}
		if (changed) continue;
	}
	// a superscript on the closing bracket / last token (")ᵀ") joins its region: small glyphs just right of the
	// region, raised; one pass, never a run of body text
	for (const r of out) {
		const inner = glyphs.filter((g) => cxOf(g) > r.x0 && cxOf(g) < r.x1 && g.y > r.y0 && gTop(g) < r.y1 && !BRACKET_PIECES[g.ch]);
		// the body size: the region's own text, or the line it sits in (a fraction's pieces are small: "(1 + .06/2)²")
		const midY = (r.y0 + r.y1) / 2;
		const beside = glyphs.filter((g) => g.x1 <= r.x0 + 1 && g.x1 >= r.x0 - 3 * g.size && gTop(g) <= midY && gBottom(g) >= midY);
		const body = Math.max(0, ...inner.map((g) => g.size), ...beside.map((g) => g.size));
		if (!body) continue;
		// a stretched bracket drawn as a path can sit between the region and its exponent: allow about one em
		const reach = beside.length && Math.max(...beside.map((g) => g.size)) > Math.max(0, ...inner.map((g) => g.size)) * 1.2 ? 1 : 0.4;
		const sup = glyphs.filter((g) => g.size <= 0.75 * body && g.x0 >= r.x1 - 0.2 * g.size && g.x0 <= r.x1 + reach * g.size && gBottom(g) <= r.y0 + 0.6 * (r.y1 - r.y0) && gBottom(g) >= r.y0 - 0.2 * g.size);
		if (!sup.length || sup.length > 6) continue;
		const run = glyphs.filter((g) => Math.abs(g.y - sup[0]!.y) < 0.15 * g.size && g.size <= 0.75 * body && g.x0 >= r.x1 - 0.2 * g.size && g.x0 <= r.x1 + 3 * g.size);
		if (run.length > 6) continue;
		r.x1 = Math.max(r.x1, ...run.map((g) => g.x1));
		r.y0 = Math.min(r.y0, ...run.map(gTop));
	}
	for (const r of out) {
		const inside = glyphs.filter((g) => cxOf(g) > r.x0 - 0.5 && cxOf(g) < r.x1 + 0.5 && (g.y + gTop(g)) / 2 > r.y0 - 0.5 && (g.y + gTop(g)) / 2 < r.y1 + 0.5);
		// never cut a word: a run of glyphs that continues outside the region stays outside
		const set = new Set(inside);
		r.glyphs = inside.filter((g) => {
			if (BRACKET_PIECES[g.ch] || BIG_OPS.has(g.ch) || !/\p{L}/u.test(g.ch)) return true;
			const row = glyphs.filter((o) => Math.abs(o.y - g.y) < 0.15 * g.size && Math.abs(o.size - g.size) < 0.15 * g.size);
			let cur = g;
			for (const dir of [-1, 1]) {
				cur = g;
				for (;;) {
					const nb = row.find((o) => o !== cur && (dir < 0 ? cur.x0 - o.x1 : o.x0 - cur.x1) < 0.12 * g.size && (dir < 0 ? cur.x0 - o.x1 : o.x0 - cur.x1) > -0.3 * g.size && (dir < 0 ? o.x0 < cur.x0 : o.x0 > cur.x0) && /\p{L}/u.test(o.ch));
					if (!nb) break;
					if (!set.has(nb)) return false;
					cur = nb;
				}
			}
			return true;
		});
	}
	return out.filter((r) => r.glyphs.length >= 2);
}

/** Glyphs → tokens: same baseline and size, touching. Bracket stacks collapse into one tall token. */
function tokens(gs: Glyph[]): Tok[] {
	const out: Tok[] = [];
	const pieces = gs.filter((g) => BRACKET_PIECES[g.ch] !== undefined);
	const rest = gs.filter((g) => BRACKET_PIECES[g.ch] === undefined);
	const used = new Set<Glyph>();
	for (const p of pieces) {
		if (used.has(p)) continue;
		const col = stackOf(p, pieces, used);
		for (const q of col) used.add(q);
		const top = Math.min(...col.map(gTop));
		const bottom = Math.max(...col.map(gBottom));
		out.push({ text: BRACKET_PIECES[p.ch]!, x0: Math.min(...col.map((g) => g.x0)), x1: Math.max(...col.map((g) => g.x1)), y: bottom - 0.22 * p.size, size: p.size, top, bottom, kind: 'bracket' });
	}
	const sorted = rest.slice().sort((a, b) => a.x0 - b.x0);
	const open: Tok[] = [];
	const sizes = rest.filter((g) => /[\p{L}\p{N}]/u.test(g.ch)).map((g) => g.size).sort((a, b) => a - b);
	const body = sizes[Math.floor(sizes.length / 2)] ?? 0;
	for (const g of sorted) {
		const big = BIG_OPS.has(g.ch);
		// a delimiter drawn taller than the text it encloses is a stretched bracket, not body text
		if (/^[()[\]{}|]$/.test(g.ch) && body && g.size >= 1.15 * body) {
			out.push({ text: g.ch, x0: g.x0, x1: g.x1, y: g.y, size: body, top: gTop(g), bottom: gBottom(g), kind: 'bracket' });
			continue;
		}
		const t = big ? undefined : open.find((o) => !o.kind && Math.abs(o.y - g.y) <= 0.15 * g.size && Math.abs(o.size - g.size) <= 0.12 * g.size && g.x0 - o.x1 < 0.3 * g.size && g.x0 - o.x1 > -0.3 * g.size);
		if (t) {
			if (g.x0 - t.x1 > 0.22 * g.size) t.text += ' ';
			t.text += g.ch;
			t.x1 = Math.max(t.x1, g.x1);
			continue;
		}
		const tok: Tok = { text: g.ch, x0: g.x0, x1: g.x1, y: g.y, size: g.size, top: gTop(g), bottom: gBottom(g), kind: big ? 'op' : undefined };
		out.push(tok);
		open.push(tok);
	}
	// operators inside a token: spaced on both sides or on neither ("1+ r" → "1 + r", "(1+k)" stays)
	for (const t of out) if (!t.kind) t.text = t.text.replace(/\s*([+−=×÷])\s*/g, (m, op: string) => (/\s/.test(m) ? ` ${op} ` : op)).replace(/^ | $/g, '');
	return out.sort((a, b) => a.x0 - b.x0);
}

interface Out {
	md: string;
	txt: string;
	ok: boolean;
}

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/([*_`[\]])/g, '\\$1').replace(/</g, '&lt;');

/** True when the plain-text form has an operator or a space outside brackets (so it needs brackets around it). */
function compound(txt: string): boolean {
	const s = txt.trim();
	let depth = 0;
	for (let i = 0; i < s.length; i++) {
		const c = s[i]!;
		if ('([{'.includes(c)) depth++;
		else if (')]}'.includes(c)) depth--;
		else if (depth === 0 && /[\s+\-−=×÷/]/.test(c) && i > 0) return true;
	}
	return false;
}
const wrap = (o: Out): Out => (compound(o.txt) ? { md: `(${o.md})`, txt: `(${o.txt})`, ok: o.ok } : o);
const tidy = (o: Out): Out => ({ md: o.md.replace(/\s+/g, ' ').trim(), txt: o.txt.replace(/\s+/g, ' ').trim(), ok: o.ok });

interface Node extends Tok {
	/** pre-rendered composite (a fraction) */
	out?: Out;
}

/**
 * Fractions bottom-up: the narrowest bar first takes the tokens centred above / below it as numerator / denominator
 * and becomes one composite token, so an outer bar later sees it as part of its own numerator.
 */
function foldFractions(toks: Node[], bars: Rule[], depth: number): { toks: Node[]; ok: boolean } {
	let cur = toks.slice();
	let ok = true;
	for (const bar of bars.slice().sort((a, b) => a.x1 - a.x0 - (b.x1 - b.x0))) {
		const ry = (bar.y0 + bar.y1) / 2;
		// (a bracket stack that crosses the bar encloses the fraction; a bracket wholly above / below is part of it)
		const within = (t: Node) => cxOf(t) >= bar.x0 - 1 && cxOf(t) <= bar.x1 + 1 && !(t.kind === 'bracket' && t.top < ry && t.bottom > ry) && t.x0 >= bar.x0 - 0.5 * t.size && t.x1 <= bar.x1 + 0.5 * t.size;
		// tokens stacked against the bar: the nearest first, then whatever touches what is already taken
		const stack = (cands: Node[], up: boolean): Node[] => {
			const sorted = cands.slice().sort((a, b) => (up ? b.bottom - a.bottom : a.top - b.top));
			const out: Node[] = [];
			let edge = ry;
			let first = Infinity;
			for (const t of sorted) {
				const d = up ? edge - t.bottom : t.top - edge;
				const fromBar = up ? ry - t.bottom : t.top - ry;
				if (out.length && d > 0.3 * t.size && fromBar > first + 0.25 * t.size) break;
				if (!out.length) first = fromBar;
				out.push(t);
				edge = up ? Math.min(edge, t.top) : Math.max(edge, t.bottom);
			}
			return out;
		};
		const num = stack(cur.filter((t) => within(t) && (t.top + t.bottom) / 2 < ry && t.bottom <= ry + 0.35 * t.size), true);
		const den = stack(cur.filter((t) => within(t) && (t.top + t.bottom) / 2 > ry && t.top >= ry - 0.35 * t.size), false);
		if (!num.length || !den.length) {
			ok = false;
			continue;
		}
		const n = wrap(tidy(line(num, depth + 1)));
		const d = wrap(tidy(line(den, depth + 1)));
		ok &&= n.ok && d.ok;
		const size = Math.max(...num.concat(den).map((t) => t.size));
		const all = num.concat(den);
		const node: Node = {
			text: `${n.txt} / ${d.txt}`,
			x0: bar.x0,
			x1: bar.x1,
			y: ry + 0.3 * size,
			size,
			top: Math.min(...all.map((t) => t.top)),
			bottom: Math.max(...all.map((t) => t.bottom)),
			kind: 'frac',
			out: { md: `${n.md} / ${d.md}`, txt: `${n.txt} / ${d.txt}`, ok: n.ok && d.ok }
		};
		cur = cur.filter((t) => !all.includes(t));
		cur.push(node);
	}
	return { toks: cur, ok };
}

/** Linearise a region: fold fractions, then read the main row left to right with scripts and limits. */
function lin(toks: Tok[], bars: Rule[]): Out {
	const f = foldFractions(toks, bars, 0);
	const o = line(f.toks, 0);
	return { ...o, ok: o.ok && f.ok };
}

/** One row: main tokens (the biggest text and the tall tokens spanning its middle) plus their scripts. */
function line(toks: Node[], depth: number): Out {
	if (!toks.length) return { md: '', txt: '', ok: true };
	if (depth > 12) return { md: '', txt: '', ok: false };
	const mid = (t: Tok) => (t.top + t.bottom) / 2;
	const plain = toks.filter((t) => !t.kind);
	const maxPlain = plain.length ? Math.max(...plain.map((t) => t.size)) : 0;
	const tall = toks.filter((t) => t.kind);
	// the row's middle: the biggest plain token when it is body-sized, else the first tall token (∑ with limits)
	const big = plain.filter((t) => t.size >= 0.8 * maxPlain).sort((a, b) => a.x0 - b.x0);
	const op = tall.find((t) => t.kind === 'op');
	// a fraction whose pieces are as big as any plain token is the row (a raised token beside it is its exponent)
	const frac = tall.find((t) => t.kind === 'frac' && t.size * 1.05 >= maxPlain);
	const refMid = frac ? frac.y - 0.3 * frac.size : op && maxPlain < 0.7 * op.size && !tall.some((t) => t.out) ? mid(op) : big.length ? mid(big.sort((a, b) => b.size - a.size)[0]!) : mid(tall[0]!);
	const refTok = big.length ? big.slice().sort((a, b) => b.size - a.size)[0]! : null;
	// a slightly smaller token counts as main text only when it sits on the main baseline (else it is a script)
	const onRow = (t: Node) =>
		t.kind
			? t.top - 0.15 * maxPlain <= refMid && t.bottom + 0.15 * maxPlain >= refMid
			: t.size >= 0.8 * maxPlain && Math.abs(mid(t) - refMid) <= 0.35 * Math.max(t.size, maxPlain * 0.8) && (t.size >= 0.92 * maxPlain || !refTok || Math.abs(t.y - refTok.y) <= 0.1 * maxPlain);
	const main = toks.filter(onRow).sort((a, b) => a.x0 - b.x0);
	const extra = toks.filter((t) => !main.includes(t));
	let ok = main.length > 0;
	for (let k = 1; k < main.length; k++) {
		const a = main[k - 1]!;
		const b = main[k]!;
		if (a.kind === 'bracket' || b.kind === 'bracket') continue; // stretched delimiters overhang their contents
		if (b.x0 < a.x1 - 0.4 * Math.min(b.x1 - b.x0, a.x1 - a.x0)) ok = false;
	}
	let md = '';
	let txt = '';
	main.forEach((t, k) => {
		const next = main[k + 1];
		const right = next ? next.x0 : Infinity;
		const w = t.x1 - t.x0;
		// scripts belong to the token on their left; limits sit over / under an operator
		const mine = extra.filter((e) =>
			t.kind === 'op' ? e.x1 > t.x0 - 0.2 * t.size && e.x0 < t.x1 + 0.2 * t.size : cxOf(e) > t.x0 + 0.5 * w && e.x0 >= t.x0 + 0.4 * w && cxOf(e) < right
		);
		for (const e of mine) extra.splice(extra.indexOf(e), 1);
		const up = mine.filter((e) => mid(e) < mid(t));
		const down = mine.filter((e) => mid(e) >= mid(t));
		const prev = main[k - 1];
		if (prev) {
			const gap = t.x0 - prev.x1;
			const opSpace = BINARY.test(t.text.trim()) || BINARY.test(prev.text.trim()) || /[=+−×]$/.test(prev.text.trim()) || /^[=+−×]/.test(t.text.trim());
			const spaced = opSpace || gap > 0.25 * Math.min(t.size, prev.size) || !!t.out || !!prev.out;
			const glue = /^[)\]}]$/.test(t.text) || /^[([{]$/.test(prev.text);
			if (spaced && !glue) {
				md += ' ';
				txt += ' ';
			}
		}
		if (t.out) {
			// a fraction with an exponent is bracketed: (a / b)²
			const wrap = t.kind === 'frac' && up.length > 0;
			md += wrap ? `(${t.out.md})` : t.out.md;
			txt += wrap ? `(${t.out.txt})` : t.out.txt;
			ok &&= t.out.ok;
		} else {
			md += esc(t.text);
			txt += t.text;
		}
		const sub = down.length ? tidy(line(down, depth + 1)) : null;
		const sup = up.length ? tidy(line(up, depth + 1)) : null;
		if (sub) {
			md += `<sub>${sub.md}</sub>`;
			txt += /^\w+$/.test(sub.txt) ? `_${sub.txt}` : `_(${sub.txt})`;
			ok &&= sub.ok;
		}
		if (sup) {
			md += `<sup>${sup.md}</sup>`;
			txt += /^\w+$/.test(sup.txt) ? `^${sup.txt}` : `^(${sup.txt})`;
			ok &&= sup.ok;
		}
	});
	if (extra.length) ok = false;
	return { md, txt, ok };
}

/** Baseline for the synthetic item: an outside glyph beside the region on its middle row, else the region's axis. */
function mainBaseline(r: Region, outside: Glyph[]): { y: number; size: number; font: FontInfo | null } {
	const midY = (r.y0 + r.y1) / 2;
	const near: Array<{ g: Glyph; d: number }> = [];
	for (const g of outside) {
		if (gTop(g) > midY || gBottom(g) < midY) continue;
		const d = g.x1 <= r.x0 ? r.x0 - g.x1 : g.x0 >= r.x1 ? g.x0 - r.x1 : Infinity;
		if (d < 4 * g.size) near.push({ g, d });
	}
	// main-size text only: a script beside the region ("σ²" before "= ∑…") is not the line's baseline
	const big = Math.max(0, ...near.map((n) => n.g.size));
	let best: Glyph | null = null;
	let bestD = Infinity;
	for (const n of near) if (n.g.size >= 0.85 * big && n.d < bestD) ((bestD = n.d), (best = n.g));
	if (best) return { y: best.y, size: best.size, font: best.font };
	const bar = r.bars.slice().sort((a, b) => b.x1 - b.x0 - (a.x1 - a.x0))[0];
	const size = Math.max(...r.glyphs.filter((g) => !BRACKET_PIECES[g.ch] && !BIG_OPS.has(g.ch)).map((g) => g.size), 10);
	return { y: bar ? (bar.y0 + bar.y1) / 2 + 0.3 * size : midY + 0.25 * size, size, font: null };
}

/**
 * Rebuild one page's built-up math. Returns new items (stream order kept; each region's items are replaced by one
 * synthetic item at the position of its first item) and the rules used as fraction bars.
 */
export function rebuildMath(items: readonly TextItem[], glyphsIn: readonly Glyph[] | undefined, rules: readonly Rule[], fills: readonly Box[] = [], page = 0, tableBorders = false): MathResult {
	const res: MathResult = { items: items.slice(), bars: new Set(), regions: 0, lowConfidence: 0 };
	if (!glyphsIn?.length) return res;
	const glyphs = fixBracketBottoms(dedupe(glyphsIn));
	let work = fixOverlaps(items.slice(), glyphs);
	const seeds = findRegions(glyphs, rules, fills, tableBorders);
	if (!seeds.length) return { ...res, items: work };
	const regions = mergeRegions(seeds, glyphs);
	if (!regions.length) return { ...res, items: work };
	const inRegion = new Set(regions.flatMap((r) => r.glyphs));
	const outside = glyphs.filter((g) => !inRegion.has(g));
	for (const r of regions) {
		const out = tidy(lin(tokens(r.glyphs), r.bars));
		if (DEBUG) console.error('[math]', Math.round(r.x0), Math.round(r.y0), Math.round(r.x1), Math.round(r.y1), 'bars', r.bars.length, JSON.stringify(tokens(r.glyphs).map((t) => [t.text, Math.round(t.x0), Math.round(t.y), Math.round(t.size), t.kind ?? ''])), '=>', out.ok, out.txt);
		const base = mainBaseline(r, outside);
		// items: wholly inside → replaced; partly inside → rebuilt from their outside glyphs
		const touched: number[] = [];
		const next: TextItem[] = [];
		let insertAt = -1;
		let tmpl: TextItem | null = null;
		work.forEach((it) => {
			if (!it.str.trim() || it.math) return void next.push(it);
			const gs = glyphsOf(it, glyphs);
			const inside = gs.filter((g) => r.glyphs.includes(g));
			const box = { x0: it.x, x1: it.x + it.w, y0: it.y - 0.7 * it.size, y1: it.y + 0.2 * it.size };
			if (!inside.length && !(gs.length === 0 && overlaps(box, r, -0.5) && cxOf(box) > r.x0 && cxOf(box) < r.x1)) return void next.push(it);
			if (insertAt < 0) {
				insertAt = next.length;
				tmpl = it;
			}
			touched.push(1);
			const rest = gs.filter((g) => !r.glyphs.includes(g));
			if (rest.length) next.push(...itemsFromGlyphs(rest, it));
		});
		if (!touched.length || !tmpl) continue;
		const t = tmpl as TextItem;
		const math: MathText = out.ok ? { md: out.md, txt: out.txt } : { md: '*[Equation]*', txt: '[Equation]', id: `eq-${page}-${Math.round(r.x0)},${Math.round(r.y0)}`, box: { x0: r.x0, y0: r.y0, x1: r.x1, y1: r.y1 } };
		const font = base.font ?? { ...t.font, bold: false, italic: false, mono: false, symbol: false };
		const synthetic: TextItem = { str: out.ok ? out.txt : '[Equation]', x: r.x0, w: r.x1 - r.x0, y: base.y, size: base.size, font: { ...font, bold: false, italic: false, mono: false, symbol: false }, tag: t.tag, role: t.role, math };
		next.splice(insertAt, 0, synthetic);
		work = next;
		res.regions++;
		if (!out.ok) res.lowConfidence++;
		for (const b of r.bars) res.bars.add(b);
	}
	res.items = work;
	return res;
}
