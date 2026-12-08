/**
 * Slide model → the PDF engine's block model (headings, paragraphs, list items, tables, figures, notes), so the
 * Markdown is written by the same writer as PDF → Markdown and follows the same conventions (D14 headings, D17
 * spacing, D20 credit lines, escaping, list and table syntax).
 *
 * Reading order is position-based, like the PDF engine: the title first, then the other shapes by recursive XY cuts
 * (bands top to bottom, then columns left to right), so side-by-side boxes are read box by box; z-order only breaks
 * ties.
 */
import { finishLine, type Block, type Line, type Span, type Table } from '@univerter/engine-pdf-md/shared';
import { mapRunText } from './chars.ts';
import { isTitle, PLACEHOLDERS_DROPPED, type Box, type Cell, type Para, type Run, type Shape, type Slide } from './model.ts';
import type { RawRunStyle } from './read.ts';

/** Marks an explicit line break (`a:br`) in a paragraph; the writer turns it into a Markdown hard break. */
export const BREAK = '';

const MONO = /courier|mono|consol|menlo|inconsolata|lucida console|typewriter|code/i;

/** What the picture pass decided for one picture shape (keyed `${slide}:${z}`). */
export type PictureResult =
	/** Exported as a file (images on): written as `![Figure N](path)` by the writer. */
	| { kind: 'image' }
	/** Text read from the picture (an equation's metafile, or OCR): these blocks replace it. */
	| { kind: 'blocks'; blocks: Block[] }
	/** A picture of text that was not read (OCR Ask, or OCR could not start). */
	| { kind: 'unread' }
	/** A table picture OCR could not read cleanly: kept as a picture (`*[Table image]*` when not exported). */
	| { kind: 'tableImage' }
	/** An OLE chart: a chart placeholder. */
	| { kind: 'chart' }
	/**
	 * An equation whose text could not be read: the PDF engine's unread-equation span (`*[Equation]*`, or
	 * `![Equation N](…)` when "Include images" drew it), keyed by `id` in the writer's equation images.
	 */
	| { kind: 'equation'; id: string }
	/** Leave it out (a decoration). */
	| { kind: 'skip' };

export const pictureKey = (slide: number, z: number) => `${slide}:${z}`;

/* ---------------------------------------------------------------- lines */

function spanOf(text: string, style: RawRunStyle, x: number, extra: Partial<Span> = {}): Span {
	const script = style.baseline > 0 ? ('sup' as const) : style.baseline < 0 ? ('sub' as const) : undefined;
	const w = Math.max(1, text.length) * style.sz * 0.5;
	return {
		text,
		x0: x,
		x1: x + w,
		y: 0,
		size: style.sz,
		font: { name: style.font, bold: style.b, italic: style.i, mono: MONO.test(style.font), symbol: false },
		...(script ? { script } : {}),
		...(style.u ? { underline: true } : {}),
		...(style.lang ? { lang: style.lang } : {}),
		...extra
	};
}

/** Characters that never take a neighbour's emphasis: brackets and math symbols stay outside the markers. */
const NEVER_EMPHASISED = /[()[\]{}<>=+×÷/^|*_~#\\]/u;

interface Seg {
	text: string;
	style: RawRunStyle;
	extra: Partial<Span>;
	/** Whitespace or punctuation only: takes its emphasis from its neighbours, never its own. */
	neutral: boolean;
}

const emphOf = (s: RawRunStyle) => `${s.b ? 'b' : ''}${s.i ? 'i' : ''}${s.u ? 'u' : ''}`;

/**
 * Runs → one line of spans. `breaks`: 'hard' keeps `a:br` as a marker, 'space' turns it into a space. `heading`: emphasis
 * on every word of the line covers the whole line (the writer then drops it, a heading being emphasised already).
 *
 * Emphasis never leaves a marker that Markdown cannot open or close: a run's leading and trailing whitespace and
 * punctuation are split off ("Fixed cost—" → "Fixed cost" + "—"), and such neutral pieces, like runs of only
 * punctuation, take the emphasis of their neighbours when both sides share it (a bold "—" between bold words stays
 * inside one bold span). Otherwise punctuation keeps its own emphasis next to an emphasised word only where no letter
 * or digit touches it from the other side ("**Terminology:**", "_Fixed cost_—a"). Brackets and math symbols never take
 * it.
 */
export function lineOf(runs: readonly Run[], page: number, breaks: 'hard' | 'space', heading = false): Line | null {
	const segs: Seg[] = [];
	let last: RawRunStyle | null = null;
	// a paragraph whose every word is raised or lowered was shifted as a whole (a layout nudge): not a script
	const worded = runs.filter((r): r is Extract<Run, { kind: 'text' }> => r.kind === 'text' && /[\p{L}\p{N}]/u.test(r.text));
	const shifted = worded.length > 0 && worded.every((r) => r.style.baseline !== 0);
	const plain = (st: RawRunStyle): RawRunStyle => ({ ...st, b: false, i: false, u: false });
	for (const r of runs) {
		if (r.kind === 'break') {
			if (!last) continue;
			segs.push({ text: breaks === 'hard' ? BREAK : ' ', style: plain({ ...last, baseline: 0 }), extra: {}, neutral: breaks !== 'hard' });
			continue;
		}
		if (r.kind === 'math') {
			segs.push({ text: r.txt, style: plain({ ...r.style, baseline: 0 }), extra: { math: { md: r.md, txt: r.txt } }, neutral: false });
			last = r.style;
			continue;
		}
		const raw = r.style as RawRunStyle;
		const style = shifted ? { ...raw, baseline: 0 } : raw;
		const text = mapRunText(r.text, style.font, style.sym);
		if (!text) continue;
		const extra: Partial<Span> = r.href ? { href: r.href } : {};
		// words keep the run's emphasis; whitespace and punctuation around and between them are neutral
		for (const tok of text.split(/(\s+)/).filter(Boolean)) {
			// a word keeps the signs that belong to it: "37.5%", "90°", "x′"
			const m = /^([^\p{L}\p{N}]*)(.*?[\p{L}\p{N}][%‰°′″]?)([^\p{L}\p{N}]*)$/u.exec(tok)!;
			if (!/[\p{L}\p{N}]/u.test(tok)) {
				segs.push({ text: tok, style, extra, neutral: true });
				continue;
			}
			if (m[1]) segs.push({ text: m[1], style, extra, neutral: true });
			segs.push({ text: m[2]!, style, extra, neutral: false });
			if (m[3]) segs.push({ text: m[3], style, extra, neutral: true });
		}
		last = style;
	}
	// neutral pieces: the emphasis both neighbours share; else punctuation touching an emphasised word keeps the emphasis
	// it was written with, unless a letter or digit comes right after it (before it, for punctuation in front of the
	// word), where a closing (opening) marker would not work: "**Terminology:**", but "_Fixed cost_—a"; else none.
	// Scripts and links are kept as they are. Pieces that end up alike are one span again, so the writer sees each
	// quote mark with its neighbours (`as "x"—y` → “x”).
	const ALNUM = /[\p{L}\p{N}]/u;
	const wordSeg = (o: Seg | undefined) => (o && !o.neutral && !o.extra.math ? o : undefined);
	const pieces: Array<{ text: string; style: RawRunStyle; extra: Partial<Span>; key: string | null }> = [];
	segs.forEach((g, k) => {
		let st = g.style;
		if (g.neutral) {
			const before = segs.slice(0, k).reverse().find((o) => !o.neutral);
			const after = segs.slice(k + 1).find((o) => !o.neutral);
			const may = !NEVER_EMPHASISED.test(g.text) && g.text !== BREAK;
			const shared = before && after && emphOf(before.style) && emphOf(before.style) === emphOf(after.style) && may;
			const prev = segs[k - 1];
			const next = segs[k + 1];
			const touching = !may || /\s/u.test(g.text) ? undefined : wordSeg(prev) && !ALNUM.test(next?.text[0] ?? '') ? prev : wordSeg(next) && !ALNUM.test(prev?.text.at(-1) ?? '') ? next : undefined;
			st = shared
				? { ...g.style, b: before.style.b, i: before.style.i, u: before.style.u }
				: touching
					? { ...g.style, b: g.style.b && touching.style.b, i: g.style.i && touching.style.i, u: g.style.u && touching.style.u }
					: plain(g.style);
		}
		const key = g.text === BREAK || g.extra.math ? null : `${st.font}|${st.sz}|${Math.sign(st.baseline)}|${emphOf(st)}|${st.lang ?? ''}|${g.extra.href ?? ''}`;
		const last = pieces[pieces.length - 1];
		if (key !== null && last?.key === key) last.text += g.text;
		else pieces.push({ text: g.text, style: st, extra: g.extra, key });
	});
	const spans: Span[] = [];
	let x = 0;
	for (const p of pieces) {
		spans.push(spanOf(p.text, p.style, x, p.extra));
		x = spans[spans.length - 1]!.x1;
	}
	if (heading) {
		// a heading emphasised on every word is emphasised as a whole
		const words = spans.filter((sp) => /[\p{L}\p{N}]/u.test(sp.text) && !sp.math);
		const all = (f: (sp: Span) => boolean) => words.length > 0 && words.every(f);
		const b = all((sp) => sp.font.bold);
		const it = all((sp) => sp.font.italic);
		const u = all((sp) => !!sp.underline);
		for (const sp of spans) {
			if (b || it) sp.font = { ...sp.font, bold: sp.font.bold || b, italic: sp.font.italic || it };
			if (u) sp.underline = true;
		}
	}
	// a trailing break, or a paragraph of spaces only, says nothing
	while (spans.length && (spans[spans.length - 1]!.text === BREAK || !spans[spans.length - 1]!.text.trim())) spans.pop();
	while (spans.length && (spans[0]!.text === BREAK || !spans[0]!.text.trim())) spans.shift();
	if (!spans.some((sp) => sp.text.trim() && sp.text !== BREAK)) return null;
	return finishLine(spans, page);
}

const runsText = (runs: readonly Run[]) => runs.map((r) => (r.kind === 'text' ? r.text : r.kind === 'math' ? r.txt : ' ')).join('');

/* ---------------------------------------------------------------- lists */

const ROMAN: Array<[number, string]> = [
	[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']
];
function roman(n: number): string {
	let s = '';
	for (const [v, r] of ROMAN) while (n >= v) ((s += r), (n -= v));
	return s;
}
function alpha(n: number): string {
	let s = '';
	while (n > 0) {
		const k = (n - 1) % 26;
		s = String.fromCharCode(97 + k) + s;
		n = Math.floor((n - 1) / 26);
	}
	return s;
}

/** An auto-number marker ("1.", "a)", "(iv)") for `a:buAutoNum@type` and a counter. */
export function autoMarker(scheme: string, n: number): string {
	const m = /^(arabic|alphaLc|alphaUc|romanLc|romanUc)(Period|ParenR|ParenBoth|Plain)?/.exec(scheme);
	const kind = m?.[1] ?? 'arabic';
	const punct = m?.[2] ?? 'Period';
	let v = kind === 'arabic' ? String(n) : kind.startsWith('alpha') ? alpha(n) : roman(n);
	if (kind.endsWith('Uc')) v = v.toUpperCase();
	return punct === 'ParenR' ? `${v})` : punct === 'ParenBoth' ? `(${v})` : punct === 'Plain' ? `${v}.` : `${v}.`;
}

const TYPED_BULLET = /^\s*[-–—•▪◦●○■□➢➤►▶✓]\s+(?=\S)/u;
/**
 * Typed numbering at the start of a paragraph: "1)", "1.", "1-", "2 –", "a)", "b.", "A)", "iv)", followed by a word
 * (so "100 – 2P = 50" and "1.5 million" are not numbering).
 */
const TYPED_NUMBER = /^\s*\(?(?:\d{1,2}(?:[.)]|\s?[-–])|[a-z][.)]|[A-Z]\)|[ivx]{2,5}[.)])\s+(?=[\p{L}(“"'‘])/u;
/** Any typed list marker at the start of a line (bullet glyph or numbering): such a line is never a table row. */
const LIST_START = new RegExp(`${TYPED_BULLET.source}|${TYPED_NUMBER.source}`, 'u');
const paraStart = (p: Para) => runsText(p.runs.filter((r) => r.kind !== 'break'));

/**
 * A paragraph without a bullet whose text starts with a typed bullet ("- text", "• text") is a list item, as it
 * reads on the slide (the PDF engine reads the same glyph as a bullet); the typed glyph is dropped.
 */
function typedBullet(p: Para): Para {
	if (p.bullet.kind !== 'none') return p;
	const first = p.runs.findIndex((r) => r.kind !== 'break' && (r.kind !== 'text' || r.text.trim()));
	const r = p.runs[first];
	if (!r || r.kind !== 'text') return p;
	const text = p.runs.slice(first).map((x) => (x.kind === 'text' ? x.text : x.kind === 'math' ? x.txt : ' ')).join('');
	// typed numbering under no visible bullet (buNone, or a theme's blank bullet): a list item whose text keeps its
	// number, as the PDF engine reads the same line ("- 1\) Technology …")
	if (TYPED_NUMBER.test(text)) return { ...p, bullet: { kind: 'char' } };
	const m = TYPED_BULLET.exec(text);
	if (!m) return p;
	// strip the glyph (and the spaces after it) from the leading runs
	let left = m[0].length;
	const runs = p.runs.slice(first).map((x) => ({ ...x })) as Run[];
	for (const x of runs) {
		if (!left || x.kind !== 'text') break;
		const cut = Math.min(left, x.text.length);
		x.text = x.text.slice(cut);
		left -= cut;
	}
	return { ...p, runs: runs.filter((x) => x.kind !== 'text' || x.text), bullet: { kind: 'char' } };
}

/** A column separator typed in a paragraph: tabs, or a run of three or more spaces (columns lined up by hand). */
const SEP = /(\t[\t ]*| {3,})/;

/** A paragraph's cells when it is a row typed with tab stops (a leading separator gives an empty first cell). */
function tabCells(p: Para): Run[][] | null {
	if (!p.runs.some((r) => r.kind === 'text' && SEP.test(r.text))) return null;
	// a line that starts with a list marker ("1-", "1)", "a)", "-") is a list item, never a table row
	if (LIST_START.test(paraStart(p))) return null;
	const cells: Run[][] = [[]];
	let started = false;
	let pendingSep = false;
	for (const r of p.runs) {
		if (r.kind === 'break') continue;
		if (r.kind === 'math') {
			if (pendingSep && started) cells.push([]);
			pendingSep = false;
			cells[cells.length - 1]!.push(r);
			started = true;
			continue;
		}
		for (const part of r.text.split(SEP)) {
			if (!part) continue;
			if (SEP.test(part) && part.trim() === '' && (part.includes('\t') || part.length >= 3)) {
				// a separator before any text is the empty first cell of a header row
				if (!started) {
					started = true;
					pendingSep = true;
					continue;
				}
				pendingSep = true;
				continue;
			}
			if (!part.trim() && !started) continue;
			if (pendingSep) cells.push([]);
			pendingSep = false;
			cells[cells.length - 1]!.push({ ...r, text: part });
			started = true;
		}
	}
	while (cells.length > 1 && !cells[cells.length - 1]!.some((x) => x.kind === 'math' || (x.kind === 'text' && x.text.trim()))) cells.pop();
	// values lined up by hand are sometimes only two spaces apart ("91.55%  98.31%"): a cell of numbers splits there
	for (let k = 0; k < cells.length; k++) {
		const c = cells[k]!;
		if (c.length !== 1 || c[0]!.kind !== 'text') continue;
		const r = c[0]!;
		const parts = r.text.trim().split(/ {2,}/);
		if (parts.length > 1 && parts.every((v) => /^[$€£(+\-−]?[\d.,]+%?\)?$/u.test(v))) cells.splice(k, 1, ...parts.map((v) => [{ ...r, text: v }]));
	}
	// a row has at least two filled cells: an indented paragraph (a leading space run, then text) is not a row
	const filled = cells.filter((c) => c.some((x) => x.kind === 'math' || (x.kind === 'text' && x.text.trim()))).length;
	return cells.length >= 2 && filled >= 2 ? cells : null;
}

const blank = (p: Para) => !runsText(p.runs).trim();

/**
 * Paragraphs typed as a table with tab stops ("State⇥Probability⇥Return", one row per paragraph, blank spacer
 * paragraphs between rows allowed): two or more rows with the same number of cells (≥ 2) become a table, the first row
 * its header (a header one cell short gets an empty first cell). The PDF engine sees the same text aligned in columns
 * and builds the same table. A lone tab-separated line keeps its pieces apart (a space between them).
 */
function tabTable(paras: readonly Para[], start: number, page: number): { block: Block; end: number } | null {
	const first = tabCells(paras[start]!);
	if (!first) return null;
	const rows = [first];
	let end = start + 1;
	let n = 0;
	for (let k = start + 1; k < paras.length; k++) {
		if (blank(paras[k]!)) continue;
		const c = tabCells(paras[k]!);
		if (!c) break;
		if (!n) n = c.length;
		if (c.length !== n) break;
		rows.push(c);
		end = k + 1;
	}
	if (rows.length < 2) return null;
	if (rows[0]!.length === n - 1) rows[0] = [[], ...rows[0]!];
	if (rows[0]!.length !== n) return null;
	// a row right under the table with a label and one or two cells fewer (a total row that leaves the last columns
	// empty) belongs to it when its cells are values like the table's own
	const numeric = (cells: Run[][]) => cells.slice(1).every((c) => /^[\s$€£(+\-−.,%\d)]*\d[\s$€£(+\-−.,%\d)]*$/u.test(runsText(c)));
	for (let k = end; k < paras.length; k++) {
		if (blank(paras[k]!)) continue;
		const c = tabCells(paras[k]!);
		if (c && c.length < n && c.length >= Math.max(2, n - 2) && numeric(c) && rows.slice(1).every(numeric)) {
			rows.push([...c, ...Array.from({ length: n - c.length }, () => [] as Run[])]);
			end = k + 1;
		}
		break;
	}
	const cells = rows.map((r) => r.map((runs) => (runs.length ? [lineOf(runs, page, 'space')].filter((l): l is Line => !!l) : [])));
	return { block: { kind: 'table', table: { box: { x0: 0, y0: 0, x1: 0, y1: 0 }, cells, ruled: false }, page }, end };
}

/** Paragraphs → paragraph / list-item blocks: bullet levels from `lvl`, auto-numbering counted per level. */
/** A join of two lines that one sentence was broken across: slide and the words on each side. */
export interface LineJoin {
	slide: number;
	before: string;
	after: string;
}

/** Words a sentence cannot end on. */
const OPEN_END = new Set(['a', 'an', 'the', 'is', 'are', 'was', 'were', 'be', 'been', 'of', 'to', 'and', 'or', 'but', 'nor', 'for', 'in', 'on', 'at', 'by', 'with', 'from', 'as', 'than', 'that', 'which', 'whose', 'into', 'onto', 'its', 'their', 'our', 'your', 'his', 'her', 'this', 'these', 'those', 'not', 'if', 'when', 'while', 'because', 'very', 'more', 'most', 'less']);
const ENDS_SENTENCE = /[.!?:;…]["'”’)\]]*\s*$/u;

/**
 * Does a sentence run on from line `a` into line `b` (two paragraphs of one text box, or the two sides of a line
 * break)? Only when `a` does not end a sentence and shows it: an open bracket left unclosed, a last word a sentence
 * cannot end on, or a next line starting in lower case. Never into a line with its own bullet or number, never for tab
 * rows, never after a short label line (one or two words).
 */
export function runsOn(a: string, b: string, bHasBullet: boolean): boolean {
	const x = a.trim();
	const y = b.trim();
	if (!x || !y || bHasBullet || ENDS_SENTENCE.test(x)) return false;
	if (SEP.test(a) || SEP.test(b) || LIST_START.test(y) || /^(?:https?:\/\/|www\.)/i.test(y)) return false;
	const unclosed = (x.match(/\(/g) ?? []).length > (x.match(/\)/g) ?? []).length;
	// the last word in lower case as written ("a", not the name "A"), ending the line
	const lastWord = /(\p{L}+)$/u.exec(x)?.[1] ?? '';
	const openEnd = OPEN_END.has(lastWord) && lastWord === lastWord.toLowerCase();
	// a next line starting with a lower-case word (not a variable such as "p_1" or "r")
	const lower = /^\p{Ll}{2,}(?=[\s,;:.!?)]|$)/u.test(y);
	const words = x.split(/\s+/).length;
	if (words <= 2 && !unclosed && !openEnd) return false;
	// a calculation ("… = 10 units") ends a step without a full stop: a lower-case start alone does not continue it
	if (/=/.test(x) && !unclosed && !openEnd) return false;
	return unclosed || openEnd || lower;
}

const shortText = (t: string, end: boolean) => {
	const w = t.trim().split(/\s+/);
	return (end ? w.slice(-4) : w.slice(0, 4)).join(' ');
};

type TextRun = Extract<Run, { kind: 'text' }>;

/**
 * `left`, one space, `right`. The whitespace around the join is dropped: slides often pad broken lines with spaces,
 * and padding plus the joining space would read as a tab-stop gap and stop the next join.
 */
function joinRuns(left: readonly Run[], right: readonly Run[]): Run[] {
	const l = left.slice();
	for (let i = l.length - 1; i >= 0; i--) {
		const r = l[i]!;
		if (r.kind !== 'text') break;
		l[i] = { ...r, text: r.text.trimEnd() };
		if ((l[i] as TextRun).text) break;
	}
	const rr = right.slice();
	for (let i = 0; i < rr.length; i++) {
		const r = rr[i]!;
		if (r.kind !== 'text') break;
		rr[i] = { ...r, text: r.text.trimStart() };
		if ((rr[i] as TextRun).text) break;
	}
	const style = (l.findLast((x) => x.kind === 'text') as TextRun | undefined)?.style ?? { b: false, i: false, u: false, sz: 18, baseline: 0, font: '' };
	return [...l, { kind: 'text', text: ' ', style }, ...rr];
}

/** Join the paragraphs of a text box (and the lines around its line breaks) that one sentence was broken across. */
function joinBrokenLines(paras: readonly Para[], page: number, joins?: LineJoin[]): Para[] {
	const out: Para[] = [];
	for (const p0 of paras) {
		// line breaks inside the paragraph
		const parts: Run[][] = [[]];
		for (const r of p0.runs) {
			if (r.kind === 'break') parts.push([]);
			else parts[parts.length - 1]!.push(r);
		}
		let runs: Run[] = parts[0]!;
		for (const next of parts.slice(1)) {
			const curText = runsText(runs.slice(runs.map((x) => x.kind).lastIndexOf('break') + 1));
			const nextText = runsText(next);
			if (runsOn(curText, nextText, false)) {
				joins?.push({ slide: page, before: shortText(curText, true), after: shortText(nextText, false) });
				runs = joinRuns(runs, next);
			} else runs = [...runs, { kind: 'break' }, ...next];
		}
		const p = { ...p0, runs };
		// the next paragraph of the same box
		const prev = out[out.length - 1];
		const visibleBullet = p.bullet.kind !== 'none';
		if (prev && runsText(prev.runs).trim() && runsOn(runsText(prev.runs.slice(prev.runs.map((x) => x.kind).lastIndexOf('break') + 1)), runsText(p.runs), visibleBullet)) {
			joins?.push({ slide: page, before: shortText(runsText(prev.runs), true), after: shortText(runsText(p.runs), false) });
			out[out.length - 1] = { ...prev, runs: joinRuns(prev.runs, p.runs) };
			continue;
		}
		out.push(p);
	}
	return out;
}

export function paraBlocks(paras0: readonly Para[], page: number, joins?: LineJoin[]): Block[] {
	const paras = joinBrokenLines(paras0, page, joins);
	const out: Block[] = [];
	const counters: Array<{ scheme: string; n: number } | undefined> = [];
	type Item = Extract<Block, { kind: 'item' }>;
	let run: Array<{ b: Item; lvl: number }> = [];
	const flush = () => {
		if (!run.length) return;
		// depths relative to the shallowest item of the list, never jumping more than one level deeper
		const min = Math.min(...run.map((r) => r.lvl));
		let prev = -1;
		for (const r of run) {
			const d = Math.min(r.lvl - min, prev + 1);
			r.b.depth = Math.max(0, d);
			prev = r.b.depth;
		}
		run = [];
	};
	// typed numbering in a series ("1)" … "2)"): each number takes the level of the one before it in the same style
	const series = new Map<string, { n: number; lvl: number }>();
	for (let i = 0; i < paras.length; i++) {
		const tab = tabTable(paras, i, page);
		if (tab) {
			flush();
			out.push(tab.block);
			counters.length = 0;
			i = tab.end - 1;
			continue;
		}
		let p = typedBullet(paras[i]!);
		const num = TYPED_NUMBER.exec(runsText(p.runs.filter((r) => r.kind !== 'break')));
		if (num) {
			const m = /^\s*\(?(\d{1,2}|[a-zA-Z])(\s?[.)\-–])/u.exec(num[0]);
			if (m) {
				const n = /\d/.test(m[1]!) ? Number(m[1]) : m[1]!.toLowerCase().charCodeAt(0) - 96;
				const key = `${/\d/.test(m[1]!) ? '9' : 'a'}${m[2]!.trim()}`;
				const prev = series.get(key);
				if (prev && n === prev.n + 1 && p.lvl !== prev.lvl) p = { ...p, lvl: prev.lvl };
				series.set(key, { n, lvl: p.lvl });
			}
		}
		const line = lineOf(p.runs, page, 'hard');
		if (!line) continue;
		if (p.bullet.kind === 'none') {
			flush();
			out.push({ kind: 'para', lines: [line], page, region: 0 });
			counters.length = Math.min(counters.length, p.lvl);
			continue;
		}
		counters.length = Math.min(counters.length, p.lvl + 1);
		let ordered: string | null = null;
		if (p.bullet.kind === 'auto') {
			const scheme = p.bullet.scheme ?? 'arabicPeriod';
			const c = counters[p.lvl];
			const n = c && c.scheme === scheme ? c.n + 1 : (p.bullet.startAt ?? 1);
			counters[p.lvl] = { scheme, n };
			ordered = autoMarker(scheme, n);
		} else counters[p.lvl] = undefined;
		const b: Item = { kind: 'item', ordered, depth: 0, markerX: 0, textX: 0, lines: [line], page, region: 0 };
		out.push(b);
		run.push({ b, lvl: p.lvl });
	}
	flush();
	return out;
}

/* ---------------------------------------------------------------- order */

interface Placed {
	box: Box;
	z: number;
}

/**
 * Recursive XY cut: split at the widest empty band, across (rows, top to bottom) or down (columns, left to right),
 * then recurse; inside a block with no cut, by position. So a column of boxes next to another is read box by box.
 */
export function readingOrder<T extends Placed>(items: readonly T[], tol = 3): T[] {
	if (items.length <= 1) return items.slice();
	const cut = (axis: 'y' | 'x'): { groups: T[][]; gap: number } => {
		const a0 = axis === 'y' ? 'y0' : 'x0';
		const a1 = axis === 'y' ? 'y1' : 'x1';
		const sorted = items.slice().sort((p, q) => p.box[a0] - q.box[a0] || p.z - q.z);
		const groups: T[][] = [];
		let end = -Infinity;
		let gap = Infinity;
		for (const it of sorted) {
			if (!groups.length || it.box[a0] >= end - tol) {
				if (groups.length) gap = Math.min(gap, it.box[a0] - end);
				groups.push([it]);
				end = it.box[a1];
			} else {
				groups[groups.length - 1]!.push(it);
				end = Math.max(end, it.box[a1]);
			}
		}
		return { groups, gap: groups.length > 1 ? gap : -Infinity };
	};
	const rows = cut('y');
	const cols = cut('x');
	const best = rows.groups.length > 1 && (cols.groups.length < 2 || rows.gap >= cols.gap) ? rows : cols.groups.length > 1 ? cols : null;
	if (best) return best.groups.flatMap((g) => readingOrder(g, tol));
	return items.slice().sort((p, q) => p.box.y0 - q.box.y0 || p.box.x0 - q.box.x0 || p.z - q.z);
}

/* ---------------------------------------------------------------- slides */

const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;
const visible = (b: Box, W: number, H: number) => b.x1 > 0 && b.y1 > 0 && b.x0 < W && b.y0 < H;

/** Character-weighted dominant font size of a shape's text. */
function shapeSize(paras: readonly Para[]): number {
	const votes = new Map<number, number>();
	for (const p of paras)
		for (const r of p.runs)
			if (r.kind === 'text' && r.style.baseline === 0) votes.set(r.style.sz, (votes.get(r.style.sz) ?? 0) + r.text.replace(/\s+/g, '').length);
	let best = 0;
	let size = 0;
	for (const [k, v] of votes) if (v > best) ((best = v), (size = k));
	return size;
}

const hasText = (paras: readonly Para[]) => paras.some((p) => runsText(p.runs).trim());

export interface SlideBuild {
	blocks: Block[];
	/** Figures in reading order: picture key → figure id (for image files). */
	figures: Array<{ id: string; key: string }>;
	/** True when the slide's title became a heading. */
	titled: boolean;
}

export interface BuildOptions {
	width: number;
	height: number;
	/** The deck title (`#`) is still to be given. */
	deckTitle: boolean;
	pictures: ReadonlyMap<string, PictureResult>;
	/** Collects the sentence joins made (report). */
	joins?: LineJoin[];
	/** Collects the drawings whose labels were gathered (report). */
	diagrams?: DiagramReport[];
}

/** Shapes that carry content, in reading order (dropped placeholders, empty text, off-slide shapes left out). */
export function contentShapes(slide: Slide, W: number, H: number): Shape[] {
	let keep = slide.shapes.filter((s) => {
		if ('ph' in s && s.ph && PLACEHOLDERS_DROPPED.has(s.ph.type)) return false;
		if (!visible(s.box, W, H) && s.box.x1 - s.box.x0 > 0) return false;
		if (s.kind === 'text') return hasText(s.paras);
		if (s.kind === 'table') return s.rows.some((r) => r.some((c) => hasText(c.paras)));
		if (s.kind === 'diagram') return s.items.length > 0;
		if (s.kind === 'line') return false;
		return true;
	});
	// a chart drawn with text boxes (many boxes holding the same lone symbol, "+" or "•", as data points): one chart
	const lone = (s: Shape) => (s.kind === 'text' && !s.ph ? runsText(s.paras.flatMap((p) => p.runs)).trim() : '');
	const marks = new Map<string, Shape[]>();
	for (const s of keep) {
		const t = lone(s);
		if ([...t].length === 1 && !/[\p{L}\p{N}]/u.test(t)) (marks.get(t) ?? marks.set(t, []).get(t)!).push(s);
	}
	for (const group of marks.values()) {
		if (group.length < 8) continue;
		const box = group.reduce((b, s) => ({ x0: Math.min(b.x0, s.box.x0), y0: Math.min(b.y0, s.box.y0), x1: Math.max(b.x1, s.box.x1), y1: Math.max(b.y1, s.box.y1) }), { ...group[0]!.box });
		const first = keep.indexOf(group[0]!);
		keep = keep.filter((s) => !group.includes(s));
		// drawn inside one group: the chart keeps it, so the group's axis titles and notes become its labels
		const g = group[0]!.group;
		const inGroup = g !== undefined && group.every((s) => s.group === g);
		keep.splice(Math.min(first, keep.length), 0, { kind: 'chart', box, title: '', z: group[0]!.z, ...(inGroup ? { group: g } : {}) });
	}
	const title = keep.find((s) => s.kind === 'text' && isTitle(s.ph));
	const rest = readingOrder(keep.filter((s) => s !== title));
	return title ? [title, ...rest] : rest;
}

function tableBlock(rows: readonly (readonly Cell[])[], box: Box, page: number): Block | null {
	const cols = Math.max(...rows.map((r) => r.length));
	if (!cols) return null;
	const cells: Line[][][] = rows.map((r) => {
		const out: Line[][] = r.map((c) => (c.merged ? [] : c.paras.map((p) => lineOf(p.runs, page, 'space')).filter((l): l is Line => !!l)));
		while (out.length < cols) out.push([]);
		return out;
	});
	if (!cells.some((r) => r.some((c) => c.length))) return null;
	const table: Table = { box: { ...box }, cells, ruled: true };
	return { kind: 'table', table, page };
}

const escNote = (s: string) => s.replace(/([\\*_`[\]])/g, '\\$1');

/** Build one slide's blocks. */
export function buildSlide(slide: Slide, o: BuildOptions): SlideBuild {
	const page = slide.num;
	const shapes = contentShapes(slide, o.width, o.height);
	const blocks: Block[] = [];
	const figures: SlideBuild['figures'] = [];
	let titled = false;
	let deckTitle = o.deckTitle;
	// a slide without a title placeholder: a short line at the top, clearly bigger than the rest, is its title
	let pseudo: Shape | undefined;
	if (!shapes.some((s) => s.kind === 'text' && isTitle(s.ph))) {
		const first = shapes[0];
		if (first?.kind === 'text' && first.paras.filter((p) => runsText(p.runs).trim()).length === 1) {
			const p = first.paras.find((q) => runsText(q.runs).trim())!;
			const size = shapeSize(first.paras);
			const others = shapes.filter((s) => s !== first && s.kind === 'text').map((s) => shapeSize((s as Extract<Shape, { kind: 'text' }>).paras));
			const text = runsText(p.runs).trim();
			if (p.bullet.kind === 'none' && first.box.y0 < o.height * 0.25 && words(text) <= 12 && text.length <= 100 && others.length && size >= 1.2 * Math.max(...others)) pseudo = first;
		}
	}
	const emit = (s: Shape): void => {
		if (s.kind === 'text') {
			if (isTitle(s.ph) || s === pseudo) {
				// the title's paragraphs, up to one clearly smaller than the first (a line under the title typed into the
				// same box, "Chapters 6, 7"): that one and the rest follow the heading as paragraphs
				const ps = s.paras.filter((p) => runsText(p.runs).trim());
				const size0 = shapeSize(ps.slice(0, 1));
				// D14: the deck title is the title slide's first title paragraph; a second line there is a paragraph
				let cut = deckTitle ? 1 : ps.findIndex((p, i) => i > 0 && size0 > 0 && shapeSize([p]) > 0 && shapeSize([p]) < 0.85 * size0);
				if (cut < 0) cut = ps.length;
				let runs: Run[] = [];
				for (const p of ps.slice(0, cut)) {
					if (runs.length) runs.push({ kind: 'break' });
					runs.push(...p.runs);
				}
				// … and its first line: a second line typed after a line break is a paragraph too
				let after: Run[] = [];
				const br = deckTitle ? runs.findIndex((r, k) => r.kind === 'break' && runs.slice(k + 1).some((x) => x.kind !== 'break' && (x.kind !== 'text' || x.text.trim()))) : -1;
				if (br > 0 && runs.slice(0, br).some((x) => x.kind !== 'break' && (x.kind !== 'text' || x.text.trim()))) {
					after = runs.slice(br + 1);
					runs = runs.slice(0, br);
				}
				const line = lineOf(runs, page, 'space', true);
				if (!line) return;
				blocks.push({ kind: 'heading', level: deckTitle ? 1 : 2, lines: [line], page });
				const rest = after.length ? lineOf(after, page, 'hard') : null;
				if (rest) blocks.push({ kind: 'para', lines: [rest], page, region: 0 });
				for (const p of ps.slice(cut)) {
					const l = lineOf(p.runs, page, 'hard');
					if (l) blocks.push({ kind: 'para', lines: [l], page, region: 0 });
				}
				deckTitle = false;
				titled = true;
				return;
			}
			if (s.ph?.type === 'subTitle' && titled && blocks.length === 1 && blocks[0]!.kind === 'heading' && (blocks[0] as { level: number }).level === 2) {
				// D14: a real subtitle (short, one paragraph, not a sentence) under a slide title; never on the deck-title slide
				const ps = s.paras.filter((p) => runsText(p.runs).trim());
				const text = ps.length === 1 ? runsText(ps[0]!.runs).trim() : '';
				const line = ps.length === 1 ? lineOf(ps[0]!.runs, page, 'space', true) : null;
				if (line && words(text) <= 12 && !/[.:;,!?]$/.test(text) && !/^\p{Ll}/u.test(text)) {
					blocks.push({ kind: 'heading', level: 3, lines: [line], page });
					return;
				}
			}
			blocks.push(...paraBlocks(s.paras, page, o.joins));
			return;
		}
		if (s.kind === 'table') {
			const t = tableBlock(s.rows, s.box, page);
			if (t) blocks.push(t);
			return;
		}
		if (s.kind === 'chart') {
			blocks.push({ kind: 'note', text: s.title ? `Chart: ${escNote(s.title)}` : 'Chart', page });
			return;
		}
		if (s.kind === 'diagram') {
			for (const it of s.items) {
				const line = lineOf(it.text, page, 'space');
				if (line) blocks.push({ kind: 'item', ordered: null, depth: it.depth, markerX: 0, textX: 0, lines: [line], page, region: 0 });
			}
			return;
		}
		// pictures
		const key = pictureKey(page, s.z);
		const r = o.pictures.get(key);
		if (r?.kind === 'skip') return;
		if (r?.kind === 'blocks') {
			blocks.push(...r.blocks);
			return;
		}
		if (r?.kind === 'chart') {
			blocks.push({ kind: 'note', text: 'Chart', page });
			return;
		}
		if (r?.kind === 'equation') {
			const span: Span = { text: '[Equation]', x0: 0, x1: 10, y: 0, size: 18, font: { name: 'Cambria Math', bold: false, italic: false, mono: false, symbol: false }, math: { md: '*[Equation]*', txt: '[Equation]', id: r.id } };
			blocks.push({ kind: 'para', lines: [finishLine([span], page)], page, region: 0 });
			return;
		}
		const id = `pptx:${key}`;
		blocks.push(r?.kind === 'unread' ? { kind: 'figure', page, id, label: 'picture of text, not read' } : { kind: 'figure', page, id });
		figures.push({ id, key });
	};
	const diagrams = findDiagrams(slide, shapes, o);
	const memberOf = new Map<Shape, Diagram>();
	for (const d of diagrams) for (const m of [...(d.canvas ? [d.canvas] : []), ...d.members]) memberOf.set(m, d);
	const done = new Set<Diagram>();
	for (const s of shapes) {
		const d = memberOf.get(s);
		if (!d) {
			emit(s);
			continue;
		}
		if (done.has(d)) continue;
		done.add(d);
		// a drawing and its labels: the picture (or *[Figure]* for a drawing of lines), then one line of its labels
		if (d.canvas) emit(d.canvas);
		else blocks.push({ kind: 'figure', page });
		const { line, kept, dropped } = labelLine(d.labels, page, o.pictures);
		if (line) blocks.push({ kind: 'para', lines: [line], page, region: 0 });
		o.diagrams?.push({ slide: page, kind: d.kind, labels: kept, dropped });
	}
	return { blocks, figures, titled };
}

/* ---------------------------------------------------------------- drawings and their labels */

export interface DiagramReport {
	slide: number;
	kind: 'lines' | 'picture' | 'chart';
	labels: string[];
	dropped: number;
}

interface Diagram {
	kind: DiagramReport['kind'];
	/** The picture or chart under the labels; none for a drawing of lines. */
	canvas?: Shape;
	/** Shapes taken out of the flow: the labels and the drawing's small pictures. */
	members: Shape[];
	labels: Shape[];
}

const areaOf = (b: Box) => Math.max(0, b.x1 - b.x0) * Math.max(0, b.y1 - b.y0);
const centre = (b: Box) => ({ x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 });
const inside = (p: { x: number; y: number }, b: Box) => p.x >= b.x0 && p.x <= b.x1 && p.y >= b.y0 && p.y <= b.y1;
const near = (a: Box, b: Box, m: number) => a.x0 <= b.x1 + m && b.x0 <= a.x1 + m && a.y0 <= b.y1 + m && b.y0 <= a.y1 + m;
const union = (a: Box, b: Box): Box => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) });
/** The area a drawing covers, with a margin for labels set just outside it (axis titles, tick labels). */
const widen = (b: Box) => {
	const mx = Math.max(12, 0.15 * (b.x1 - b.x0));
	const my = Math.max(12, 0.15 * (b.y1 - b.y0));
	return { x0: b.x0 - mx, y0: b.y0 - my, x1: b.x1 + mx, y1: b.y1 + my };
};

/** A label: a short text box that is not a placeholder (never titles, bodies, real paragraphs). */
function isLabelText(s: Shape): boolean {
	if (s.kind !== 'text' || s.ph) return false;
	const t = runsText(s.paras.flatMap((p) => p.runs)).replace(/\s+/g, ' ').trim();
	const n = t ? t.split(' ').length : 0;
	return n > 0 && n <= 8 && t.length <= 60 && !(/[.!?]$/.test(t) && n >= 5);
}
/** A small picture (an equation preview, an icon): part of a drawing when it sits inside one. */
const isSmallPicture = (s: Shape, W: number, H: number) => s.kind === 'picture' && areaOf(s.box) < 0.06 * W * H;

/**
 * Drawings made of shapes: two or more lines, connectors or arrows near one another (a timeline, a chart drawn by hand),
 * a group holding a line or a picture, or a picture / chart with text boxes on top (or in its group). Their labels (short text boxes and
 * small pictures inside the drawing's area, or inside its group) leave the flow and become one line under the drawing.
 * Placeholders, real paragraphs and pictures outside the area (a formula under the drawing) are never taken.
 */
function findDiagrams(slide: Slide, shapes: readonly Shape[], o: BuildOptions): Diagram[] {
	const W = o.width;
	const H = o.height;
	const out: Diagram[] = [];
	const taken = new Set<Shape>();
	const lines = slide.shapes.filter((s) => s.kind === 'line' && visible(s.box, W, H));
	// drawing elements: each line, and each group's own drawing (its lines and pictures)
	type El = { box: Box; lines: number; group?: number };
	const els: El[] = lines.filter((l) => l.group === undefined).map((l) => ({ box: l.box, lines: 1 }));
	const groups = new Set(slide.shapes.map((s) => s.group).filter((g): g is number => g !== undefined));
	for (const g of groups) {
		const drawn = slide.shapes.filter((s) => s.group === g && (s.kind === 'line' || s.kind === 'picture' || s.kind === 'chart'));
		if (!drawn.length) continue;
		els.push({ box: drawn.map((s) => s.box).reduce(union), lines: drawn.filter((s) => s.kind === 'line').length, group: g });
	}
	// clusters of elements that touch (within 20 pt)
	const clusters: El[][] = [];
	for (const e of els) {
		const hit = clusters.filter((c) => c.some((x) => near(x.box, e.box, 20)));
		const merged = [e, ...hit.flat()];
		for (const h of hit) clusters.splice(clusters.indexOf(h), 1);
		clusters.push(merged);
	}
	for (const c of clusters) {
		const nLines = c.reduce((n, e) => n + e.lines, 0);
		const inGroups = new Set(c.map((e) => e.group).filter((g) => g !== undefined));
		if (nLines < 2 && !inGroups.size) continue;
		const area = widen(c.map((e) => e.box).reduce(union));
		const members = shapes.filter((s) => !taken.has(s) && ((s.group !== undefined && inGroups.has(s.group)) || inside(centre(s.box), area)) && (isLabelText(s) || isSmallPicture(s, W, H)));
		if (!members.length) continue;
		const canvas = shapes.find((s) => !taken.has(s) && !members.includes(s) && (s.kind === 'picture' || s.kind === 'chart') && !isSmallPicture(s, W, H) && inside(centre(s.box), area));
		for (const m of members) taken.add(m);
		if (canvas) taken.add(canvas);
		out.push({ kind: canvas ? (canvas.kind === 'chart' ? 'chart' : 'picture') : 'lines', ...(canvas ? { canvas } : {}), members, labels: members });
	}
	// text boxes on top of a picture or chart
	for (const p of shapes) {
		if (taken.has(p) || (p.kind !== 'picture' && p.kind !== 'chart') || isSmallPicture(p, W, H) || (p.kind === 'picture' && p.ole)) continue;
		const members = shapes.filter((s) => s !== p && !taken.has(s) && isLabelText(s) && (inside(centre(s.box), p.box) || (p.group !== undefined && s.group === p.group)));
		if (!members.length) continue;
		for (const m of members) taken.add(m);
		taken.add(p);
		out.push({ kind: p.kind === 'chart' ? 'chart' : 'picture', canvas: p, members, labels: members });
	}
	return out;
}

/** A tick label: a bare number or percentage, or a single letter or symbol. */
const isTick = (t: string) => /^[\s$€£(+\-−]*[\d.,]+\s*%?\)?$/u.test(t) || [...t.replace(/\s+/g, '')].length <= 1;

/** The labels of a drawing in reading order as one line, " · " between them; ticks are left out. */
function labelLine(labels: readonly Shape[], page: number, pictures: ReadonlyMap<string, PictureResult>): { line: Line | null; kept: string[]; dropped: number } {
	const spans: Span[] = [];
	const kept: string[] = [];
	let dropped = 0;
	for (const s of readingOrder(labels)) {
		let line: Line | null = null;
		if (s.kind === 'text') {
			const runs: Run[] = [];
			for (const p of s.paras) {
				if (!runsText(p.runs).trim()) continue;
				if (runs.length) runs.push({ kind: 'text', text: ' ', style: { b: false, i: false, u: false, sz: 18, baseline: 0, font: '' } });
				runs.push(...p.runs.filter((r) => r.kind !== 'break'));
			}
			line = lineOf(runs, page, 'space');
		} else {
			const r = pictures.get(pictureKey(page, s.z));
			const first = r?.kind === 'blocks' ? r.blocks.find((b) => 'lines' in b) : undefined;
			line = first && 'lines' in first ? first.lines[0]! : null;
		}
		if (!line) continue;
		const plain = line.spans.map((sp) => sp.math?.txt ?? sp.text).join('').replace(/\s+/g, ' ').trim();
		if (!plain || isTick(plain)) {
			dropped++;
			continue;
		}
		// a label repeated on the drawing (the same axis title on two charts) is said once
		if (kept.includes(plain)) continue;
		if (spans.length) spans.push({ ...spans[spans.length - 1]!, text: ' · ', script: undefined, math: undefined, underline: undefined, href: undefined, font: { ...spans[spans.length - 1]!.font, bold: false, italic: false } });
		spans.push(...line.spans);
		kept.push(plain);
	}
	return { line: spans.length ? finishLine(spans, page) : null, kept, dropped };
}

/** Speaker notes → blocks (paragraphs and list items; the slide number and slide image are not notes). */
export function notesBlocks(paras: readonly Para[], page: number, joins?: LineJoin[]): Block[] {
	const blocks = paraBlocks(paras, page, joins);
	// a notes page whose only text is the slide number says nothing
	const text = blocks.map((b) => ('lines' in b ? b.lines.map((l) => l.spans.map((s) => s.text).join('')).join(' ') : '')).join(' ').trim();
	return /^\d{0,4}$/.test(text) ? [] : blocks;
}
