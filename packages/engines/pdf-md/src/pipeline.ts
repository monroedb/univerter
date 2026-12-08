/**
 * Document-level analysis on plain `PageData`: lines, repeated headers/footers and page numbers, figures, reading
 * order, blocks, headings (slide-deck or document mode), cross-page paragraph joins, rendering.
 * Pure TypeScript: no pdf.js, no DOM. Used by the worker engine and by `scripts/run-pdf-md.ts`.
 */
import { blockChars, blockText, figureId, pageBlocks, type Block, type TextBlock } from './blocks.ts';
import { readingOrder, type FigureElem, type TableElem } from './layout.ts';
import { rebuildMath } from './math.ts';
import { bandedTables, continueTable, ruledTables, type Table } from './tables.ts';
import { attachRadicals, buildLines, lineText, markSpaces, type Line, type Span } from './lines.ts';
import { placeCredits } from './credits.ts';
import { documentFrench } from './lang.ts';
import { render } from './markdown.ts';
import type { Box, LinkBox, OcrTable, PageData, RenderOptions, Rule, TextItem } from './types.ts';

export interface DocInfo {
	deck: boolean;
	bodySize: number;
}

const charCount = (s: string) => s.replace(/\s+/g, '').length;
const lineChars = (l: Line) => l.spans.reduce((n, s) => n + (s.script ? 0 : charCount(s.text)), 0);

/** Size with the most characters (0.5 pt buckets). */
export function dominantSize(lines: Iterable<Line>): number {
	const votes = new Map<number, number>();
	for (const l of lines) votes.set(l.size, (votes.get(l.size) ?? 0) + lineChars(l));
	let best = 0;
	let size = 10;
	for (const [k, v] of votes) if (v > best) ((best = v), (size = k));
	return size;
}

export function isDeck(pages: readonly PageData[]): boolean {
	if (!pages.length) return false;
	const landscape = pages.filter((p) => p.width > p.height * 1.2).length;
	return landscape / pages.length >= 0.6;
}

const PAGE_NUM_RE = /^(?:page\s*)?[-–—(]?\s*\d{1,4}\s*[-–—)]?(?:\s*(?:of|\/)\s*\d{1,4})?$|^[ivxlc]{1,6}$/i;

/** Remove page/slide numbers by position and text that repeats at the same place on many pages. */
export function stripRepeated(pages: readonly PageData[], lines: Line[][], info: DocInfo): void {
	const n = pages.length;
	const keyOf = (l: Line) => lineText(l).toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' ').trim();
	const inMargin = (l: Line, p: PageData) => l.top < p.height * (info.deck ? 0.1 : 0.11) || l.bottom > p.height * (info.deck ? 0.86 : 0.9);
	const counts = new Map<string, Set<number>>();
	if (n >= 2) {
		pages.forEach((p, i) => {
			for (const l of lines[i]!) {
				if (!inMargin(l, p) || l.size > info.bodySize * 1.25) continue;
				const k = `${keyOf(l)}@${Math.round(l.y / 6)}`;
				for (const kk of [k, `${keyOf(l)}@${Math.round(l.y / 6) + 1}`, `${keyOf(l)}@${Math.round(l.y / 6) - 1}`]) {
					(counts.get(kk) ?? counts.set(kk, new Set()).get(kk)!).add(p.num);
				}
			}
		});
	}
	const need = Math.max(2, Math.ceil(n * 0.4));
	pages.forEach((p, i) => {
		lines[i] = lines[i]!.filter((l) => {
			const t = lineText(l);
			// a page number stands alone on its baseline (a lone number with neighbours is a table cell)
			const alone = !lines[i]!.some((o) => o !== l && Math.abs(o.y - l.y) <= 0.3 * Math.min(o.size, l.size));
			if (inMargin(l, p) && PAGE_NUM_RE.test(t) && l.size <= info.bodySize * 1.15 && alone) return false;
			// slide numbers: small digits in the bottom-right corner
			if (info.deck && /^\d{1,3}$/.test(t) && l.x0 > p.width * 0.8 && l.top > p.height * 0.85) return false;
			if (n >= 2 && inMargin(l, p) && l.size <= info.bodySize * 1.25) {
				const k = `${keyOf(l)}@${Math.round(l.y / 6)}`;
				if ((counts.get(k)?.size ?? 0) >= need) return false;
			}
			return true;
		});
	});
}

/** Vector bullets: a small shape just left of a line's first word, centred on its x-height, becomes a "•" run. */
export function attachMarks(lines: Line[], marks: readonly Box[]): void {
	if (!marks.length) return;
	const used = new Set<Box>();
	for (const l of lines) {
		const first = l.spans[0];
		if (!first) continue;
		const m = marks.find((b) => {
			if (used.has(b)) return false;
			const cy = (b.y0 + b.y1) / 2;
			return b.x1 <= l.x0 - 0.5 && b.x1 >= l.x0 - 2.5 * l.size && cy >= l.y - 0.75 * l.size && cy <= l.y + 0.1 * l.size && b.y1 - b.y0 <= 0.8 * l.size;
		});
		if (!m) continue;
		used.add(m);
		l.spans.unshift({ text: '•', x0: m.x0, x1: m.x1, y: l.y, size: l.size, font: first.font });
		l.x0 = m.x0;
	}
}

/**
 * Rules that repeat at the same place on many pages (the line under every slide title, header / footer rules) are
 * template decoration: they are neither underlines nor table borders.
 */
export function templateRules(pages: readonly PageData[]): Array<Rule[]> {
	const n = pages.length;
	const sig = (r: Rule) => `${r.dir}${Math.round(r.x0 / 4)},${Math.round(r.y0 / 4)},${Math.round(r.x1 / 4)},${Math.round(r.y1 / 4)}`;
	const seen = new Map<string, number>();
	for (const p of pages) for (const k of new Set((p.rules ?? []).map(sig))) seen.set(k, (seen.get(k) ?? 0) + 1);
	return pages.map((p) => (p.rules ?? []).filter((r) => !(n >= 3 && (seen.get(sig(r)) ?? 0) >= Math.max(3, n * 0.3))));
}

/**
 * Underlines and links. A horizontal rule just under a line's baseline and no wider than its text underlines the
 * spans it covers; a link annotation's box gives the spans inside it a target URL.
 */
export function decorate(lines: Line[], rules: readonly Rule[], links: readonly LinkBox[]): void {
	for (const r of rules) {
		if (r.dir !== 'h' || r.y1 - r.y0 > 2.5) continue;
		const ry = (r.y0 + r.y1) / 2;
		for (const l of lines) {
			const off = ry - l.y;
			if (off < 0 || off > 0.3 * l.size || r.y1 - r.y0 > 0.15 * l.size) continue;
			if (r.x0 < l.x0 - 0.6 * l.size || r.x1 > l.x1 + 0.6 * l.size) continue;
			// pdf.js merges same-font runs: cut the runs the rule only partly covers at word boundaries
			if (!cover(l, r.x0, r.x1, false)) break;
			const hit = l.spans.map((sp) => !!sp.text.trim() && Math.min(sp.x1, r.x1) - Math.max(sp.x0, r.x0) >= 0.6 * (sp.x1 - sp.x0));
			const first = hit.indexOf(true);
			const last = hit.lastIndexOf(true);
			if (first < 0) break;
			// an underline never starts or ends inside a word (a decoration line under part of the text is not one)
			const glued = (a: Span | undefined, b: Span | undefined) => !!a && !!b && !b.spaceBefore && /\S$/.test(a.text) && /^\S/.test(b.text);
			if (glued(l.spans[first - 1], l.spans[first]) || glued(l.spans[last], l.spans[last + 1])) break;
			for (let k = first; k <= last; k++) if (hit[k]) l.spans[k]!.underline = true;
			break;
		}
	}
	if (!links.length) return;
	for (const l of lines) {
		for (const k of links) {
			const cy = l.y - 0.3 * l.size;
			if (cy < k.box.y0 - 2 || cy > k.box.y1 + 2 || k.box.x1 < l.x0 || k.box.x0 > l.x1) continue;
			cover(l, k.box.x0, k.box.x1, true);
			for (const sp of l.spans) {
				const cx = (sp.x0 + sp.x1) / 2;
				if (sp.text.trim() && cx >= k.box.x0 - 1 && cx <= k.box.x1 + 1) sp.href = k.url;
			}
		}
	}
}

/** Rough advance of a character in ems (to place a cut inside a run without glyph positions). */
function charEm(c: string): number {
	if (c === ' ') return 0.28;
	if (/[il.,:;'|!()\[\]ftjrI]/.test(c)) return 0.3;
	if (/[mwMW@%]/.test(c)) return 0.85;
	if (/[A-Z0-9]/.test(c)) return 0.62;
	return 0.52;
}

/**
 * Split the runs of a line that [x0, x1] covers only in part, at word boundaries (never inside a word), so the
 * covered words become their own spans. Returns false when the range starts or ends inside a word.
 */
function cover(l: Line, x0: number, x1: number, snap: boolean): boolean {
	const out: Span[] = [];
	let ok = true;
	for (const sp of l.spans) {
		const w = sp.x1 - sp.x0;
		const ov = Math.min(sp.x1, x1) - Math.max(sp.x0, x0);
		if (!sp.text.trim() || sp.script || sp.math || w <= 0 || ov <= 0.1 * w || ov >= 0.9 * w) {
			out.push(sp);
			continue;
		}
		// character edges, proportional to rough advances
		const chars = [...sp.text];
		const ems = chars.map(charEm);
		const total = ems.reduce((a, b) => a + b, 0);
		const edges: number[] = [sp.x0];
		for (const e of ems) edges.push(edges[edges.length - 1]! + (e / total) * w);
		const at = (x: number) => {
			let i = 0;
			while (i < chars.length && (edges[i]! + edges[i + 1]!) / 2 < x) i++;
			return i;
		};
		let a = x0 > sp.x0 ? at(x0) : 0;
		let b = x1 < sp.x1 ? at(x1) : chars.length;
		// word boundaries: snap (links) or require (underlines)
		const isBoundary = (i: number) => i <= 0 || i >= chars.length || chars[i - 1] === ' ' || chars[i] === ' ';
		const near = (i: number) => {
			for (let d = 0; d <= 3; d++) {
				if (isBoundary(i - d)) return i - d;
				if (isBoundary(i + d)) return i + d;
			}
			return -1;
		};
		const na = near(a);
		const nb = near(b);
		if (na < 0 || nb < 0 || (!snap && (Math.abs(na - a) > 1 || Math.abs(nb - b) > 1))) {
			ok = false;
			out.push(sp);
			continue;
		}
		a = na;
		b = nb;
		const piece = (i: number, j: number, first: boolean): Span | null => (j > i ? { ...sp, text: chars.slice(i, j).join(''), x0: edges[i]!, x1: edges[j]!, spaceBefore: first ? sp.spaceBefore : false } : null);
		const parts = [piece(0, a, true), piece(a, b, a === 0), piece(b, chars.length, false)].filter((p): p is Span => !!p);
		out.push(...parts);
	}
	l.spans = out;
	return ok;
}

const area = (b: Box) => Math.max(0, b.x1 - b.x0) * Math.max(0, b.y1 - b.y0);

/** Pictures worth a placeholder: not tiny, not a page background, not a logo repeated on many pages, not a text box fill. */
export function pictureBoxes(pages: readonly PageData[], lines: Line[][]): FigureElem[][] {
	const n = pages.length;
	const sig = (b: Box) => `${Math.round(b.x0 / 4)},${Math.round(b.y0 / 4)},${Math.round(b.x1 / 4)},${Math.round(b.y1 / 4)}`;
	const seen = new Map<string, number>();
	for (const p of pages) for (const s of new Set(p.images.map(sig))) seen.set(s, (seen.get(s) ?? 0) + 1);
	return pages.map((p, i) => {
		const pa = p.width * p.height;
		const out: FigureElem[] = [];
		for (const raw of p.images) {
			const b = { x0: Math.max(0, raw.x0), y0: Math.max(0, raw.y0), x1: Math.min(p.width, raw.x1), y1: Math.min(p.height, raw.y1) };
			const a = area(b);
			if (a < pa * 0.012 || b.x1 - b.x0 < 30 || b.y1 - b.y0 < 30) continue;
			if (a > pa * 0.8) continue;
			if (n >= 3 && (seen.get(sig(raw)) ?? 0) >= Math.max(3, n * 0.3)) continue;
			const inside = lines[i]!.filter((l) => l.x0 >= b.x0 - 2 && l.x1 <= b.x1 + 2 && l.top >= b.y0 - 2 && l.bottom <= b.y1 + 2);
			const insideChars = inside.reduce((k, l) => k + lineChars(l), 0);
			if (inside.length >= 4 || insideChars > 150) continue; // a picture-filled text box, not a figure
			out.push({ kind: 'figure', box: b, page: p.num });
		}
		return out;
	});
}

/**
 * Charts drawn with text glyphs (a scatter plot of "+" marks, "× × ×"): lines with no letters or digits. When a
 * page has several, they become one figure placeholder instead of rows of symbols.
 */
function glyphCharts(lines: Line[][], i: number, figs: FigureElem[], page: number): void {
	const soup = lines[i]!.filter((l) => {
		const t = lineText(l);
		return t.length > 0 && !/[\p{L}\p{N}]/u.test(t) && /[+×*•·∙°xo]/.test(t);
	});
	if (soup.length < 4) return;
	const set = new Set(soup);
	lines[i] = lines[i]!.filter((l) => !set.has(l));
	const box = { x0: Math.min(...soup.map((l) => l.x0)), y0: Math.min(...soup.map((l) => l.top)), x1: Math.max(...soup.map((l) => l.x1)), y1: Math.max(...soup.map((l) => l.bottom)) };
	if (!figs.some((f) => f.box.x0 <= box.x1 && box.x0 <= f.box.x1 && f.box.y0 <= box.y1 && box.y0 <= f.box.y1)) figs.push({ kind: 'figure', box, page });
}

const isText = (b: Block): b is TextBlock => b.kind === 'para' || b.kind === 'item' || b.kind === 'heading';
const sizeOf = (b: TextBlock) => dominantSize(b.lines);
const boldOf = (b: TextBlock) => {
	let c = 0;
	let w = 0;
	for (const l of b.lines) {
		const k = lineChars(l);
		c += k;
		w += l.bold * k;
	}
	return c ? w / c : 0;
};

/** Looks like words, not an equation fragment ("1 1 1", "r = α + ε"). */
const wordy = (t: string) => (t.match(/\p{L}{3,}/gu) ?? []).length >= 1 && (t.match(/\p{L}/gu) ?? []).length >= t.replace(/\s+/g, '').length * 0.5;

/**
 * Slide decks: the deck title is `#` once, every slide title `##`, nothing else becomes a heading.
 * Pass 1 takes confident titles (the largest text in the top band, clearly bigger than the slide's other text).
 * Pass 2 uses where those titles sit (left edge, vertical band) to find titles set no bigger than the body text.
 */
function deckHeadings(pages: readonly PageData[], blocks: Block[][], info: DocInfo): void {
	const picks: Array<TextBlock[] | null> = pages.map(() => null);
	const firstIdx = blocks.findIndex((bs) => bs.some((b) => b.kind === 'para'));
	const paras = (bs: Block[]) => bs.filter((b): b is TextBlock & { kind: 'para' } => b.kind === 'para' && wordy(blockText(b)));
	const pageBody = (bs: Block[], except: TextBlock) => {
		const others = bs.filter(isText).filter((b) => b !== except).flatMap((b) => b.lines);
		return others.length ? dominantSize(others) : 0;
	};
	// 1. where titles sit: pages whose first text is clearly the biggest give the deck's title template
	const tpl: Array<{ x: number; top: number; bottom: number }> = [];
	pages.forEach((p, i) => {
		if (i === firstIdx) return;
		const bs = blocks[i]!;
		const first = bs.find(isText);
		if (!first || first.kind !== 'para' || !wordy(blockText(first)) || first.lines[0]!.top > p.height * 0.3) return;
		const size = sizeOf(first);
		if (size < pageBody(bs, first) * 1.3 && size < info.bodySize * 1.5) return;
		const t = collectTitle(bs, bs.indexOf(first));
		const last = t[t.length - 1]!;
		tpl.push({ x: first.lines[0]!.x0, top: first.lines[0]!.top, bottom: last.lines[last.lines.length - 1]!.bottom });
	});
	const atTitlePlace = (b: TextBlock) => {
		const l = b.lines[0]!;
		return tpl.length >= 2 && tpl.some((t) => Math.abs(l.x0 - t.x) <= 12 && l.top >= t.top - 20 && l.top <= t.bottom + 6);
	};
	pages.forEach((p, i) => {
		const bs = blocks[i]!;
		const texts = paras(bs);
		if (!texts.length) return;
		if (i === firstIdx) {
			// deck title: the largest text on the first page
			const max = Math.max(...texts.map(sizeOf));
			picks[i] = collectTitle(bs, bs.indexOf(texts.find((b) => sizeOf(b) >= max * 0.95)!));
			return;
		}
		const band = texts.filter((b) => b.lines[0]!.top < p.height * 0.3);
		// 2. a short text block at the deck's title place
		const placed = band.find((b) => atTitlePlace(b) && b.lines.length <= 3 && blockChars(b) <= 120 && sizeOf(b) >= info.bodySize * 0.75);
		if (placed) {
			picks[i] = collectTitle(bs, bs.indexOf(placed));
			return;
		}
		// 3. the largest text in the top band, clearly bigger than the rest of the slide
		if (band.length) {
			const max = Math.max(...band.map(sizeOf));
			const top = band.find((b) => sizeOf(b) >= max * 0.95)!;
			const body = pageBody(bs, top);
			if (!body || max >= body * 1.15 || max >= info.bodySize * 1.3) {
				picks[i] = collectTitle(bs, bs.indexOf(top));
				return;
			}
		}
		// 4. a section slide: one big line somewhere on the page
		const big = texts.filter((b) => sizeOf(b) >= info.bodySize * 1.4 && blockChars(b) <= 120);
		if (big.length) {
			const max = Math.max(...big.map(sizeOf));
			picks[i] = collectTitle(bs, bs.indexOf(big.find((b) => sizeOf(b) === max)!));
		}
	});
	pages.forEach((p, i) => {
		const title = picks[i];
		if (!title) return;
		const bs = blocks[i]!;
		const idx = bs.indexOf(title[0]!);
		const heading: Block = { kind: 'heading', level: i === firstIdx ? 1 : 2, lines: title.flatMap((b) => b.lines), page: p.num };
		bs.splice(idx, title.length, heading);
		// a title that is not the first text on the slide moves to the top
		if (idx > 0) {
			bs.splice(idx, 1);
			bs.unshift(heading);
		}
		if (i !== firstIdx) subtitle(bs, heading);
	});
}

/**
 * D14: a slide's subtitle becomes `###`, only when it is a real subtitle: the text block right after the title,
 * short (one or two lines, at most 12 words, not a sentence or a lead-in ending in ":"), directly under the title
 * (nothing else above it, a gap of at most twice its size), and the second-largest text on the slide: smaller than
 * the title and clearly bigger than every other text on the slide. Never body text, never a list item.
 */
function subtitle(bs: Block[], title: Extract<Block, { kind: 'heading' }>): void {
	const k = bs.indexOf(title);
	const cand = bs[k + 1];
	if (!cand || cand.kind !== 'para' || cand.lines.length > 2) return;
	const text = blockText(cand).trim();
	if (!wordy(text) || text.split(/\s+/).length > 12 || /[.:;,!?]$/.test(text) || /^\p{Ll}/u.test(text)) return;
	const size = sizeOf(cand);
	const tSize = dominantSize(title.lines);
	if (size >= tSize * 0.97) return;
	const tBottom = Math.max(...title.lines.map((l) => l.bottom));
	const top = cand.lines[0]!.top;
	if (top < tBottom - 2 || top - tBottom > 2 * size) return;
	const rest = bs.filter((b, j) => j > k + 1 && isText(b)) as TextBlock[];
	if (!rest.length) return;
	// nothing else on the slide sits between the title and the subtitle
	if (rest.some((b) => b.lines[0]!.top < top - 2)) return;
	const others = Math.max(...rest.map(sizeOf));
	if (size < others * 1.08) return;
	bs[k + 1] = { kind: 'heading', level: 3, lines: cand.lines, page: cand.page };
}

/** The title block plus directly following blocks of the same size (a title wrapped onto several lines). */
function collectTitle(bs: Block[], start: number): TextBlock[] {
	const t = bs[start] as TextBlock;
	const out = [t];
	const size = sizeOf(t);
	for (let j = start + 1; j < bs.length; j++) {
		const b = bs[j]!;
		if (b.kind !== 'para') break;
		const prev = out[out.length - 1]!;
		const gap = b.lines[0]!.y - prev.lines[prev.lines.length - 1]!.y;
		if (Math.abs(sizeOf(b) - size) > 0.06 * size || gap > 1.6 * size || gap <= 0) break;
		out.push(b);
	}
	return out;
}

/** Documents: rank (size, bold) styles that are bigger or bolder than the body text and map them to # … ####. */
/** Heading level from a tagged PDF's structure role (H1…H6; plain H counts as 1), else undefined. */
function roleLevel(b: TextBlock): number | undefined {
	const role = b.lines[0]?.spans.find((s) => s.text.trim())?.role;
	const m = role ? /^H([1-6])?$/.exec(role) : null;
	return m ? Number(m[1] ?? 1) : undefined;
}

/**
 * Tagged documents: blocks whose structure role is H1…H6 become headings at that level (shifted so the top level
 * used is #, capped at ####). Returns false when the document has no heading roles.
 */
function taggedHeadings(blocks: Block[][]): boolean {
	const found: Array<{ bs: Block[]; i: number; level: number }> = [];
	for (const bs of blocks)
		bs.forEach((b, i) => {
			if (b.kind !== 'para' || b.lines.length > 4) return;
			const level = roleLevel(b);
			const text = blockText(b);
			if (level !== undefined && /\p{L}/u.test(text) && text.length <= 200) found.push({ bs, i, level });
		});
	if (found.length < 2) return false;
	const min = Math.min(...found.map((f) => f.level));
	for (const f of found) {
		const b = f.bs[f.i] as TextBlock;
		f.bs[f.i] = { kind: 'heading', level: Math.min(4, f.level - min + 1), lines: b.lines, page: b.page };
	}
	return true;
}

function documentHeadings(blocks: Block[][], info: DocInfo): void {
	if (taggedHeadings(blocks)) return;
	const body = info.bodySize;
	const cand: Array<{ b: TextBlock & { kind: 'para' }; key: string; size: number; bold: boolean }> = [];
	for (const bs of blocks) {
		bs.forEach((b, i) => {
			if (b.kind !== 'para' || b.lines.length > 3) return;
			const text = blockText(b);
			if (text.length > 150 || !/\p{L}/u.test(text) || /^\p{Ll}/u.test(text)) return;
			const size = sizeOf(b);
			const bold = boldOf(b) >= 0.8;
			const mono = b.lines.every((l) => l.mono > 0.8);
			if (mono) return;
			// slightly bigger text that reads like a sentence is body text set larger, not a heading
			const bigger = size >= body * 1.15 && (size >= body * 1.3 || (b.lines.length <= 2 && !/[.,;:]$/.test(text)));
			const boldHeading = bold && size >= body * 0.95 && b.lines.length === 1 && text.length <= 90 && !/[.,;:]$/.test(text) && text.split(/\s+/).length <= 12;
			if (!bigger && !boldHeading) return;
			// a bold line directly followed by text on the same line style is a run-in heading of a paragraph: skip
			const next = bs[i + 1];
			if (!bigger && next && next.kind === 'para' && Math.abs(next.lines[0]!.y - b.lines[b.lines.length - 1]!.y) < b.lines[0]!.size * 1.3 && boldOf(next) < 0.2) return;
			cand.push({ b, key: `${Math.round(size * 2) / 2}|${bold ? 1 : 0}`, size, bold });
		});
	}
	const styles = [...new Set(cand.map((c) => c.key))]
		.map((k) => ({ k, size: Number(k.split('|')[0]), bold: k.endsWith('|1') }))
		.sort((a, b) => b.size - a.size || Number(b.bold) - Number(a.bold));
	// merge styles whose sizes are within 6% into one level
	const levelOf = new Map<string, number>();
	let level = 0;
	let prev: { size: number; bold: boolean } | null = null;
	for (const s of styles) {
		if (!prev || prev.size - s.size > prev.size * 0.06 || prev.bold !== s.bold) level++;
		levelOf.set(s.k, Math.min(4, level));
		prev = s;
	}
	for (const bs of blocks) {
		for (let i = 0; i < bs.length; i++) {
			const c = cand.find((x) => x.b === bs[i]);
			if (c) bs[i] = { kind: 'heading', level: levelOf.get(c.key) ?? 2, lines: c.b.lines, page: c.b.page };
		}
	}
}

/** Join a paragraph that continues on the next page / column (no sentence end, next starts in lower case). */
/**
 * Tables that continue onto the next page (iteration 4.3): the last block of a page is a table and the next page's first
 * paragraphs split into its columns: their lines become its rows (`continueTable`).
 */
function continueTables(all: Block[]): Block[] {
	const out: Block[] = [];
	for (let i = 0; i < all.length; i++) {
		const b = all[i]!;
		out.push(b);
		if (b.kind !== 'table' || all[i + 1]?.kind !== 'break') continue;
		let j = i + 2;
		while (j < all.length) {
			const n = all[j]!;
			if (n.kind !== 'para') break;
			const k = continueTable(b.table, n.lines);
			if (k < n.lines.length) {
				if (k > 0) n.lines = n.lines.slice(k);
				break;
			}
			j++;
		}
		// the page break stays; the paragraphs taken in are gone
		out.push(all[i + 1]!);
		i = j - 1;
	}
	return out;
}

function joinContinuations(all: Block[], info: DocInfo, pages: readonly PageData[], keep: ReadonlySet<number> = new Set()): Block[] {
	// footnotes: small text at the bottom of a page, after the body; a paragraph that continues on the next page
	// skips over them (they stay after the paragraph)
	const heightOf = new Map(pages.map((p) => [p.num, p.height]));
	const isNote = (b: Block) =>
		b.kind === 'para' && sizeOf(b) <= info.bodySize * 0.9 && b.lines[0]!.top > (heightOf.get(b.page) ?? 792) * 0.6 && /^\d{1,3}(?!\d)/.test(blockText(b));
	const out: Block[] = [];
	for (const b of all) {
		const prevIdx = (() => {
			for (let j = out.length - 1; j >= 0; j--) {
				const x = out[j]!;
				if (x.kind === 'break' || (isNote(x) && !isNote(b))) continue;
				return j;
			}
			return -1;
		})();
		const prev = prevIdx >= 0 ? out[prevIdx] : undefined;
		if (prev && prev.kind === 'para' && b.kind === 'para') {
			const pt = blockText(prev);
			const bt = blockText(b);
			const sameRegion = prev.page === b.page && prev.region === b.region;
			const apart = prev.page !== b.page && (keep.has(prev.page) || keep.has(b.page));
			if (!sameRegion && !apart && !/[.!?:;"”)]$/.test(pt) && /^\p{Ll}/u.test(bt) && Math.abs(sizeOf(prev) - sizeOf(b)) <= 0.1 * sizeOf(b)) {
				prev.lines.push(...b.lines);
				continue;
			}
		}
		out.push(b);
	}
	return out;
}

/**
 * Footnotes (documents): a small paragraph low on the page that starts with a raised mark ("¹ A definition…"),
 * whose mark also appears raised in the body text of the same page, becomes a footnote. The body mark becomes a
 * reference. Labels are the marks, made unique per document ("1", "1-p4").
 */
function footnotes(all: Block[], info: DocInfo, pages: readonly PageData[]): Block[] {
	const heightOf = new Map(pages.map((p) => [p.num, p.height]));
	const used = new Set<string>();
	const out = all.slice();
	out.forEach((b, i) => {
		if (b.kind !== 'para') return;
		const first = b.lines[0]!;
		const markSpans: Span[] = [];
		for (const sp of first.spans) {
			if (!sp.text.trim()) continue;
			if (sp.script === 'sup' && /^[\d*†‡§]{1,3}$/.test(sp.text.trim()) && !markSpans.length) markSpans.push(sp);
			break;
		}
		const mark = markSpans[0]?.text.trim();
		if (!mark || sizeOf(b) > info.bodySize * 0.92 || first.top < (heightOf.get(b.page) ?? 792) * 0.5) return;
		// the reference: the same raised mark in the body text of this page
		let ref: Span | undefined;
		for (let j = i - 1; j >= 0 && !ref; j--) {
			const o = out[j]!;
			if (o.page !== b.page) break;
			if (!('lines' in o) || o.kind === 'footnote') continue;
			for (const l of o.lines) for (const sp of l.spans) if (!ref && sp.script === 'sup' && sp.text.trim() === mark && !sp.footnote) ref = sp;
		}
		if (!ref) return;
		const label = used.has(mark) ? `${mark}-p${b.page}` : mark;
		used.add(label);
		ref.footnote = label;
		const rest = first.spans.filter((sp) => sp !== markSpans[0]);
		const k = rest.findIndex((sp) => sp.text.trim());
		const lines = [{ ...first, spans: rest.slice(Math.max(0, k)).map((sp, n) => (n === 0 ? { ...sp, spaceBefore: false } : sp)) }, ...b.lines.slice(1)];
		out[i] = { kind: 'footnote', label, mark, lines, page: b.page };
	});
	return out;
}

export interface ConvertResult {
	text: string;
	info: DocInfo;
	pages: number;
}

export interface FigureRef {
	id: string;
	page: number;
	box: Box;
}

/** Everything the renderer needs, before figures are turned into image files. */
export interface Analysis {
	blocks: Block[];
	info: DocInfo;
	curly: boolean;
	/** Document language default for the spacing tidy: French (declared, else voted over the text). */
	french: boolean;
	pages: number;
	/** Figures in reading order (for "Include images"). */
	figures: FigureRef[];
	/** Equations written as `*[Equation]*`, in reading order (rendered as images when "Include images" is on). */
	equations: EquationRef[];
	/** Pages with no text layer whose pictures became figures (iteration 4.3, `textlessPages`). */
	textless: ReadonlySet<number>;
	/** Template pictures (box signatures repeated across pages: a footer logo). */
	templates: ReadonlySet<string>;
}

export interface EquationRef {
	id: string;
	page: number;
	box: Box;
	/** The equation's text size (for the margin around it). */
	size: number;
}

/** Lines, layout, blocks and headings for the whole document. */
/** `lang`: the document's declared language (catalog `/Lang`), for the spacing tidy. */
/** A picture's box signature (4 pt grid), shared by the logo and template tests. */
export const pictureSig = (b: Box) => `${Math.round(b.x0 / 4)},${Math.round(b.y0 / 4)},${Math.round(b.x1 / 4)},${Math.round(b.y1 / 4)}`;

/** Pictures painted at the same place on ≥ 30 % of the pages (at least 3): a slide template's logo or footer art. */
export function templatePictures(pages: readonly PageData[]): Set<string> {
	const n = pages.length;
	const seen = new Map<string, number>();
	for (const p of pages) for (const k of new Set((p.imageParts ?? p.images).map(pictureSig))) seen.set(k, (seen.get(k) ?? 0) + 1);
	const out = new Set<string>();
	if (n >= 3) for (const [k, c] of seen) if (c >= Math.max(3, n * 0.3)) out.add(k);
	return out;
}

/**
 * The figures of a page with no text layer: its pictures without the template ones, overlapping pictures merged, tiny
 * ones (< 1.2 % of the page, or < 30 pt on a side) left out. A picture that fills the page is kept: it is the content.
 */
function textlessFigures(p: PageData, templates: ReadonlySet<string>): FigureElem[] {
	const pa = p.width * p.height;
	const parts = (p.imageParts ?? p.images).filter((b) => !templates.has(pictureSig(b)));
	const boxes: Box[] = [];
	for (const raw of parts) {
		const b = { x0: Math.max(0, raw.x0), y0: Math.max(0, raw.y0), x1: Math.min(p.width, raw.x1), y1: Math.min(p.height, raw.y1) };
		const hit = boxes.find((o) => Math.min(o.x1, b.x1) > Math.max(o.x0, b.x0) && Math.min(o.y1, b.y1) > Math.max(o.y0, b.y0));
		if (hit) Object.assign(hit, { x0: Math.min(hit.x0, b.x0), y0: Math.min(hit.y0, b.y0), x1: Math.max(hit.x1, b.x1), y1: Math.max(hit.y1, b.y1) });
		else boxes.push(b);
	}
	return boxes.filter((b) => area(b) >= pa * 0.012 && b.x1 - b.x0 >= 30 && b.y1 - b.y0 >= 30).map((box) => ({ kind: 'figure' as const, box, page: p.num }));
}

export function analyzePages(pages: readonly PageData[], opts: { lang?: string; blockOrder?: boolean; textlessPages?: boolean; wrappedTables?: boolean; ownPages?: ReadonlySet<number> } = {}): Analysis {
	// built-up equations first: they replace their items with one synthetic run each
	const maths = pages.map((p) => rebuildMath(p.items, p.glyphs, p.rules ?? [], p.fills ?? [], p.num, !!opts.wrappedTables));
	const lines = pages.map((p, i) => attachRadicals(buildLines(maths[i]!.items, p.num), p.rules ?? []));
	pages.forEach((p, i) => attachMarks(lines[i]!, p.marks ?? []));
	const rules = templateRules(pages).map((rs, i) => rs.filter((r) => !maths[i]!.bars.has(r)));
	for (const ls of lines) for (const l of ls) markSpaces(l);
	pages.forEach((p, i) => decorate(lines[i]!, rules[i]!, p.links ?? []));
	const prose = lines.flat().filter((l) => l.mono < 0.5);
	const info: DocInfo = { deck: isDeck(pages), bodySize: dominantSize(prose.length ? prose : lines.flat()) };
	stripRepeated(pages, lines, info);
	const figures = pictureBoxes(pages, lines);
	pages.forEach((p, i) => glyphCharts(lines, i, figures[i]!, p.num));
	const tables: TableElem[][] = pages.map((p, i) => {
		const { tables: ts, used } = ruledTables(lines[i]!, rules[i]!, p.fills ?? [], p.width, p.height);
		if (used.size) lines[i] = lines[i]!.filter((l) => !used.has(l));
		if (opts.wrappedTables) {
			// iteration 4.3: rows separated by horizontal rules only, cells wrapping over several lines
			const b = bandedTables(lines[i]!, rules[i]!);
			if (b.used.size) lines[i] = lines[i]!.filter((l) => !b.used.has(l));
			ts.push(...b.tables);
		}
		const out: TableElem[] = ts.map((table) => ({ kind: 'table' as const, box: table.box, table, page: p.num }));
		for (const t of p.ocrTables ?? []) out.push({ kind: 'table', box: { ...t.box }, table: ocrTable(t, p.num), page: p.num });
		return out;
	});
	const blocks = pages.map((p, i) => pageBlocks(readingOrder(lines[i]!, figures[i]!, tables[i]!, { blockOrder: opts.blockOrder, wrappedTables: opts.wrappedTables }), p.num, { blockOrder: opts.blockOrder }));
	if (info.deck) deckHeadings(pages, blocks, info);
	else documentHeadings(blocks, info);
	let all: Block[] = [];
	const templates = opts.textlessPages ? templatePictures(pages) : new Set<string>();
	const textless = new Set<number>();
	pages.forEach((p, i) => {
		if (i > 0) all.push({ kind: 'break', page: p.num });
		const hasText = p.items.some((it) => it.str.trim() !== '');
		if (!hasText && !p.images.length) return; // a blank page
		if (!hasText && opts.textlessPages) {
			// iteration 4.3 (D22 A): each picture of a page with no text layer is a figure (template pictures such as
			// a footer logo left out; a picture filling the page kept). Whether it is text decides the OCR note later.
			textless.add(p.num);
			figures[i] = textlessFigures(p, templates);
			all.push(...pageBlocks(readingOrder([], figures[i]!), p.num));
			return;
		}
		if (!hasText) {
			all.push({ kind: 'note', text: `Page ${p.num} has no text. Turn on OCR to read it.`, page: p.num });
			return;
		}
		all.push(...blocks[i]!);
	});
	if (!info.deck && opts.wrappedTables) all = continueTables(all);
	if (!info.deck) all = joinContinuations(all, info, pages, opts.ownPages);
	if (!info.deck) all = footnotes(all, info, pages);
	const curly = pages.some((p) => p.items.some((it) => /[‘’“”]/.test(it.str)));
	const boxOf = new Map(figures.flat().map((f) => [figureId(f.page, f.box), f]));
	const refs: FigureRef[] = [];
	for (const b of all) {
		if (b.kind !== 'figure' || !b.id) continue;
		const f = boxOf.get(b.id);
		if (f) refs.push({ id: b.id, page: f.page, box: f.box });
	}
	const equations: EquationRef[] = [];
	const seenEq = new Set<string>();
	for (const b of all)
		for (const l of 'lines' in b ? b.lines : b.kind === 'table' ? b.table.cells.flat(2) : [])
				for (const sp of l.spans) {
					const m = sp.math;
					if (m?.id && m.box && !seenEq.has(m.id)) {
						seenEq.add(m.id);
						equations.push({ id: m.id, page: l.page, box: m.box, size: sp.size });
					}
				}
	const french = documentFrench(opts.lang ?? pages.find((p) => p.lang)?.lang, all.filter(isText).map(blockText));
	return { blocks: all, info, curly, french, pages: pages.length, figures: refs, equations, textless, templates };
}

/** A table rebuilt from OCR words: each cell's items become lines like any text. */
function ocrTable(t: OcrTable, page: number): Table {
	const cells = t.cells.map((row) =>
		row.map((items) => {
			const ls = buildLines(items, page);
			for (const l of ls) markSpaces(l);
			return ls;
		})
	);
	return { box: { ...t.box }, cells, ruled: true };
}

/**
 * Pages with no text layer, read by OCR (iteration 4.3): `re` is the document analysed again with their OCR text as
 * page content (so a pasted slide's title becomes the slide's heading); only those pages' blocks are taken from it,
 * every other page keeps the blocks of `a` (OCR never changes real text, D18 rule 1).
 */
export function splicePages(a: Analysis, re: Analysis, nums: ReadonlySet<number>, firstPage: number): Analysis {
	if (!nums.size) return a;
	const fromRe = new Map<number, Block[]>();
	for (const b of re.blocks) if (b.kind !== 'break' && nums.has(b.page)) (fromRe.get(b.page) ?? fromRe.set(b.page, []).get(b.page)!).push(b);
	const out: Block[] = [...(nums.has(firstPage) ? (fromRe.get(firstPage) ?? []) : [])];
	for (const b of a.blocks) {
		if (b.kind === 'break') {
			out.push(b);
			if (nums.has(b.page)) out.push(...(fromRe.get(b.page) ?? []));
		} else if (!nums.has(b.page)) out.push(b);
	}
	const ids = new Set(out.flatMap((b) => (b.kind === 'figure' && b.id ? [b.id] : [])));
	const figures = [...a.figures.filter((f) => !nums.has(f.page)), ...re.figures.filter((f) => nums.has(f.page))].filter((f) => ids.has(f.id));
	const order = new Map([...ids].map((id, i) => [id, i]));
	figures.sort((x, y) => order.get(x.id)! - order.get(y.id)!);
	return { ...a, blocks: out, figures, equations: [...a.equations.filter((e) => !nums.has(e.page)), ...re.equations.filter((e) => nums.has(e.page))] };
}

/**
 * OCR fills pictures (D18): each read figure's placeholder is replaced by blocks built from its OCR text alone (lines,
 * reading order, paragraphs, lists, tables), at the placeholder's place. The rest of the analysis, the PDF's real
 * text with its headings and order, is untouched: OCR never replaces, trims or moves real text.
 */
export function fillFigures(a: Analysis, fills: ReadonlyArray<{ page: number; figureId?: string; items: readonly TextItem[]; tables: readonly OcrTable[] }>, blockOrder = true): Analysis {
	if (!fills.length) return a;
	const byId = new Map<string, Block[]>();
	for (const f of fills) {
		if (!f.figureId) continue;
		const lines = buildLines(f.items, f.page);
		for (const l of lines) markSpaces(l);
		const tables: TableElem[] = f.tables.map((t) => ({ kind: 'table', box: { ...t.box }, table: ocrTable(t, f.page), page: f.page }));
		byId.set(f.figureId, pageBlocks(readingOrder(lines, [], tables, { blockOrder }), f.page, { blockOrder }));
	}
	const blocks: Block[] = [];
	for (const b of a.blocks) {
		const fill = b.kind === 'figure' && b.id ? byId.get(b.id) : undefined;
		if (fill) blocks.push(...fill);
		else blocks.push(b);
	}
	return { ...a, blocks, figures: a.figures.filter((f) => !byId.has(f.id)) };
}

export function renderAnalysis(a: Analysis, opts: RenderOptions): ConvertResult {
	const blocks = opts.credits ? placeCredits(a.blocks, opts.credits.images && opts.target === 'md' ? new Set(opts.figureImages?.keys() ?? []) : null) : a.blocks;
	return { text: render({ blocks, curly: a.curly, french: a.french }, opts), info: a.info, pages: a.pages };
}

/** Turn extracted pages into Markdown / text. */
export function convertPages(pages: readonly PageData[], opts: RenderOptions): ConvertResult {
	return renderAnalysis(analyzePages(pages), opts);
}
