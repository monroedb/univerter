/**
 * Ordered lines → blocks (paragraphs, list items, figures), then headings. Pure TypeScript.
 */
import { boxText, type Elem } from './layout.ts';
import type { Table } from './tables.ts';
import { edgeTag, type Line, type Span } from './lines.ts';
import { isBulletGlyph } from './text.ts';

export type Block =
	| { kind: 'heading'; level: number; lines: Line[]; page: number }
	| { kind: 'para'; lines: Line[]; page: number; region: number }
	| { kind: 'item'; ordered: string | null; depth: number; markerX: number; textX: number; lines: Line[]; page: number; region: number }
	| { kind: 'code'; lines: Line[]; page: number; region: number }
	| { kind: 'figure'; page: number; id?: string; label?: string }
	| { kind: 'table'; table: Table; page: number }
	| { kind: 'note'; text: string; page: number }
	| { kind: 'footnote'; label: string; mark: string; lines: Line[]; page: number }
	| { kind: 'break'; page: number };

export type TextBlock = Extract<Block, { lines: Line[] }>;

const ORDERED_RE = /^\(?(\d{1,3}|[A-Za-z]|[ivxlcIVXLC]{2,5})[.)]$/;
const TYPED_NUM_RE = /^\s*\(?\d{1,2}\s?[-–)]\s*\p{L}/u;
const INRUN_BULLET_RE = /^\s*(?:([•◦▪▫■□●○◆◇❖➢➤►▶▸‣⁃✓✔∙])\s*|([-–—])\s+(?=\S))/;

const chars = (s: string) => s.replace(/\s+/g, '').length;

function firstTextSpan(spans: Span[], from: number): number {
	let i = from;
	while (i < spans.length && spans[i]!.text.trim() === '') i++;
	return i;
}

export interface Marker {
	ordered: string | null;
	markerX: number;
	textX: number;
	line: Line;
}

/** Recognise a list marker at the start of a line and return the line without it. */
export function detectMarker(line: Line): Marker | null {
	const spans = line.spans;
	const first = spans[0];
	if (!first) return null;
	const t = first.text.trim();
	const strip = (from: number, textX: number, ordered: string | null): Marker | null => {
		const i = firstTextSpan(spans, from);
		if (i >= spans.length) return null;
		const rest = spans.slice(i).map((s, k) => (k === 0 ? { ...s, spaceBefore: false } : s));
		return { ordered, markerX: first.x0, textX, line: { ...line, spans: rest, x0: rest[0]!.x0 } };
	};
	if (isBulletGlyph(t) && spans.length > 1) {
		const i = firstTextSpan(spans, 1);
		const next = spans[i];
		if (!next) return null;
		const gap = next.x0 - first.x1;
		const weak = /^[-–—*o·]$/.test(t); // could be a minus sign / letter: require a clear gap
		const spaced = i > 1 || /\s$/.test(first.text);
		if (gap < (weak && !spaced ? 0.35 : 0.1) * line.size) return null;
		return strip(1, next.x0, null);
	}
	const m = INRUN_BULLET_RE.exec(first.text);
	if (m && first.text.length > m[0].length) {
		const frac = m[0].length / Math.max(1, first.text.length);
		const textX = first.x0 + frac * (first.x1 - first.x0);
		const rest = [{ ...first, text: first.text.slice(m[0].length), x0: textX, spaceBefore: false }, ...spans.slice(1)];
		return { ordered: null, markerX: first.x0, textX, line: { ...line, spans: rest, x0: textX } };
	}
	// typed numbering inside the run ("1) Governments", "2- Minimize Costs", "3 - Maximize"): one list item, the
	// numbering stays as text ("- 1) Governments"), never a second marker
	// (the number may be its own run: LibreOffice / PowerPoint write "2-" and the text as separate runs)
	if (TYPED_NUM_RE.test(first.text) || (/^\s*\(?\d{1,2}\s?[-–)]\s*$/.test(first.text) && TYPED_NUM_RE.test(lineHead(spans)))) return { ordered: null, markerX: first.x0, textX: first.x0, line };
	if (ORDERED_RE.test(t) && spans.length > 1) {
		const i = firstTextSpan(spans, 1);
		const next = spans[i];
		if (!next) return null;
		const gap = next.x0 - first.x1;
		if (gap < 0.25 * line.size) return null;
		return strip(1, next.x0, t);
	}
	return null;
}

/** The first few runs of a line joined with the spaces the gaps imply (enough to read a typed list number). */
function lineHead(spans: Span[]): string {
	let s = '';
	for (const sp of spans.slice(0, 4)) s += (s && (sp.spaceBefore || /\s$/.test(s)) ? ' ' : '') + sp.text;
	return s.replace(/\s+/g, ' ');
}

/** Typed numbering style of a block's first line ("1-", "2)", "3."), or null. */
function numberingStyle(b: TextBlock): string | null {
	const t = b.lines[0]!.spans.map((s) => s.text).join(' ').replace(/\s+/g, ' ').trim();
	const m = /^\(?(\d{1,2})\s?([-–).])\s*\S/u.exec(t);
	return m ? (m[2] === '–' ? '-' : m[2]!) : null;
}

/**
 * Sibling lines that use the same typed numbering ("1- …", "2- …", "3- …") at the same indent are one list:
 * when some of them became list items and others paragraphs, make them all items (or, when most are paragraphs and
 * the item is a lone typed number, all paragraphs).
 */
function unifyNumbered(out: Block[]): void {
	const groups = new Map<string, Array<{ i: number; b: TextBlock & { region: number } }>>();
	out.forEach((b, i) => {
		if (b.kind !== 'para' && b.kind !== 'item') return;
		const style = numberingStyle(b);
		if (!style) return;
		const x = Math.round((b.kind === 'item' ? b.markerX : b.lines[0]!.x0) / 6);
		const key = `${style}@${x}`;
		(groups.get(key) ?? groups.set(key, []).get(key)!).push({ i, b: b as TextBlock & { region: number } });
	});
	for (const g of groups.values()) {
		if (g.length < 2) continue;
		const items = g.filter((x) => x.b.kind === 'item').length;
		if (items === 0 || items === g.length) continue;
		for (const { i, b } of g) {
			if (b.kind === 'item') continue;
			const x0 = b.lines[0]!.x0;
			out[i] = { kind: 'item', ordered: null, depth: 0, markerX: x0, textX: x0, lines: b.lines, page: b.page, region: b.region };
		}
	}
}

function lineChars(l: Line): number {
	return l.spans.reduce((n, s) => n + chars(s.text), 0);
}

function firstWordWidth(l: Line): number {
	const txt = l.spans.map((s) => s.text).join('');
	// a lone opening bracket / quote travels with the next word
	const w = /^\s*([(\[{"“‘'«]\s*\S+|\S+)/.exec(txt)?.[1] ?? '';
	const n = lineChars(l);
	const avg = n ? (l.x1 - l.x0) / Math.max(n, txt.trim().length) : l.size * 0.5;
	return w.length * avg;
}

function lineString(l: Line): string {
	return l.spans.map((s) => s.text).join('').trim();
}

interface Ctx {
	/** max x1 of region lines with a similar left edge */
	rightEdge(region: number, x0: number, size: number): number;
	/** Iteration 4.1 (`blockOrder`): a structure element without meaning (NonStruct, Div) does not decide paragraphs. */
	blockOrder: boolean;
}

/** Roles that say nothing about paragraphs: a producer that wraps every line in its own NonStruct / Div element. */
const NO_MEANING = /^(?:NonStruct|Div|Span|Part|Sect|Art)$/;
const edgeRole = (l: Line, end: 'first' | 'last') => {
	const spans = end === 'first' ? l.spans : [...l.spans].reverse();
	return spans.find((sp) => sp.text.trim() && !sp.script)?.role;
};

function continues(cur: TextBlock & { region: number }, b: Line, region: number, ctx: Ctx): boolean {
	const a = cur.lines[cur.lines.length - 1]!;
	const ratio = b.size / a.size;
	// one equation per line: a line that defines something ("r = …", "PV₀ = …") after a line with "=" starts anew
	// (not when the previous line ends with "=": then this line is its right-hand side)
	const pa = lineString(a).trim();
	if (/=/.test(pa) && !/[=≡]$/.test(pa) && /^\p{L}[\p{L}\p{N}_]{0,10}(?:\([^()=]{0,10}\))?\s*[=≡]/u.test(lineString(b).trim())) return false;
	// Tagged PDFs say which lines form one paragraph: trust that over the geometric guesses below.
	const ta = edgeTag(a, 'last');
	const tb = edgeTag(b, 'first');
	const meaningless = ctx.blockOrder && ta !== tb && boxText.has(a) && boxText.has(b) && NO_MEANING.test(edgeRole(a, 'last') ?? '') && NO_MEANING.test(edgeRole(b, 'first') ?? '');
	if (ta !== undefined && tb !== undefined && !meaningless) {
		if (ta !== tb) return false;
		const dy = b.y - a.y;
		if (dy > 0.5 * Math.min(a.size, b.size) && dy < 2.2 * Math.max(a.size, b.size) && ratio > 0.75 && ratio < 1.33) return true;
	}
	if (cur.region !== region) return false;
	if (ratio < 0.88 || ratio > 1.14) return false;
	if ((a.bold > 0.8 && b.bold < 0.2) || (a.bold < 0.2 && b.bold > 0.8)) {
		// a style change at a line wrap is still one sentence when the line above is full and this one goes on in lower case
		const full = Math.max(...cur.lines.map((l) => l.x1), ctx.rightEdge(region, a.x0, a.size)) - a.x1 < firstWordWidth(b) + 0.9 * b.size;
		if (!(full && /^\p{Ll}/u.test(lineString(b)))) return false;
	}
	if ((a.mono > 0.8 && b.mono < 0.2) || (a.mono < 0.2 && b.mono > 0.8)) return false;
	const dy = b.y - a.y;
	const big = Math.max(a.size, b.size);
	if (dy < 0.6 * Math.min(a.size, b.size) || dy > 1.75 * big) return false;
	if (cur.lines.length >= 2) {
		const prev = cur.lines[cur.lines.length - 2]!;
		const lead = a.y - prev.y;
		if (lead > 0 && dy > lead * 1.3 + 1) return false;
	}
	// horizontal alignment
	const tol = 0.8 * b.size;
	if (cur.kind === 'item') {
		// continuation lines hang under the text, or (typed "- " bullets) start under the marker
		const ok = Math.abs(b.x0 - cur.textX) <= tol || (b.x0 > cur.markerX - tol && b.x0 < cur.textX + tol);
		if (!ok) return false;
	} else {
		const centred = Math.abs((a.x0 + a.x1) / 2 - (b.x0 + b.x1) / 2) < b.size && Math.abs(a.x0 - b.x0) > tol;
		const indentFirst = cur.lines.length === 1 && b.x0 < a.x0 && a.x0 - b.x0 < 4 * b.size;
		if (!(Math.abs(b.x0 - a.x0) <= tol || indentFirst || centred)) return false;
	}
	// hard line break: the next line's first word would have fitted on this line
	const right = Math.max(...cur.lines.map((l) => l.x1), ctx.rightEdge(region, b.x0, b.size), ctx.rightEdge(region, a.x0, a.size));
	const slack = right - a.x1;
	const as = lineString(a);
	const bs = lineString(b);
	if (slack > firstWordWidth(b) + 0.9 * b.size) {
		if (/[.:!?;]["”’)]?$/.test(as) || /^[\p{Lu}\p{N}]/u.test(bs)) return false;
	}
	return true;
}

/** Build blocks for one page from its reading-ordered elements. */
export function pageBlocks(order: Elem[], page: number, opts: { blockOrder?: boolean } = {}): Block[] {
	const regionLines = new Map<number, Line[]>();
	for (const e of order) if (e.kind === 'line') (regionLines.get(e.region) ?? regionLines.set(e.region, []).get(e.region)!).push(e.line);
	const ctx: Ctx = {
		rightEdge(region, x0, size) {
			let r = -Infinity;
			for (const l of regionLines.get(region) ?? []) if (Math.abs(l.x0 - x0) <= 1.2 * size && Math.abs(l.size - size) <= 0.15 * size) r = Math.max(r, l.x1);
			return r;
		},
		blockOrder: opts.blockOrder !== false
	};
	const out: Block[] = [];
	let cur: (TextBlock & { region: number }) | null = null;
	const flush = () => {
		if (cur) out.push(cur);
		cur = null;
	};
	for (const e of order) {
		if (e.kind === 'figure') {
			flush();
			out.push({ kind: 'figure', page, id: figureId(e.page, e.box) });
			continue;
		}
		if (e.kind === 'table') {
			flush();
			out.push({ kind: 'table', table: e.table, page });
			continue;
		}
		if (e.line.mono > 0.8) {
			// monospace lines form a code block; blank lines inside it show up as larger gaps
			const c = cur as (TextBlock & { region: number }) | null;
			if (c && c.kind === 'code' && c.region === e.region) {
				const a = c.lines[c.lines.length - 1]!;
				const dy = e.line.y - a.y;
				if (dy > 0.5 * a.size && dy < 3.2 * a.size) {
					c.lines.push(e.line);
					continue;
				}
			}
			flush();
			cur = { kind: 'code', lines: [e.line], page, region: e.region };
			continue;
		}
		if (cur && (cur as TextBlock).kind === 'code') flush();
		const m = detectMarker(e.line);
		if (m) {
			flush();
			cur = { kind: 'item', ordered: m.ordered, depth: 0, markerX: m.markerX, textX: m.textX, lines: [m.line], page, region: e.region };
			continue;
		}
		if (cur && continues(cur, e.line, e.region, ctx)) {
			cur.lines.push(e.line);
			continue;
		}
		flush();
		cur = { kind: 'para', lines: [e.line], page, region: e.region };
	}
	flush();
	unifyNumbered(out);
	assignDepths(out);
	return out;
}

/** Nesting depth from marker indentation (a stack of marker x positions per page). */
function assignDepths(blocks: Block[]): void {
	const stack: number[] = [];
	let region = -1;
	for (const b of blocks) {
		// a side-by-side box (iteration 4.1/4.2, `boxText`) starts its own lists: its bullets never nest under the box beside it
		if ((b.kind === 'item' || b.kind === 'para') && b.region !== region) {
			if (boxText.has(b.lines[0]!)) stack.length = 0;
			region = b.region;
		}
		if (b.kind === 'item') {
			const m = b.markerX;
			while (stack.length && stack[stack.length - 1]! > m + 3) stack.pop();
			if (stack.length && Math.abs(stack[stack.length - 1]! - m) <= 3) stack[stack.length - 1] = m;
			else stack.push(m);
			b.depth = stack.length - 1;
		} else if (b.kind === 'para') {
			const x = b.lines[0]!.x0;
			while (stack.length && stack[stack.length - 1]! > x + 3) stack.pop();
		} else if (b.kind === 'heading') stack.length = 0;
	}
}

/** Stable id of a figure (page + box), used to attach an extracted image. */
export function figureId(page: number, box: { x0: number; y0: number; x1: number; y1: number }): string {
	return `${page}:${Math.round(box.x0)},${Math.round(box.y0)},${Math.round(box.x1)},${Math.round(box.y1)}`;
}

export function blockText(b: TextBlock): string {
	return b.lines.map(lineString).join(' ');
}

export function blockChars(b: TextBlock): number {
	return b.lines.reduce((n, l) => n + lineChars(l), 0);
}
