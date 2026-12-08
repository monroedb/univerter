/**
 * Items → lines. A line is a run of items on one baseline with no large horizontal gap; superscripts (smaller,
 * raised, starting where the previous run ends) and subscripts join the line they belong to. Lines never cross a
 * column gutter: a horizontal gap wider than `SPLIT_GAP` × font size starts a new line, and the layout stage puts
 * same-baseline fragments of one column back together.
 */
import type { FontInfo, MathText, Rule, TextItem } from './types.ts';

export interface Span {
	text: string;
	x0: number;
	x1: number;
	/** Baseline of the span itself. */
	y: number;
	size: number;
	font: FontInfo;
	script?: 'sup' | 'sub';
	/** A thin rule runs under this span (set by `decorate`). */
	underline?: boolean;
	/** Link annotation target over this span. */
	href?: string;
	/** Rebuilt equation: rendered verbatim (no escaping). */
	math?: MathText;
	/** A footnote reference mark: the label of its note (GFM `[^label]`). */
	footnote?: string;
	/** Inserted by the joiner: a space precedes this span. */
	spaceBefore?: boolean;
	/** Structure element id (tagged PDFs). */
	tag?: number;
	role?: string;
	/** Inside a tagged table (Table / TR / TD / TH ancestor). */
	cell?: boolean;
	/** Declared language (tagged PDFs). */
	lang?: string;
}

export interface Line {
	spans: Span[];
	x0: number;
	x1: number;
	/** Baseline of the main (non-script) text. */
	y: number;
	/** Dominant font size (by characters, ignoring super/subscripts). */
	size: number;
	/** Top / bottom of the line box (approximate: 0.8 × size above, 0.25 × size below the baseline). */
	top: number;
	bottom: number;
	page: number;
	/** Share of (non-space) characters in bold / italic / monospace fonts. */
	bold: number;
	italic: number;
	mono: number;
	/** Dominant font name. */
	font: string;
}

/** Gap (in multiples of the font size) above which two runs on one baseline are separate fragments. */
export const SPLIT_GAP = 1.25;

const charCount = (s: string) => s.replace(/\s+/g, '').length;

/** Structure tag of the first / last non-blank run of a line (tagged PDFs), else undefined. */
export function edgeTag(line: Line, end: 'first' | 'last'): number | undefined {
	const spans = end === 'first' ? line.spans : [...line.spans].reverse();
	for (const s of spans) if (s.text.trim() && !s.script) return s.tag;
	return undefined;
}

export function lineText(line: Line, withScripts = true): string {
	let s = '';
	for (const sp of line.spans) {
		if (sp.spaceBefore && s && !/\s$/.test(s) && !/^\s/.test(sp.text)) s += ' ';
		s += withScripts || !sp.script ? sp.text : sp.text;
	}
	return s.replace(/\s+/g, ' ').trim();
}

export function finishLine(spans: Span[], page: number): Line {
	let x0 = Infinity;
	let x1 = -Infinity;
	const sizeVotes = new Map<number, number>();
	const fontVotes = new Map<string, number>();
	let chars = 0;
	let bold = 0;
	let italic = 0;
	let mono = 0;
	let y = spans[0]!.y;
	let bestMain = -1;
	for (const s of spans) {
		x0 = Math.min(x0, s.x0);
		x1 = Math.max(x1, s.x1);
		if (s.script) continue;
		const c = charCount(s.text);
		if (c === 0) continue;
		const key = Math.round(s.size * 2) / 2;
		sizeVotes.set(key, (sizeVotes.get(key) ?? 0) + c);
		fontVotes.set(s.font.name, (fontVotes.get(s.font.name) ?? 0) + c);
		chars += c;
		if (s.font.bold) bold += c;
		if (s.font.italic) italic += c;
		if (s.font.mono) mono += c;
		if (c > bestMain) {
			bestMain = c;
			y = s.y;
		}
	}
	let size = spans[0]!.size;
	let best = -1;
	for (const [k, v] of sizeVotes) if (v > best || (v === best && k > size)) ((best = v), (size = k));
	let font = spans[0]!.font.name;
	best = -1;
	for (const [k, v] of fontVotes) if (v > best) ((best = v), (font = k));
	return {
		spans,
		x0,
		x1,
		y,
		size,
		top: y - 0.8 * size,
		bottom: y + 0.25 * size,
		page,
		bold: chars ? bold / chars : 0,
		italic: chars ? italic / chars : 0,
		mono: chars ? mono / chars : 0,
		font
	};
}

const mainSpans = (spans: Span[]) => spans.filter((s) => !s.script);

/**
 * Build lines from items in content-stream order (which is how nearly every producer writes a line), then merge
 * fragments that were written out of order.
 */
export function buildLines(items: readonly TextItem[], page: number): Line[] {
	const raw: Span[][] = [];
	let cur: Span[] | null = null;
	// `base` is the line's main text: its baseline and size come from the biggest real (non-bullet) run so far, so a
	// bullet drawn on its own baseline (LibreOffice sets it 2 pt above the text) never shifts what counts as raised
	let base = { y: 0, size: 0, x1: 0, weak: true };
	const setBase = (sp: Span) => {
		const weak = isLoneMarker(sp.text);
		if (base.weak && !weak) base = { y: sp.y, size: sp.size, x1: Math.max(base.x1, sp.x1), weak };
		else if (!weak && sp.size > base.size * 1.05) base = { y: sp.y, size: sp.size, x1: Math.max(base.x1, sp.x1), weak };
		else base.x1 = Math.max(base.x1, sp.x1);
	};
	const flush = () => {
		if (cur) raw.push(cur);
		cur = null;
	};
	for (const it of items) {
		const text = it.str;
		const blank = text.trim() === '';
		const sp: Span = { text, x0: it.x, x1: it.x + it.w, y: it.y, size: it.size, font: it.font };
		if (it.tag !== undefined) sp.tag = it.tag;
		if (it.role !== undefined) sp.role = it.role;
		if (it.cell) sp.cell = true;
		if (it.lang !== undefined) sp.lang = it.lang;
		if (it.math) sp.math = it.math;
		if (!cur) {
			if (blank) continue;
			cur = [sp];
			base = { y: sp.y, size: sp.size, x1: sp.x1, weak: isLoneMarker(sp.text) };
			continue;
		}
		const gap = sp.x0 - base.x1;
		const minSize = Math.min(sp.size, base.size);
		const dy = sp.y - base.y; // > 0: lower on the page
		const sameBase = Math.abs(dy) <= 0.3 * minSize;
		if (blank) {
			// a space run wider than ~3 spaces is a tab stop: it separates table cells / columns, so it ends the
			// fragment (the layout stage joins same-row fragments of one column back together)
			if (sameBase && gap > -0.5 * minSize && sp.x1 - sp.x0 > TAB_WIDTH * Math.max(sp.size, base.size)) {
				flush();
				continue;
			}
			// spaces: only advance the right edge when they sit on this line
			if (sameBase && gap > -0.5 * minSize && gap < SPLIT_GAP * base.size) {
				cur.push({ ...sp, text: ' ' });
				base.x1 = Math.max(base.x1, sp.x1);
			}
			continue;
		}
		const nearX = gap > -0.6 * minSize && gap < SPLIT_GAP * Math.max(sp.size, base.size);
		const smaller = sp.size <= 0.85 * base.size;
		const larger = base.size <= 0.85 * sp.size;
		// scripts are short: an exponent, an ordinal suffix, a footnote mark (not a smaller subtitle beside a title)
		const shortRun = text.trim().length <= 8 && sp.x1 - sp.x0 <= 4 * base.size;
		const touching = gap > -0.3 * base.size && gap < 0.6 * base.size;
		// an exponent / ordinal / footnote mark follows a word, number or closing bracket, never "=", "+" or a space
		// (raised smaller text after an operator is the numerator of a built-up fraction)
		const prevText = lastText(cur);
		const afterToken = /[\p{L}\p{N})\]}'’,.;:*%]$/u.test(prevText);
		const raised = dy < -0.12 * base.size && dy > -0.75 * base.size;
		if (smaller && shortRun && touching && afterToken && raised && !base.weak) {
			cur.push({ ...sp, script: 'sup' });
			base.x1 = Math.max(base.x1, sp.x1);
			continue;
		}
		const lowered = dy > 0.08 * base.size && dy < 0.45 * base.size;
		if (smaller && shortRun && touching && lowered && !base.weak && /[\p{L}\p{N})\]]$/u.test(prevText)) {
			cur.push({ ...sp, script: 'sub' });
			base.x1 = Math.max(base.x1, sp.x1);
			continue;
		}
		if (sameBase && nearX) {
			cur.push(sp);
			setBase(sp);
			continue;
		}
		// the line so far is only a bullet: text on a slightly different baseline still belongs to it
		if (base.weak && nearX && Math.abs(dy) <= 0.45 * Math.max(sp.size, base.size)) {
			cur.push(sp);
			setBase(sp);
			continue;
		}
		// A line that so far is only a small raised run (footnote marker at line start, "1" before text) and now
		// meets its bigger main text: the earlier run was a superscript.
		if (larger && mainSpans(cur).every((s) => s.size <= 0.85 * sp.size) && gap > -0.3 * sp.size && gap < 0.6 * sp.size && dy > 0.12 * sp.size && dy < 0.75 * sp.size && charCount(cur.map((s) => s.text).join('')) <= 3 && !cur.some((s) => isLoneMarker(s.text))) {
			for (const s of cur) s.script = 'sup';
			cur.push(sp);
			base = { y: sp.y, size: sp.size, x1: Math.max(base.x1, sp.x1), weak: false };
			continue;
		}
		raw.push(cur);
		cur = [sp];
		base = { y: sp.y, size: sp.size, x1: sp.x1, weak: isLoneMarker(sp.text) };
	}
	flush();

	const lines = raw
		.map((spans) => trimSpaces(spans))
		.filter((s) => s.length > 0)
		.map((s) => finishLine(s, page));
	return attachOrphanScripts(mergeFragments(lines));
}

/**
 * Scripts written after their whole line (OLE equations emit "r r r r" and then "1 2 3 4"): a line made only of
 * short, smaller runs sitting just below / above a bigger line, each run right after one of its tokens, joins that
 * line as subscripts / superscripts.
 */
function attachOrphanScripts(lines: Line[]): Line[] {
	const drop = new Set<Line>();
	for (const L of lines) {
		const solid = L.spans.filter((s) => s.text.trim());
		if (!solid.length || solid.some((s) => s.text.trim().length > 4 || s.script)) continue;
		for (const M of lines) {
			if (M === L || drop.has(M) || L.size > 0.85 * M.size) continue;
			if (L.x0 < M.x0 - 0.2 * M.size || L.x1 > M.x1 + 0.6 * M.size) continue;
			const dy = L.y - M.y;
			const kind = dy > 0.08 * M.size && dy < 0.5 * M.size ? 'sub' : dy < -0.12 * M.size && dy > -0.75 * M.size ? 'sup' : null;
			if (!kind) continue;
			const main = M.spans.filter((s) => s.text.trim() && !s.script);
			// an italic letter's advance can overhang its script ("P₁": the "1" starts inside the P's box)
			const fits = solid.every((s) => main.some((m) => m.x0 < s.x0 && m.x1 <= s.x0 + Math.max(0.3 * L.size, (m.font.italic ? 0.45 : 0.2) * M.size) && s.x0 - m.x1 < 0.6 * M.size && /[\p{L}\p{N})\]]$/u.test(m.text.trimEnd())));
			if (!fits) continue;
			const merged = finishLine([...M.spans, ...solid.map((s) => ({ ...s, script: kind as 'sub' | 'sup' }))].sort((p, q) => p.x0 - q.x0), M.page);
			Object.assign(M, merged);
			drop.add(L);
			break;
		}
	}
	return drop.size ? lines.filter((l) => !drop.has(l)) : lines;
}

/** Width (× font size) above which a run of spaces is a tab stop, not a word space. */
export const TAB_WIDTH = 1.6;

/** A bullet glyph or list number on its own (its baseline does not define the line's baseline). */
function isLoneMarker(t: string): boolean {
	const s = t.trim();
	return s.length > 0 && [...s].length === 1 && /[•◦▪▫■□●○◆◇❖➢➤►▶▸‣⁃✓✔∙·–—\-*]/u.test(s);
}

function lastText(spans: Span[]): string {
	for (let i = spans.length - 1; i >= 0; i--) if (spans[i]!.text.trim()) return spans[i]!.text.trimEnd() || spans[i]!.text;
	return '';
}

function trimSpaces(spans: Span[]): Span[] {
	let a = 0;
	let b = spans.length;
	while (a < b && spans[a]!.text.trim() === '') a++;
	while (b > a && spans[b - 1]!.text.trim() === '') b--;
	return spans.slice(a, b);
}

/** Two same-baseline lines whose runs interleave without overlapping are one line written out of order. */
function interleaved(a: Line, b: Line, minSize: number): boolean {
	const spans = [...a.spans, ...b.spans].filter((s) => s.text.trim()).sort((p, q) => p.x0 - q.x0);
	for (let k = 1; k < spans.length; k++) {
		const p = spans[k - 1]!;
		const q = spans[k]!;
		if (p.x1 - q.x0 > 0.3 * minSize) return false;
		if (q.x0 - p.x1 > SPLIT_GAP * Math.max(p.size, q.size)) return false;
	}
	return true;
}

/** Join two fragments on the same baseline that touch horizontally (written out of order by the producer). */
function mergeFragments(lines: Line[]): Line[] {
	const out = lines.slice();
	let changed = true;
	while (changed) {
		changed = false;
		outer: for (let i = 0; i < out.length; i++) {
			for (let j = 0; j < out.length; j++) {
				if (i === j) continue;
				const a = out[i]!;
				const b = out[j]!;
				const minSize = Math.min(a.size, b.size);
				if (Math.abs(a.y - b.y) > 0.3 * minSize) continue;
				const gap = b.x0 - a.x1;
				if (gap > SPLIT_GAP * Math.max(a.size, b.size) * 0.8) continue;
				if (gap < -0.6 * minSize && !interleaved(a, b, minSize)) continue;
				// fragments written right to left (OLE equations) still read left to right
				const merged = finishLine([...a.spans, ...b.spans].sort((p, q) => p.x0 - q.x0), a.page);
				out[i] = merged;
				out.splice(j, 1);
				changed = true;
				break outer;
			}
		}
	}
	return out;
}

/** Decide where spaces go between spans (gap-based), mutating `spaceBefore`. */
export function markSpaces(line: Line): void {
	let prev: Span | null = null;
	for (const sp of line.spans) {
		if (prev) {
			const gap = sp.x0 - prev.x1;
			const ref = Math.min(sp.script ? line.size : sp.size, prev.script ? line.size : prev.size);
			if (sp.script === 'sup' || sp.script === 'sub') sp.spaceBefore = gap > 0.35 * ref;
			else if (prev.script) sp.spaceBefore = gap > 0.12 * ref;
			else sp.spaceBefore = gap > 0.15 * ref;
		}
		prev = sp;
	}
}

/**
 * Radicals with an index ("⁴√(…)"): the radical sign is a vector path, but its vinculum is a horizontal rule just
 * above the radicand, and the index is a small run alone on its own baseline just left of the rule's start, between
 * the rule and the radicand's baseline. The index line is folded into the radicand's line as `<sup>4</sup>√(…)`.
 * Without an index the shape is indistinguishable from an overline, so it is left alone.
 */
export function attachRadicals(lines: Line[], rules: readonly Rule[]): Line[] {
	const drop = new Set<Line>();
	for (const r of rules) {
		if (r.dir !== 'h' || r.x1 - r.x0 < 12) continue;
		// the radicand: a line whose glyph tops sit just under the rule and that lies within its span
		const M = lines.find((l) => !drop.has(l) && l.x1 > r.x0 && l.x0 < r.x1 && l.y - 0.95 * l.size <= r.y1 + 0.2 * l.size && l.y - 0.6 * l.size >= r.y0 && l.spans.some((s) => s.x0 >= r.x0 - 0.3 * l.size && s.x1 <= r.x1 + 0.3 * l.size && s.text.trim()));
		if (!M) continue;
		const L = lines.find((l) => {
			if (l === M || drop.has(l)) return false;
			const t = l.spans.map((s) => s.text).join('').trim();
			return /^[\p{L}\p{N}]{1,2}$/u.test(t) && l.size <= 0.75 * M.size && l.x1 <= r.x0 + 2 && l.x1 >= r.x0 - 1.2 * M.size && l.y > r.y1 && l.y < M.y;
		});
		// or the index already joined the radicand's line as a superscript of what precedes the radical
		const k = L ? -1 : M.spans.findIndex((s) => s.script === 'sup' && /^[\p{L}\p{N}]{1,2}$/u.test(s.text.trim()) && s.x1 <= r.x0 + 2 && s.x1 >= r.x0 - 1.2 * M.size);
		if (!L && k < 0) continue;
		const index = L ? L.spans.map((s) => s.text).join('').trim() : M.spans[k]!.text.trim();
		if (k >= 0) M.spans = M.spans.filter((_s, j) => j !== k);
		const inside = (s: Span) => s.x0 >= r.x0 - 0.3 * M.size && s.x1 <= r.x1 + 0.3 * M.size;
		const first = M.spans.findIndex((s) => s.text.trim() && inside(s));
		let last = -1;
		M.spans.forEach((s, k) => {
			if (s.text.trim() && inside(s)) last = k;
		});
		if (first < 0 || last < first) continue;
		const a = M.spans[first]!;
		const b = M.spans[last]!;
		const mk = (text: string, x0: number, x1: number, script?: 'sup'): Span => ({ text, x0, x1, y: script ? a.y - 0.4 * a.size : a.y, size: script ? a.size * 0.6 : a.size, font: a.font, ...(script ? { script } : {}) });
		const spans = [...M.spans.slice(0, first), mk(index, r.x0 - 0.9 * a.size, r.x0 - 0.6 * a.size, 'sup'), mk('√(', r.x0 - 0.5 * a.size, a.x0), ...M.spans.slice(first, last + 1), mk(')', b.x1, b.x1 + 0.3 * a.size), ...M.spans.slice(last + 1)];
		Object.assign(M, finishLine(spans, M.page));
		if (L) drop.add(L);
	}
	return drop.size ? lines.filter((l) => !drop.has(l)) : lines;
}
