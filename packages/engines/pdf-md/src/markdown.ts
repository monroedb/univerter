/**
 * Blocks → Markdown or plain text. Inline text is built from spans: gap-based spaces, `<sup>` for superscripts,
 * hyphenated line breaks joined (real compounds such as "well-known" keep their hyphen), quotes made consistent,
 * Markdown syntax characters escaped.
 */
import { blockText, type Block, type TextBlock } from './blocks.ts';
import { paragraphFrench } from './lang.ts';
import type { Table } from './tables.ts';
import type { Line, Span } from './lines.ts';
import { unifyQuotes } from './text.ts';
import type { RenderOptions } from './types.ts';

/** Words that form real hyphenated compounds when they end a line with "-" (keep the hyphen). */
const COMPOUND_HEADS = new Set([
	'well', 'self', 'all', 'cross', 'half', 'long', 'short', 'full', 'part', 'risk', 'time', 'tax', 'year', 'one', 'two',
	'three', 'four', 'five', 'first', 'second', 'third', 'low', 'high', 'mid', 'non', 'state', 'end', 'real', 'market',
	'world', 'right', 'left', 'old', 'new', 'zero', 'after', 'pre', 'post', 'co', 'ex', 'semi', 'multi', 'anti', 'so',
	'up', 'top', 'off', 'on', 'in', 'out', 'over', 'under', 'free', 'like', 'large', 'small', 'case', 'user', 'data'
]);
/** Fragments that are suffixes, so "high-" + "est" is one word. */
const SUFFIXES = /^(est|er|ers|ly|ing|ings|ed|ness|ment|ments|tion|tions|sion|sions|able|ible|al|ally|ity|ities|ous|ive|ise|ize|ised|ized|ist|ists|ism|ic|ical|ful|less|ward|wards|en|ens|y|ie|ies|s|es|ance|ence|ant|ent|ure|ures|age|ages)\b/;

export interface InlineOpts {
	md: boolean;
	curly: boolean;
	/** Headings: emphasis that covers the whole text is dropped (a heading is already emphasised). */
	heading?: boolean;
	/** Line is (mostly) monospace already rendered as a code block: no inline code marks. */
	noCode?: boolean;
	/** GFM: footnote references as `[^label]`. */
	footnotes?: boolean;
	/** French text: the space before `? ! : ;` is kept (D17). */
	french?: boolean;
	/** Unread equations rendered as images (iteration 4): equation id → path. */
	equationImages?: ReadonlyMap<string, string>;
}

function escapeInline(s: string): string {
	return s
		.replace(/\\/g, '\\\\')
		.replace(/([*_`])/g, '\\$1')
		.replace(/<(?=[A-Za-z/!?])/g, '\\<')
		.replace(/\[(?=[^\]]*\]\()/g, '\\[');
}

/** Escape what would turn a paragraph's start into other Markdown syntax. */
function escapeLineStart(s: string): string {
	return s
		.replace(/^(\s*)([#>+|])/, '$1\\$2')
		.replace(/^(\s*)([-*])(?=\s|$)/, '$1\\$2')
		.replace(/^(\s*\d{1,9})([.)])(?=\s|$)/, '$1\\$2');
}

/**
 * Typographic tidy for prose: the decks type French-style spaces before "?" ":" ";" "!" and inside brackets
 * ("What is Baking ?", "( Bread Flour )"). These are real space glyphs in the PDF, so this is an output tidy, not a
 * gap decision. Guarded: never touches numbers (".25", "3 : 1"), code, URLs or a space that separates two symbols.
 */
export function tidySpacing(s: string, french = false): string {
	// before ? ! : ; only ordinary spaces (U+0020) go, and only outside French text: French typesetting puts a space
	// there, often a no-break space (U+00A0, U+202F), which is never removed
	if (!french)
		s = s
			.replace(/([\p{L}\p{N})\]%*_>’”"]) +([?!;])(?=[\s*_<"”’)]|$)/gu, '$1$2')
			.replace(/([\p{L})\]%*_>’”"]) +:(?=[\s*_<"”’]|$)/gu, '$1:');
	return s
		.replace(/([\p{L})\]%*_>’”"])[ \u00a0]+([,.])(?=\s|$)/gu, '$1$2')
		.replace(/([\p{L})\]%])[ \u00a0]+,(?=\p{L})/gu, '$1, ')
		.replace(/(^|[\s(\[])\([ \u00a0]+(?=[\p{L}\p{N}$])/gu, '$1(')
		.replace(/([\p{L}\p{N}%.?!*_])[ \u00a0]+\)(?=[\s.,;:!?*_<)=]|$)/gu, '$1)');
}

/** Inline style of a span: bold, italic, underline, code, link target. */
interface Style {
	b: boolean;
	i: boolean;
	u: boolean;
	code: boolean;
	href: string;
}

interface Atom {
	text: string;
	style: Style;
	script?: 'sup' | 'sub';
	/** pre-rendered Markdown (a rebuilt equation) */
	raw?: string;
}

const NO_STYLE: Style = { b: false, i: false, u: false, code: false, href: '' };
const sameStyle = (a: Style, b: Style) => a.b === b.b && a.i === b.i && a.u === b.u && a.code === b.code && a.href === b.href;

function spanStyle(sp: Span, l: Line, o: InlineOpts): Style {
	if (!o.md) return NO_STYLE;
	return {
		b: sp.font.bold,
		i: sp.font.italic,
		u: !!sp.underline && !sp.href,
		code: sp.font.mono && !o.noCode && l.mono < 0.8,
		href: sp.href ?? ''
	};
}

/** Atoms of one line: span texts with the gap-based spaces between them. */
function lineAtoms(l: Line, o: InlineOpts): Atom[] {
	const out: Atom[] = [];
	for (const sp of l.spans) {
		const t = unifyQuotes(sp.text.replace(/[^\S\u00a0\u202f]+/g, ' '), o.curly);
		const style = spanStyle(sp, l, o);
		const prev = out[out.length - 1];
		if (sp.footnote) {
			const mark = sp.text.trim();
			out.push({ text: mark, style: NO_STYLE, raw: o.md && o.footnotes ? `[^${sp.footnote}]` : o.md ? `<sup>${escapeInline(mark)}</sup>` : `^${mark}` });
			continue;
		}
		if (sp.math) {
			if (prev && !/ $/.test(prev.text) && (sp.spaceBefore || /[=+−×]$/.test(prev.text.trim()))) out.push({ text: ' ', style: NO_STYLE });
			const img = o.md && sp.math.id ? o.equationImages?.get(sp.math.id) : undefined;
			const n = img ? /equation-(\d+)/.exec(img)?.[1] : undefined;
			out.push({ text: sp.math.txt, style: NO_STYLE, raw: img ? `![Equation ${n ?? ''}](${img})`.replace(' ]', ']') : o.md ? sp.math.md : sp.math.txt });
			continue;
		}
		if (sp.spaceBefore && prev && !/ $/.test(prev.text) && !t.startsWith(' ')) out.push({ text: ' ', style: NO_STYLE });
		if (sp.script && t.trim()) {
			if (/^ /.test(t) && prev && !/ $/.test(prev.text)) out.push({ text: ' ', style: NO_STYLE });
			out.push({ text: t.trim(), style, script: sp.script });
			if (/ $/.test(t)) out.push({ text: ' ', style: NO_STYLE });
		} else if (t) out.push({ text: t, style });
	}
	return out;
}

const atomsText = (as: Atom[]) => as.map((a) => a.text).join('');

/** Join the atoms of wrapped lines: "exam-" + "ple" → "example", "well-" + "known" → "well-known", soft hyphens. */
function joinAtomLines(lines: Atom[][]): Atom[] {
	const out: Atom[] = [];
	for (const raw of lines) {
		const cur = trimAtoms(raw);
		if (!cur.length) continue;
		if (!out.length) {
			out.push(...cur);
			continue;
		}
		const prevText = atomsText(out);
		const last = out[out.length - 1]!;
		const soft = /\u00ad$/.test(prevText);
		const m = /(\p{L}+)[-\u2010\u00ad]$/u.exec(prevText);
		const nextWord = /^(\p{Ll}[\p{L}]*)/u.exec(atomsText(cur))?.[1];
		if (soft && nextWord && !last.script) last.text = last.text.slice(0, -1);
		else if (m && nextWord && !last.script) {
			const head = m[1]!.toLowerCase();
			const keep = COMPOUND_HEADS.has(head) && !SUFFIXES.test(nextWord) && nextWord.length >= 3;
			if (!keep) last.text = last.text.slice(0, -1);
		} else out.push({ text: ' ', style: NO_STYLE });
		out.push(...cur);
	}
	for (const a of out) a.text = a.text.replace(/\u00ad/g, '');
	return out;
}

function trimAtoms(as: Atom[]): Atom[] {
	let a = 0;
	let b = as.length;
	while (a < b && !as[a]!.text.trim()) a++;
	while (b > a && !as[b - 1]!.text.trim()) b--;
	const out = as.slice(a, b).map((x) => ({ ...x }));
	if (out.length) {
		out[0]!.text = out[0]!.text.replace(/^\s+/, '');
		out[out.length - 1]!.text = out[out.length - 1]!.text.replace(/\s+$/, '');
	}
	return out;
}

function renderAtomText(a: Atom, o: InlineOpts, inCode: boolean): string {
	if (a.raw !== undefined) return a.raw;
	const t = inCode ? a.text : o.md ? escapeInline(a.text) : a.text;
	if (!a.script) return t;
	if (!o.md) return a.script === 'sup' && /^[\w.+-]{1,6}$/.test(a.text) ? `^${a.text}` : a.text;
	return a.script === 'sup' ? `<sup>${t}</sup>` : `<sub>${t}</sub>`;
}

const LINK_URL = (u: string) => u.replace(/[()\s<>]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0'));

/** Atoms → Markdown with merged emphasis runs; markers never wrap whitespace. */
function renderAtoms(atoms: Atom[], o: InlineOpts): string {
	if (!atoms.length) return '';
	// whitespace takes the style of its neighbours when both sides agree, so "**bold words**" is one run
	const as = atoms.map((a) => ({ ...a }));
	for (let k = 0; k < as.length; k++) {
		if (as[k]!.text.trim()) continue;
		const prev = as[k - 1];
		const next = as.slice(k + 1).find((x) => x.text.trim());
		as[k]!.style = prev && next && sameStyle(prev.style, next.style) ? prev.style : NO_STYLE;
	}
	// headings: emphasis over the whole heading is dropped
	if (o.heading) {
		const solid = as.filter((a) => a.text.trim());
		const all = (f: (s: Style) => boolean) => solid.length > 0 && solid.every((a) => f(a.style));
		const dropB = all((s) => s.b);
		const dropI = all((s) => s.i);
		const dropU = all((s) => s.u);
		for (const a of as) a.style = { ...a.style, b: a.style.b && !dropB, i: a.style.i && !dropI, u: a.style.u && !dropU };
	}
	// group into runs of equal style
	const runs: Array<{ style: Style; atoms: Atom[] }> = [];
	for (const a of as) {
		const last = runs[runs.length - 1];
		if (last && sameStyle(last.style, a.style)) last.atoms.push(a);
		else runs.push({ style: a.style, atoms: [a] });
	}
	let out = '';
	runs.forEach((r, idx) => {
		const st = r.style;
		const inner = r.atoms.map((a) => renderAtomText(a, o, st.code)).join('');
		const lead = /^\s*/.exec(inner)![0];
		const trail = /\s*$/.exec(inner)![0];
		let body = inner.trim();
		if (!body || !o.md || sameStyle(st, NO_STYLE)) {
			out += inner;
			return;
		}
		if (st.code) {
			const raw = r.atoms.map((a) => a.text).join('').trim();
			const fence = raw.includes('`') ? '``' : '`';
			body = `${fence}${fence.length > 1 ? ' ' : ''}${raw}${fence.length > 1 ? ' ' : ''}${fence}`;
		}
		// "_" does not work inside a word: use "*" when the run touches letters on either side
		const before = out + lead;
		const after = trail ? ' ' : (runs[idx + 1]?.atoms.map((a) => a.text).join('') ?? '');
		const intraword = /[\p{L}\p{N}]$/u.test(before) || /^[\p{L}\p{N}]/u.test(after);
		if (st.u) body = `<u>${body}</u>`;
		if (st.i) body = intraword ? `*${body}*` : `_${body}_`;
		if (st.b) body = `**${body}**`;
		if (st.href) {
			const text = st.code || st.b || st.i || st.u ? body : body.replace(/\]/g, '\\]');
			body = `[${text}](${LINK_URL(st.href)})`;
		}
		out += lead + body + trail;
	});
	return out;
}

/** Collapse whitespace runs to one space and trim, keeping a no-break space that French typesetting put there. */
export function collapseSpaces(s: string): string {
	return s
		.replace(/ *([\u00a0\u202f]) */g, '$1')
		.replace(/[^\S\u00a0\u202f]+/g, ' ')
		.replace(/^[^\S\u00a0\u202f]+|[^\S\u00a0\u202f]+$/g, '');
}

/** One block's inline Markdown / text: lines joined, emphasis runs merged, spacing tidied. */
export function inlineLines(lines: readonly Line[], o: InlineOpts): string {
	const atoms = joinAtomLines(lines.map((l) => lineAtoms(l, o)));
	return tidySpacing(collapseSpaces(renderAtoms(atoms, o)), o.french);
}

/** Join wrapped lines: "exam-" + "ple" → "example", "well-" + "known" → "well-known", soft hyphens removed. */
export function joinLines(parts: string[]): string {
	return atomsText(joinAtomLines(parts.map((p) => [{ text: p, style: NO_STYLE }])));
}

export function inlineText(b: TextBlock, o: InlineOpts): string {
	return inlineLines(b.lines, o);
}

/** Code lines keep their indentation (from x offsets in character widths) and blank lines (from gaps). */
function renderCode(b: TextBlock, md: boolean): string {
	const ls = b.lines;
	let cw = Infinity;
	for (const l of ls) {
		const t = l.spans.map((s) => s.text).join('');
		if (t.length >= 4) cw = Math.min(cw, (l.x1 - l.x0) / t.length);
	}
	if (!Number.isFinite(cw) || cw <= 0) cw = ls[0]!.size * 0.6;
	const minX = Math.min(...ls.map((l) => l.x0));
	const leads = ls.slice(1).map((l, i) => l.y - ls[i]!.y).sort((a, c) => a - c);
	const lead = leads[0] ?? ls[0]!.size * 1.2;
	const out: string[] = [];
	ls.forEach((l, i) => {
		if (i > 0) {
			const gap = l.y - ls[i - 1]!.y;
			for (let k = 1; k < Math.round(gap / lead); k++) out.push('');
		}
		let t = '';
		for (const sp of l.spans) {
			if (t) {
				const prevEnd = l.x0 + t.length * cw;
				const pad = Math.round((sp.x0 - prevEnd) / cw);
				t += ' '.repeat(Math.max(sp.spaceBefore && !/\s$/.test(t) ? 1 : 0, pad));
			}
			t += sp.text;
		}
		out.push(' '.repeat(Math.max(0, Math.round((l.x0 - minX) / cw))) + t.replace(/\s+$/, ''));
	});
	const body = out.join('\n');
	if (!md) return body;
	const fence = body.includes('```') ? '~~~' : '```';
	return `${fence}\n${body}\n${fence}`;
}

const CELL_BULLET = /^(?:[•◦▪▫■□●○◆◇❖➢➤►▶▸‣⁃∙]|\\?[-–])\s+/;
const numericish = (t: string) => /^[\s$€£(+\-–.,%\d)]+$/.test(t) && /\d/.test(t);

/**
 * A table: GFM pipe table, or (CommonMark / low confidence) one list item per row with "header: value" pairs.
 * Wrapped cell lines are joined; "|" is escaped; a bullet glyph at the start of a cell is dropped.
 */
function renderTable(t: Table, o: InlineOpts, gfm: boolean, md: boolean): string {
	const text = t.cells.map((r) => r.map((c) => inlineLines(c, o).replace(CELL_BULLET, '')));
	if (!md) return text.map((r) => r.join('\t').trimEnd()).join('\n');
	const cols = text[0]!.length;
	if (gfm) {
		const esc = (c: string) => c.replace(/\|/g, '\\|');
		const row = (r: string[]) => `| ${r.map(esc).join(' | ')} |`;
		return [row(text[0]!), `|${' --- |'.repeat(cols)}`, ...text.slice(1).map(row)].join('\n');
	}
	// header when the first row reads as labels and the body has values
	const first = text[0]!;
	const header = t.ruled || (first.every((c) => !numericish(c)) && text.slice(1).some((r) => r.some(numericish)));
	const body = header ? text.slice(1) : text;
	return body
		.map((r) => {
			const parts = r
				.map((c, i) => (!c ? '' : header && first[i] ? (i === 0 && !/[:：]$/.test(first[i]!) ? c : `${first[i]!.replace(/[:：]$/, '')}: ${c}`) : c))
				.filter(Boolean);
			return `- ${parts.join('; ')}`;
		})
		.join('\n');
}

export interface RenderInput {
	blocks: Block[];
	curly: boolean;
	/** Document language default for the spacing tidy (declared, else voted). */
	french?: boolean;
}

/** The language declared on most of a block's text (tagged PDFs), if any. */
function declaredLang(b: TextBlock): string | undefined {
	const count = new Map<string, number>();
	let total = 0;
	for (const l of b.lines)
		for (const sp of l.spans) {
			const n = sp.text.replace(/\s+/g, '').length;
			total += n;
			if (sp.lang) count.set(sp.lang, (count.get(sp.lang) ?? 0) + n);
		}
	let best: string | undefined;
	let max = 0;
	for (const [k, v] of count) if (v > max) [best, max] = [k, v];
	return best && max > total / 2 ? best : undefined;
}

export function render(input: RenderInput, opts: RenderOptions): string {
	const md = opts.target === 'md';
	const gfmNotes = md && opts.flavor === 'gfm';
	const o: InlineOpts = { md, curly: input.curly, footnotes: gfmNotes, ...(opts.equationImages?.size ? { equationImages: opts.equationImages } : {}) };
	const notes: string[] = [];
	const out: string[] = [];
	// list indentation: content offset of the marker at each depth
	const widths: number[] = [];
	let prevKind: Block['kind'] | null = null;
	const push = (s: string, tight: boolean) => {
		if (out.length && !tight) out.push('');
		out.push(s);
	};
	for (const b of input.blocks) {
		o.french = 'lines' in b ? paragraphFrench(blockText(b), declaredLang(b), !!input.french) : !!input.french;
		switch (b.kind) {
			case 'break':
				if (opts.pageBreaks === 'hr' && out.length) push(md ? '---' : '\f', false);
				break;
			case 'figure': {
				const img = b.id ? opts.figureImages?.get(b.id) : undefined;
				const n = img ? /figure-(\d+)/.exec(img)?.[1] : undefined;
				push(md ? (img ? `![Figure ${n ?? ''}](${img})`.replace(' ]', ']') : `*[Figure${b.label ? `: ${b.label}` : ''}]*`) : `[Figure${b.label ? `: ${b.label}` : ''}]`, false);
				break;
			}
			case 'table':
				push(renderTable(b.table, o, md && opts.flavor === 'gfm' && !b.table.list, md), false);
				break;
			case 'note':
				push(md ? `*[${b.text}]*` : `[${b.text}]`, false);
				break;
			case 'footnote': {
				const t = inlineText(b, o);
				if (!t) break;
				if (gfmNotes) notes.push(`[^${b.label}]: ${t}`);
				else push(md ? `<sup>${escapeInline(b.mark)}</sup> ${t}` : `${b.mark} ${t}`, false);
				break;
			}
			case 'code': {
				push(renderCode(b, md), false);
				break;
			}
			case 'heading': {
				const t = inlineText(b, { ...o, heading: true });
				if (!t) break;
				push(md ? `${'#'.repeat(Math.min(6, Math.max(1, b.level)))} ${t.replace(/#+$/, (m) => '\\'.concat(m))}` : t, false);
				break;
			}
			case 'para': {
				const t = inlineText(b, o);
				if (!t) break;
				push(md ? (/^[-=_*\s]{3,}$/.test(t) ? '\\' + t : escapeLineStart(t)) : t, false);
				break;
			}
			case 'item': {
				const t = inlineText(b, o);
				if (!t) break;
				const num = b.ordered && /^\(?(\d{1,3})[.)]$/.exec(b.ordered)?.[1];
				const marker = num ? `${Number(num)}.` : '-';
				const body = num || !b.ordered ? t : `${b.ordered} ${t}`;
				widths.length = Math.min(widths.length, b.depth);
				while (widths.length < b.depth) widths.push(md ? 2 : 2);
				const indent = ' '.repeat(widths.reduce((a, w) => a + w, 0));
				widths[b.depth] = marker.length + 1;
				const text = md ? body.replace(/^([-+*])(?=\s)/, '\\$1').replace(/^(\d{1,9})([.)])(?=\s)/, '$1\\$2') : body;
				push(`${md ? indent : '  '.repeat(b.depth)}${marker} ${text}`, prevKind === 'item');
				break;
			}
		}
		if (b.kind !== 'break') prevKind = b.kind;
		if (b.kind !== 'item' && b.kind !== 'break') widths.length = 0;
	}
	if (notes.length) out.push('', notes.join('\n\n'));
	return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}
