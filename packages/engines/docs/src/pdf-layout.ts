/**
 * Markdown tokens (marked's lexer) → a pdfmake document definition. Pure: no fonts, no I/O, so it is unit-tested
 * in Node. Text is split into runs per Unicode subset so each run uses a font file that has its glyphs (see
 * fonts.generated.ts); the set of font files actually used is reported so only those are downloaded.
 */
import { Lexer, type Token, type Tokens } from 'marked';
import { SUBSET_RANGES, type FontFamilyId, type FontStyleId } from './fonts.generated.ts';
import { safeUrl, slugify } from './md-to-html.ts';

export type Paper = 'a4' | 'letter';
export type Typeface = 'serif' | 'sans';

export interface ResolvedImage {
	/** A PNG or JPEG data URL pdfmake can embed. */
	readonly dataUrl: string;
	readonly width: number;
	readonly height: number;
}

export interface LayoutOptions {
	readonly paper: Paper;
	readonly typeface: Typeface;
	readonly title: string;
	/** Images resolved ahead of time, keyed by the Markdown href. Missing → alt text placeholder. */
	readonly images?: ReadonlyMap<string, ResolvedImage>;
}

export interface FontUse {
	readonly family: FontFamilyId;
	readonly subset: string;
	readonly style: FontStyleId;
}

export interface Layout {
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	readonly doc: Record<string, any>;
	/** Font files the document needs ("serif|latin|400-normal"). */
	readonly fonts: FontUse[];
	/** Number of characters no bundled font covers (drawn as boxes). */
	readonly missingGlyphs: number;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Content = any;

const PAGE = { a4: { width: 595.28, height: 841.89 }, letter: { width: 612, height: 792 } } as const;
const MARGIN_X = 62;
const MARGIN_TOP = 62;
const MARGIN_BOTTOM = 64;

const COLORS = { text: '#1d1b17', muted: '#5f5a50', rule: '#c9c3b6', codeBg: '#f4f2ed', link: '#0a5f59', th: '#efece5' };

interface Run {
	text: string;
	bold?: boolean;
	italics?: boolean;
	mono?: boolean;
	link?: string;
	dest?: string;
	strike?: boolean;
	sup?: boolean;
	sub?: boolean;
	color?: string;
}

/** Collect every image href in the Markdown (for pre-resolving). */
export function imageHrefs(tokens: Token[]): string[] {
	const out = new Set<string>();
	const walk = (list: Token[] | undefined) => {
		for (const t of list ?? []) {
			if (t.type === 'image') out.add((t as Tokens.Image).href);
			const anyT = t as { tokens?: Token[]; items?: { tokens: Token[] }[]; header?: { tokens: Token[] }[]; rows?: { tokens: Token[] }[][] };
			walk(anyT.tokens);
			anyT.items?.forEach((i) => walk(i.tokens));
			anyT.header?.forEach((c) => walk(c.tokens));
			anyT.rows?.forEach((r) => r.forEach((c) => walk(c.tokens)));
		}
	};
	walk(tokens);
	return [...out];
}

export function lexMarkdown(md: string): Token[] {
	return new Lexer({ gfm: true }).lex(md.replace(/^﻿/, ''));
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', copy: '©', reg: '®', hellip: '…', mdash: '—', ndash: '–' };
export function decodeEntities(s: string): string {
	return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) => {
		if (e[0] === '#') {
			const cp = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
			return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : m;
		}
		return ENTITIES[e.toLowerCase()] ?? m;
	});
}

function subsetOf(cp: number): string | undefined {
	for (const [name, ranges] of SUBSET_RANGES) {
		for (const [a, b] of ranges) if (cp >= a && cp <= b) return name;
	}
	return undefined;
}

class Builder {
	readonly fonts = new Map<string, FontUse>();
	missingGlyphs = 0;
	readonly #headingIds = new Map<string, number>();
	/** Most recent heading id per level, to nest PDF bookmarks. */
	readonly #outlineStack: (string | undefined)[] = [];
	readonly contentWidth: number;
	readonly pageHeight: number;

	constructor(readonly opts: LayoutOptions) {
		const page = PAGE[opts.paper];
		this.contentWidth = page.width - 2 * MARGIN_X;
		this.pageHeight = page.height - MARGIN_TOP - MARGIN_BOTTOM;
	}

	// --- inline -------------------------------------------------------------------------------------------------

	/** Runs → pdfmake inline nodes, split by Unicode subset (combining marks stay with their base character). */
	inlines(runs: Run[]): Content[] {
		const out: Content[] = [];
		for (const run of runs) {
			if (!run.text) continue;
			const family: FontFamilyId = run.mono ? 'mono' : this.opts.typeface;
			let current = '';
			let currentSubset = 'latin';
			const flush = () => {
				if (!current) return;
				out.push(this.#node(run, current, family, currentSubset));
				current = '';
			};
			for (const ch of run.text) {
				const cp = ch.codePointAt(0)!;
				let subset: string | undefined;
				if (cp === 10 || /\p{M}/u.test(ch)) subset = currentSubset;
				else {
					subset = subsetOf(cp);
					if (subset === undefined) {
						this.missingGlyphs++;
						subset = currentSubset;
					}
				}
				if (subset !== currentSubset && current) flush();
				currentSubset = subset;
				current += ch;
			}
			flush();
		}
		return out;
	}

	#node(run: Run, text: string, family: FontFamilyId, subset: string): Content {
		const weight = run.bold ? '700' : '400';
		const style: FontStyleId = `${weight}-${run.italics && family !== 'mono' ? 'italic' : 'normal'}`;
		this.fonts.set(`${family}|${subset}|${style}`, { family, subset, style });
		const node: Content = { text, font: `${family}-${subset}` };
		if (run.bold) node.bold = true;
		if (run.italics) node.italics = true;
		if (run.mono) {
			node.fontSize = this.#monoSize();
			if (!run.link) node.background = COLORS.codeBg;
		}
		if (run.link) {
			node.link = run.link;
			node.color = COLORS.link;
			node.decoration = 'underline';
		}
		if (run.dest) {
			node.linkToDestination = run.dest;
			node.color = COLORS.link;
		}
		if (run.strike) node.decoration = 'lineThrough';
		if (run.sup) node.sup = true;
		if (run.sub) node.sub = true;
		if (run.color) node.color = run.color;
		return node;
	}

	#monoSize(): number {
		return this.opts.typeface === 'serif' ? 8.8 : 8.9;
	}

	/** Inline tokens → runs, carrying bold/italic/link/sup state down the tree. */
	runs(tokens: Token[] | undefined, base: Omit<Run, 'text'> = {}): Run[] {
		const out: Run[] = [];
		const state = { ...base };
		for (const t of tokens ?? []) {
			switch (t.type) {
				case 'text': {
					const tt = t as Tokens.Text;
					if (tt.tokens?.length) out.push(...this.runs(tt.tokens, state));
					else out.push({ ...state, text: decodeEntities(tt.text) });
					break;
				}
				case 'escape':
					out.push({ ...state, text: (t as Tokens.Escape).text });
					break;
				case 'strong':
					out.push(...this.runs((t as Tokens.Strong).tokens, { ...state, bold: true }));
					break;
				case 'em':
					out.push(...this.runs((t as Tokens.Em).tokens, { ...state, italics: true }));
					break;
				case 'del':
					out.push(...this.runs((t as Tokens.Del).tokens, { ...state, strike: true }));
					break;
				case 'codespan':
					out.push({ ...state, mono: true, text: decodeEntities((t as Tokens.Codespan).text) });
					break;
				case 'br':
					out.push({ ...state, text: '\n' });
					break;
				case 'link': {
					const lt = t as Tokens.Link;
					const href = lt.href.startsWith('#') ? null : safeUrl(lt.href, 'link');
					const next: Omit<Run, 'text'> = { ...state };
					if (lt.href.startsWith('#') && lt.href.length > 1) next.dest = slugify(decodeURIComponentSafe(lt.href.slice(1)));
					else if (href && /^(https?:|mailto:|tel:)/i.test(href)) next.link = href;
					out.push(...this.runs(lt.tokens, next));
					break;
				}
				case 'image': {
					const it = t as Tokens.Image;
					out.push({ ...state, italics: true, color: COLORS.muted, text: `[${it.text || 'image'}]` });
					break;
				}
				case 'html': {
					// Inline HTML: honour <sup>/<sub>/<b>/<i>/<kbd>/<br>, drop every other tag.
					const raw = (t as Tokens.HTML).text;
					const m = /^<(\/?)([a-z][\w-]*)/i.exec(raw.trim());
					if (!m) {
						out.push({ ...state, text: decodeEntities(raw) });
						break;
					}
					const on = !m[1];
					const tag = m[2]!.toLowerCase();
					if (tag === 'br') out.push({ ...state, text: '\n' });
					else if (tag === 'sup') state.sup = on;
					else if (tag === 'sub') state.sub = on;
					else if (tag === 'b' || tag === 'strong') state.bold = on;
					else if (tag === 'i' || tag === 'em') state.italics = on;
					else if (tag === 'kbd' || tag === 'code') state.mono = on;
					else if (tag === 's' || tag === 'del') state.strike = on;
					break;
				}
				case 'checkbox':
					break;
				default: {
					const anyT = t as { tokens?: Token[]; text?: string };
					if (anyT.tokens) out.push(...this.runs(anyT.tokens, state));
					else if (anyT.text) out.push({ ...state, text: decodeEntities(anyT.text) });
				}
			}
		}
		return out;
	}

	// --- blocks -------------------------------------------------------------------------------------------------

	blocks(tokens: Token[], depth = 0): Content[] {
		const out: Content[] = [];
		for (const t of tokens) {
			const c = this.block(t, depth);
			if (c) out.push(c);
		}
		return out;
	}

	block(t: Token, depth: number): Content | null {
		switch (t.type) {
			case 'space':
			case 'def':
			case 'checkbox':
				return null;
			case 'heading': {
				const h = t as Tokens.Heading;
				let slug = slugify(h.text) || 'section';
				const n = this.#headingIds.get(slug) ?? 0;
				this.#headingIds.set(slug, n + 1);
				if (n) slug = `${slug}-${n}`;
				const node: Content = { text: this.inlines(this.runs(h.tokens, { bold: true })), style: `h${h.depth}`, id: slug, headlineLevel: h.depth };
				// h1–h4 become PDF bookmarks, nested under the nearest higher-level heading.
				if (h.depth <= 4) {
					this.#outlineStack.length = h.depth;
					const parent = this.#outlineStack.slice(0, h.depth - 1).findLast((id) => id !== undefined);
					this.#outlineStack[h.depth - 1] = slug;
					node.outline = true;
					node.outlineText = decodeEntities(h.text.replace(/[*_`~]/g, ''));
					if (parent) node.outlineParentId = parent;
				}
				return node;
			}
			case 'paragraph': {
				const p = t as Tokens.Paragraph;
				const images = p.tokens.filter((x) => x.type === 'image') as Tokens.Image[];
				const onlyImages = images.length > 0 && p.tokens.every((x) => x.type === 'image' || (x.type === 'text' && !x.raw.trim()) || x.type === 'br');
				if (onlyImages) return { stack: images.map((img) => this.image(img)), style: 'p' };
				return { text: this.inlines(this.runs(p.tokens)), style: 'p' };
			}
			case 'text': {
				const tt = t as Tokens.Text;
				return { text: this.inlines(this.runs(tt.tokens ?? [{ type: 'text', raw: tt.raw, text: tt.text } as Tokens.Text])), style: 'p' };
			}
			case 'list':
				return this.list(t as Tokens.List, depth);
			case 'code':
				return this.code(t as Tokens.Code);
			case 'blockquote':
				return this.blockquote(t as Tokens.Blockquote, depth);
			case 'table':
				return this.table(t as Tokens.Table);
			case 'hr':
				return {
					canvas: [{ type: 'line', x1: 0, y1: 0, x2: this.contentWidth, y2: 0, lineWidth: 0.6, lineColor: COLORS.rule }],
					margin: [0, 8, 0, 14]
				};
			case 'html': {
				const text = decodeEntities(
					(t as Tokens.HTML).text
						.replace(/<br\s*\/?>/gi, '\n')
						.replace(/<\/(p|div|li|tr|h\d|summary|details)>/gi, '\n')
						.replace(/<!--[\s\S]*?-->/g, '')
						.replace(/<[^>]*>/g, '')
				).trim();
				return text ? { text: this.inlines([{ text }]), style: 'p' } : null;
			}
			default: {
				const anyT = t as { tokens?: Token[]; text?: string };
				if (anyT.tokens) return { text: this.inlines(this.runs(anyT.tokens)), style: 'p' };
				return anyT.text ? { text: this.inlines([{ text: anyT.text }]), style: 'p' } : null;
			}
		}
	}

	image(img: Tokens.Image): Content {
		const resolved = this.opts.images?.get(img.href);
		if (!resolved) {
			return { text: this.inlines([{ text: `[${img.text || 'image'}]`, italics: true, color: COLORS.muted }]), style: 'p' };
		}
		// 96 dpi pixels → points, never wider than the text column or taller than ~70% of the page.
		let w = resolved.width * 0.75;
		let h = resolved.height * 0.75;
		const scale = Math.min(1, this.contentWidth / w, (this.pageHeight * 0.7) / h);
		w *= scale;
		h *= scale;
		return { image: resolved.dataUrl, width: w, height: h, margin: [0, 2, 0, 2] };
	}

	list(list: Tokens.List, depth: number): Content {
		const markers = ['disc', 'circle', 'square'];
		const items = list.items.map((item) => {
			const content = this.blocks(item.tokens, depth + 1).map((c: Content) => (c.style === 'p' ? { ...c, style: 'li' } : c));
			const body: Content = content.length === 1 ? content[0] : { stack: content };
			if (!item.task) return body;
			return {
				columns: [
					{ width: 13, canvas: this.checkbox(Boolean(item.checked)) },
					{ width: '*', ...(content.length === 1 ? content[0] : { stack: content }) }
				],
				columnGap: 2,
				listType: 'none'
			};
		});
		const node: Content = list.ordered ? { ol: items } : { ul: items, type: markers[depth % markers.length] };
		if (list.ordered && typeof list.start === 'number' && list.start !== 1) node.start = list.start;
		node.margin = [depth ? 0 : 4, depth ? 2 : 0, 0, depth ? 0 : 8];
		node.markerColor = COLORS.muted;
		return node;
	}

	checkbox(checked: boolean): Content[] {
		const box = { type: 'rect', x: 0, y: 2.5, w: 8.5, h: 8.5, r: 1.5, lineWidth: 0.8, lineColor: COLORS.muted };
		if (!checked) return [box];
		return [
			{ ...box, color: COLORS.link, lineColor: COLORS.link },
			{ type: 'polyline', lineWidth: 1.3, lineColor: '#ffffff', points: [{ x: 1.9, y: 6.9 }, { x: 3.8, y: 8.9 }, { x: 6.9, y: 4.6 }] }
		];
	}

	code(code: Tokens.Code): Content {
		const text = code.text.replace(/\t/g, '    ');
		return {
			// Short blocks never split across pages; long ones must, or they would not fit at all.
			unbreakable: text.split('\n').length <= 40,
			table: {
				widths: ['*'],
				body: [[{ text: this.inlines([{ text, mono: true }]).map((n: Content) => ({ ...n, background: undefined })), preserveLeadingSpaces: true, lineHeight: 1.22 }]]
			},
			layout: {
				fillColor: () => COLORS.codeBg,
				hLineWidth: () => 0,
				vLineWidth: () => 0,
				paddingLeft: () => 9,
				paddingRight: () => 9,
				paddingTop: () => 7,
				paddingBottom: () => 7
			},
			margin: [0, 1, 0, 10]
		};
	}

	blockquote(q: Tokens.Blockquote, depth: number): Content {
		return {
			table: { widths: ['*'], body: [[{ stack: this.blocks(q.tokens, depth), color: COLORS.muted }]] },
			layout: {
				hLineWidth: () => 0,
				vLineWidth: (i: number) => (i === 0 ? 2.2 : 0),
				vLineColor: () => COLORS.rule,
				paddingLeft: () => 11,
				paddingRight: () => 0,
				paddingTop: () => 1,
				paddingBottom: () => 0
			},
			margin: [0, 0, 0, 6]
		};
	}

	table(t: Tokens.Table): Content {
		const cols = t.header.length;
		const text = (cell: Tokens.TableCell) => cell.text;
		// Column widths in proportion to their longest text (clamped), so narrow columns don't waste space.
		const weights = t.header.map((h, i) => {
			const longest = Math.max(text(h).length, ...t.rows.map((r) => (r[i] ? text(r[i]!).length : 0)));
			return Math.min(40, Math.max(4, longest));
		});
		const total = weights.reduce((a, b) => a + b, 0);
		const padding = 12 * cols;
		const widths = weights.map((w) => Math.max(24, ((this.contentWidth - padding) * w) / total));
		const align = (i: number) => (t.align[i] === 'center' ? 'center' : t.align[i] === 'right' ? 'right' : 'left');
		const head = t.header.map((h, i) => ({ text: this.inlines(this.runs(h.tokens, { bold: true })), alignment: align(i), style: 'cell' }));
		const rows = t.rows.map((r) =>
			t.header.map((_, i) => {
				const cell = r[i];
				return { text: cell ? this.inlines(this.runs(cell.tokens)) : '', alignment: align(i), style: 'cell' };
			})
		);
		return {
			table: { headerRows: 1, widths, body: [head, ...rows], dontBreakRows: true, keepWithHeaderRows: 1 },
			layout: {
				hLineWidth: (i: number, node: { table: { body: unknown[] } }) => (i === 0 || i === 1 || i === node.table.body.length ? 0.8 : 0.4),
				vLineWidth: () => 0,
				hLineColor: (i: number) => (i <= 1 ? COLORS.muted : COLORS.rule),
				fillColor: (row: number) => (row === 0 ? COLORS.th : null),
				paddingLeft: () => 6,
				paddingRight: () => 6,
				paddingTop: () => 3.5,
				paddingBottom: () => 3.5
			},
			margin: [0, 2, 0, 12]
		};
	}
}

function decodeURIComponentSafe(s: string): string {
	try {
		return decodeURIComponent(s);
	} catch {
		return s;
	}
}

export function buildLayout(tokens: Token[], opts: LayoutOptions): Layout {
	const b = new Builder(opts);
	const content = b.blocks(tokens);
	const footerFont = b.inlines([{ text: '0123456789 /' }])[0]?.font ?? `${opts.typeface}-latin`;
	const serif = opts.typeface === 'serif';
	const base = serif ? 10.6 : 10.8;
	const doc = {
		pageSize: opts.paper === 'letter' ? 'LETTER' : 'A4',
		pageMargins: [MARGIN_X, MARGIN_TOP, MARGIN_X, MARGIN_BOTTOM],
		info: { title: opts.title, creator: 'Univerter', producer: 'Univerter (pdfmake)' },
		content,
		defaultStyle: { font: `${opts.typeface}-latin`, fontSize: base, lineHeight: serif ? 1.32 : 1.3, color: COLORS.text },
		styles: {
			p: { margin: [0, 0, 0, 8] },
			li: { margin: [0, 0, 0, 2.5] },
			cell: { fontSize: base - 1, lineHeight: 1.2 },
			h1: { fontSize: 23, lineHeight: 1.12, margin: [0, 4, 0, 12] },
			h2: { fontSize: 17, lineHeight: 1.15, margin: [0, 14, 0, 8] },
			h3: { fontSize: 13.6, lineHeight: 1.2, margin: [0, 12, 0, 6] },
			h4: { fontSize: 11.8, lineHeight: 1.2, margin: [0, 10, 0, 5] },
			h5: { fontSize: base, margin: [0, 8, 0, 4] },
			h6: { fontSize: base, color: COLORS.muted, margin: [0, 8, 0, 4] }
		},
		footer: (page: number, pages: number) =>
			pages > 1 ? { text: `${page} / ${pages}`, alignment: 'center', fontSize: 8.5, color: COLORS.muted, font: footerFont, margin: [0, 24, 0, 0] } : null,
		// Never leave a heading alone at the bottom of a page.
		pageBreakBefore: (node: { headlineLevel?: number }, query: { getFollowingNodesOnPage(): unknown[] }) =>
			Boolean(node.headlineLevel) && query.getFollowingNodesOnPage().length === 0
	};
	return { doc, fonts: [...b.fonts.values()], missingGlyphs: b.missingGlyphs };
}
