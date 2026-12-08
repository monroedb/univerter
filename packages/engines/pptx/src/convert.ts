/**
 * .pptx bytes → Markdown / plain text. Shared by the worker engine, the Node tests and the comparison script.
 *
 *  1. open the zip and read the deck (slide order, shapes, inherited styles), with progress and cancel per slide;
 *  2. a picture pass: OLE equations and other metafiles read as text (through the PDF engine's equation and line
 *     builders), images exported for "Include images", pictures of text found and, with OCR Always, read (D15);
 *  3. each visible slide → blocks → the PDF engine's Markdown / text writer; speaker notes after the slide.
 */
import { ConversionError } from '@univerter/core';
import {
	analyzePages,
	buildLexicon,
	cleanOcrResult,
	documentFrench,
	dropNoise,
	encodePgm,
	fillFigures,
	finishLine,
	isPictureOfText,
	looksLikeText,
	ocrItems,
	ocrSuggestion,
	pixelGridClean,
	placeCredits,
	readTable,
	render,
	rereadScripts,
	tableVerdict,
	textLikeness,
	toGray,
	blockText,
	type Analysis,
	type Block,
	type OcrEngine,
	type OcrFactory,
	type OcrMode,
	type OcrResult,
	type OcrSuggestion,
	type OcrTable,
	type PageData,
	type PictureTextRegion,
	type TextItem
} from '@univerter/engine-pdf-md/shared';
import { BREAK, buildSlide, type DiagramReport, type LineJoin, contentShapes, notesBlocks, pictureKey, type PictureResult } from './build.ts';
import { exportImage, extOf, picturePixels, type ImageDecoder } from './images.ts';
import { readCfbStream } from './cfb.ts';
import { metafileSvg, readMetafile } from './metafile.ts';
import { linearMtef, mtefOf, parseMtef, signature } from './mtef.ts';
import type { Box, Deck, Para, Shape, Slide } from './model.ts';
import { PptxPackage } from './package.ts';
import { readDeck } from './read.ts';

export type Flavor = 'gfm' | 'commonmark';

export interface ConvertPptxOptions {
	target: 'md' | 'txt';
	flavor?: Flavor;
	/** "Include images": pictures as files in `images/` (Markdown only). */
	images?: boolean;
	/** Speaker notes under each slide (default true). */
	notes?: boolean;
	/** OCR for picture-of-text slides (D15). Default 'off' here; the app's default is 'ask'. */
	ocr?: OcrMode;
	ocrLanguage?: string;
	ocrEngine?: OcrFactory;
	/** Decodes pictures to pixels (picture-of-text check, TIFF export). */
	decodeImage?: ImageDecoder;
	signal?: AbortSignal;
	onProgress?: (fraction: number, label?: string) => void;
	onWarn?: (message: string) => void;
	onSuggest?: (s: OcrSuggestion) => void;
}

export interface ImageOut {
	path: string;
	type: string;
	bytes: Uint8Array;
}

export interface PptxReport {
	/** Picture-of-text regions found: slide numbers. */
	detected: number[];
	/** Regions OCR read (slide, words). */
	/**
	 * Regions OCR read: slide, words, whether a table, the mean word confidence (0–100), the share of cells (tables) or
	 * words (text) that are garbage, and whether a table was judged unreadable (written as `*[Table image]*`).
	 */
	read: Array<{ slide: number; words: number; table?: boolean; conf: number; garbage: number; low?: boolean }>;
	/** Regions OCR'd but not confirmed as text. */
	rejected: number[];
	/** OLE / metafile pictures read as text (equations and the like). */
	metafileText: number;
	/** Typed exponents written as scripts (`(1 + r )t` → `(1 + r)<sup>t</sup>`): slide and the text before / after. */
	exponents: Array<{ slide: number; before: string; after: string }>;
	/** Lines one sentence was broken across, joined. */
	joins: LineJoin[];
	/** Drawings whose labels were gathered into one line. */
	diagrams: DiagramReport[];
	/** WMF / EMF pictures on visible slides (OLE previews included). */
	metafiles: { wmf: number; emf: number };
	/** OLE objects on visible slides by programme id. */
	ole: Record<string, number>;
	/** OLE equations (Equation Editor, MathType): read as text, drawn as an image, or left as `*[Equation]*`. */
	equations: { text: number; image: number; placeholder: number; /** of `text`: read from MTEF */ mtef: number };
	/** Each OLE equation: its slide, programme id, outcome and (when read) its plain text. */
	equationList: Array<{ slide: number; progId: string; outcome: 'text' | 'image' | 'placeholder'; text?: string }>;
}

export interface ConvertPptxResult {
	text: string;
	images: ImageOut[];
	slides: number;
	hidden: number;
	report: PptxReport;
}

const cancelled = () => new ConversionError('cancelled');
const area = (b: Box) => Math.max(0, b.x1 - b.x0) * Math.max(0, b.y1 - b.y0);
const overlap = (a: Box, b: Box) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));

/** OLE objects whose preview is text (equations, embedded documents and sheets). Charts are charts. */
const TEXT_OLE = /^(?:Equation|MathType|Word\.|Excel\.|PowerPoint\.|Package)/i;
const CHART_OLE = /^(?:MSGraph\.Chart|Excel\.Chart)/i;
/** Equation objects: Microsoft Equation 3.0 (`Equation.3`), MathType (`Equation.DSMT4`…), anything named so. */
const EQUATION_OLE = /^(?:Equation|MathType)|DSMT/i;

/** A picture big enough to be content: ≥ 1.2 % of the slide and ≥ 30 pt on each side (smaller: an icon, a logo). */
const isContent = (b: Box, W: number, H: number) => area(b) >= W * H * 0.012 && b.x1 - b.x0 >= 30 && b.y1 - b.y0 >= 30;

const paraText = (paras: readonly Para[]) => paras.map((p) => p.runs.map((r) => (r.kind === 'text' ? r.text : r.kind === 'math' ? r.txt : ' ')).join('')).join(' ');

/** Metafile text → the PDF engine's blocks for that picture alone (equations rebuilt, lines, paragraphs). */
function metafileBlocks(bytes: Uint8Array, box: Box, slide: number, W: number, H: number, equation = false): Block[] | null {
	const m = readMetafile(bytes, box);
	if (!m || !m.text.items.length) return null;
	// an equation whose preview scatters its glyphs over records reads scrambled: not trusted (placeholder instead)
	if (equation && m.text.scattered) return null;
	const page: PageData = { num: slide, width: W, height: H, items: m.text.items, images: [], glyphs: m.text.glyphs, rules: m.text.rules };
	const a = analyzePages([page]);
	const blocks = a.blocks.filter((b) => b.kind !== 'break' && b.kind !== 'figure');
	// one picture's text never makes headings: it is part of the slide's body
	return blocks.map((b) => (b.kind === 'heading' ? { kind: 'para', lines: b.lines, page: slide, region: 0 } : { ...b, page: slide })) as Block[];
}

/** One line of an equation's linear text as a paragraph holding one rebuilt-equation span. */
function mathPara(m: { md: string; txt: string }, slide: number): Block {
	const span = { text: m.txt, x0: 0, x1: Math.max(1, m.txt.length) * 9, y: 0, size: 18, font: { name: 'Cambria Math', bold: false, italic: false, mono: false, symbol: false }, math: { md: m.md, txt: m.txt } };
	return { kind: 'para', lines: [finishLine([span], slide)], page: slide, region: 0 };
}

/**
 * An OLE equation from its MTEF ("Equation Native"): the exact structure. Confidence check: it must parse to the end
 * with only templates we know, and its letters and digits must agree (≥ 85 % both ways) with what the preview draws,
 * when the preview has text. Null when any of that fails.
 */
function mtefBlocks(pkg: PptxPackage, oleData: string | undefined, previewText: string, slide: number): Block[] | null {
	if (!oleData) return null;
	const bin = pkg.media(oleData);
	const stream = bin ? readCfbStream(bin, 'Equation Native') : null;
	const data = stream ? mtefOf(stream) : null;
	const parsed = data ? parseMtef(data) : null;
	const lines = parsed ? linearMtef(parsed) : null;
	if (!lines?.length) return null;
	const mine = signature(lines.map((l) => l.txt).join(' '));
	const theirs = signature(previewText);
	if (theirs.length) {
		const both = bagOverlap(mine, theirs);
		if (both < 0.85 * theirs.length || both < 0.85 * mine.length) return null;
	}
	return lines.map((l) => mathPara(l, slide));
}

/** Multiset intersection size. */
function bagOverlap(a: readonly string[], b: readonly string[]): number {
	const m = new Map<string, number>();
	for (const x of a) m.set(x, (m.get(x) ?? 0) + 1);
	let n = 0;
	for (const x of b) {
		const k = m.get(x) ?? 0;
		if (k > 0) {
			n++;
			m.set(x, k - 1);
		}
	}
	return n;
}

interface Region extends PictureTextRegion {
	key: string;
}

/** Slide text as positioned items, for the OCR clean-up lexicon (the document's own words). */
function lexiconPages(deck: Deck, slides: readonly Slide[]): PageData[] {
	return slides.map((s) => {
		const items: TextItem[] = [];
		for (const sh of s.shapes) {
			const texts = sh.kind === 'text' ? [paraText(sh.paras)] : sh.kind === 'table' ? sh.rows.flat().map((c) => paraText(c.paras)) : [];
			for (const t of texts) if (t.trim()) items.push({ str: t, x: sh.box.x0, y: sh.box.y0, w: 1, size: 12, font: { name: 'x', bold: false, italic: false, mono: false, symbol: false } });
		}
		return { num: s.num, width: deck.width, height: deck.height, items, images: [] };
	});
}

const stubAnalysis = (page: number, id: string, box: Box): Analysis => ({
	blocks: [{ kind: 'figure', page, id }],
	info: { deck: true, bodySize: 18 },
	curly: false,
	french: false,
	pages: 1,
	figures: [{ id, page, box }],
	equations: [],
	textless: new Set(),
	templates: new Set()
});

/**
 * A typed exponent (PPTX only): on a line with "=", a bracketed expression holding an arithmetic operator followed
 * directly by one letter or one or two digits, then a space, punctuation or the line's end — "(1 + r )t" — is that
 * expression raised to it: `(1 + r)<sup>t</sup>` (plain text `(1 + r)^t`). The space before ")" goes too.
 */
const TYPED_EXP = /\(([^()\n]*?[+\-−×*/][^()\n]*?)\s*\)([A-Za-z]|\d{1,2})(?=[\s.,;:!?]|$)/gu;
function typedExponents(text: string, md: boolean, slide: number, fired: PptxReport['exponents']): string {
	return text
		.split('\n')
		.map((line) => {
			if (!line.includes('=') || /\]\(|https?:/.test(line)) return line;
			return line.replace(TYPED_EXP, (all, inner: string, exp: string, at: number) => {
				const out = `(${inner.trimEnd()})${md ? `<sup>${exp}</sup>` : `^${exp}`}`;
				fired.push({ slide, before: line.slice(Math.max(0, at - 20), at + all.length + 15), after: out });
				return out;
			});
		})
		.join('\n');
}

/** Turn `a:br` markers into Markdown hard breaks (`\` + newline) or plain newlines, keeping list indentation. */
function hardBreaks(text: string, md: boolean): string {
	if (!text.includes(BREAK)) return text;
	return text
		.split('\n')
		.map((line) => {
			if (!line.includes(BREAK)) return line;
			const lead = /^(\s*(?:>\s?)?(?:[-*+]\s+|\d{1,9}[.)]\s+)?)/.exec(line)![1]!;
			const indent = lead.replace(/[^\s>]/g, ' ');
			const parts = line.slice(lead.length).split(BREAK).map((s) => s.trim()).filter(Boolean);
			const esc = (s: string) => (md ? s.replace(/^([#>+|])/, '\\$1').replace(/^([-*])(?=\s|$)/, '\\$1').replace(/^(\d{1,9})([.)])(?=\s|$)/, '$1\\$2') : s);
			return lead + parts.map((s, i) => (i ? indent + esc(s) : s)).join(md ? '\\\n' : '\n');
		})
		.join('\n');
}

export async function convertPptx(data: Uint8Array, o: ConvertPptxOptions): Promise<ConvertPptxResult> {
	const check = () => {
		if (o.signal?.aborted) throw cancelled();
	};
	const md = o.target === 'md';
	const pkg = PptxPackage.open(data);
	check();
	const deck = readDeck(pkg, (i, n) => {
		check();
		o.onProgress?.((i / Math.max(1, n)) * 0.6, `Slide ${i + 1} of ${n}`);
	});
	if (!deck.slides.length) throw new ConversionError('corrupt-input', 'This presentation has no slides.');
	const slides = deck.slides.filter((s) => !s.hidden);
	const hidden = deck.slides.length - slides.length;
	if (hidden) o.onWarn?.(`${hidden} hidden ${hidden === 1 ? 'slide was' : 'slides were'} left out, as PowerPoint does when it saves a PDF.`);
	const W = deck.width;
	const H = deck.height;
	const report: PptxReport = { detected: [], read: [], rejected: [], metafileText: 0, metafiles: { wmf: 0, emf: 0 }, ole: {}, exponents: [], joins: [], diagrams: [], equations: { text: 0, image: 0, placeholder: 0, mtef: 0 }, equationList: [] };
	const equationSvgs = new Map<string, string>();

	// ---- picture pass
	const pictures = new Map<string, PictureResult>();
	const regions: Region[] = [];
	const mode = o.ocr ?? 'off';
	const exportable = new Map<string, { media: string; box: Box; crop?: { l: number; t: number; r: number; b: number } }>();
	for (let si = 0; si < slides.length; si++) {
		check();
		const s = slides[si]!;
		o.onProgress?.(0.6 + (si / slides.length) * 0.25, `Pictures on slide ${si + 1} of ${slides.length}`);
		const shapes = contentShapes(s, W, H);
		const texts = shapes.filter((x): x is Extract<Shape, { kind: 'text' }> => x.kind === 'text');
		for (const sh of shapes) {
			if (sh.kind !== 'picture') continue;
			const key = pictureKey(s.num, sh.z);
			const ext = sh.media ? extOf(sh.media) : '';
			if (ext === 'wmf' || ext === 'emf') report.metafiles[ext]++;
			if (sh.ole) report.ole[sh.ole] = (report.ole[sh.ole] ?? 0) + 1;
			const equation = !!sh.ole && EQUATION_OLE.test(sh.ole);
			if (sh.ole && CHART_OLE.test(sh.ole)) {
				pictures.set(key, { kind: 'chart' });
				continue;
			}
			// equations: their MTEF first (exact structure), checked against what the preview draws
			if (equation) {
				const bytes = sh.media && (ext === 'wmf' || ext === 'emf') ? pkg.media(sh.media) : null;
				const preview = bytes ? readMetafile(bytes, sh.box) : null;
				const blocks = mtefBlocks(pkg, sh.oleData, (preview?.text.items ?? []).map((it) => it.str).join(' '), s.num);
				if (blocks) {
					pictures.set(key, { kind: 'blocks', blocks });
					report.equations.text++;
					report.equations.mtef++;
					report.equationList.push({ slide: s.num, progId: sh.ole!, outcome: 'text', text: render({ blocks, curly: false }, { target: 'txt', flavor: 'gfm', pageBreaks: 'none' }).trim() });
					continue;
				}
			}
			// metafiles: their text (equations above all) is read like the PDF engine reads the same drawing
			if (sh.media && (ext === 'wmf' || ext === 'emf') && (!sh.ole || TEXT_OLE.test(sh.ole))) {
				const bytes = pkg.media(sh.media);
				const blocks = bytes ? metafileBlocks(bytes, sh.box, s.num, W, H, equation) : null;
				if (blocks?.length) {
					pictures.set(key, { kind: 'blocks', blocks });
					report.metafileText++;
					if (equation) {
						report.equations.text++;
						report.equationList.push({ slide: s.num, progId: sh.ole!, outcome: 'text', text: render({ blocks, curly: false }, { target: 'txt', flavor: 'gfm', pageBreaks: 'none' }).trim() });
					}
					continue;
				}
			}
			// an equation whose preview holds no readable text: never silence. "Include images" draws the preview as SVG;
			// otherwise (and when it cannot be drawn) the PDF engine's `*[Equation]*` placeholder
			if (equation) {
				const id = `eq-${key}`;
				const bytes = sh.media && (ext === 'wmf' || ext === 'emf') && o.images && md ? pkg.media(sh.media) : null;
				const w = sh.box.x1 - sh.box.x0;
				const h = sh.box.y1 - sh.box.y0;
				const svg = bytes && w > 0 && h > 0 ? metafileSvg(bytes, w * 2, h * 2) : null;
				if (svg) {
					equationSvgs.set(id, svg);
					report.equations.image++;
				} else report.equations.placeholder++;
				report.equationList.push({ slide: s.num, progId: sh.ole!, outcome: svg ? 'image' : 'placeholder' });
				pictures.set(key, { kind: 'equation', id });
				continue;
			}
			if (!sh.ole && !isContent(sh.box, W, H)) {
				pictures.set(key, { kind: 'skip' });
				continue;
			}
			if (sh.media) exportable.set(key, { media: sh.media, box: sh.box, ...(sh.crop ? { crop: sh.crop } : {}) });
			// picture-of-text candidates (D15): big enough, little real text over them, never OLE previews
			if (mode === 'off' || sh.ole || !sh.media || !o.decodeImage) continue;
			if (area(sh.box) < W * H * 0.08 || sh.box.x1 - sh.box.x0 < W * 0.2 || sh.box.y1 - sh.box.y0 < H * 0.12) continue;
			const over = texts.filter((t) => overlap(t.box, sh.box) > 0.5 * Math.max(1, area(t.box))).reduce((n, t) => n + paraText(t.paras).replace(/\s+/g, '').length, 0);
			if (over > 40) continue;
			const bytes = pkg.media(sh.media);
			if (!bytes) continue;
			const px = await picturePixels(bytes, ext, sh.crop, o.decodeImage);
			check();
			if (!px) continue;
			const gray = toGray(px.rgb, px.width, px.height);
			const stats = textLikeness(gray, px.width, px.height, px.colours);
			const region: Region = { key, page: s.num, figureId: `pptx:${key}`, box: sh.box, scanned: false, stats, gray, width: px.width, height: px.height, scale: px.width / Math.max(1, sh.box.x1 - sh.box.x0) };
			if (stats.verdict && isPictureOfText(stats)) regions.push(region);
			else if (tableVerdict(stats, px.width, px.height) && pixelGridClean(gray, px.width, px.height, { x0: 0, y0: 0, x1: px.width, y1: px.height })) {
				stats.table = true;
				regions.push({ ...region, kind: 'table', parts: [{ x0: 0, y0: 0, x1: px.width, y1: px.height }] });
			}
		}
	}
	report.detected = [...new Set(regions.map((r) => r.page))];
	if (regions.length) {
		const read = mode === 'always' && o.ocrEngine ? await readRegions(regions, lexiconPages(deck, slides), o, report) : null;
		if (!read) {
			if (mode === 'ask' || !o.ocrEngine) o.onSuggest?.(ocrSuggestion(report.detected, true, regions.length));
			for (const r of regions) pictures.set(r.key, { kind: 'unread' });
		} else for (const [key, blocks] of read) pictures.set(key, blocks === 'table-image' ? { kind: 'tableImage' } : { kind: 'blocks', blocks });
	}

	// ---- slides → blocks
	check();
	o.onProgress?.(0.92, 'Building Markdown');
	const built = [];
	let deckTitle = true;
	for (const s of slides) {
		const b = buildSlide(s, { width: W, height: H, deckTitle, pictures, joins: report.joins, diagrams: report.diagrams });
		if (b.titled) deckTitle = false;
		built.push({ slide: s, ...b, notes: o.notes === false ? [] : notesBlocks(s.notes, s.num, report.joins) });
	}

	// ---- images ("Include images", Markdown only)
	const images: ImageOut[] = [];
	const figureImages = new Map<string, string>();
	const equationImages = new Map<string, string>();
	if (o.images && md) {
		const byMedia = new Map<string, string>();
		let n = 0;
		for (const b of built)
			for (const f of b.figures) {
				check();
				const src = exportable.get(f.key);
				if (!src || pictures.get(f.key)?.kind === 'unread') continue;
				const id = src.crop ? `${src.media}#${JSON.stringify(src.crop)}` : src.media;
				const have = byMedia.get(id);
				if (have) {
					figureImages.set(f.id, have);
					continue;
				}
				const bytes = pkg.media(src.media);
				const out = bytes ? await exportImage(bytes, extOf(src.media), src.box, o.decodeImage, src.crop) : null;
				if (!out) continue;
				const path = `images/figure-${++n}.${out.ext}`;
				images.push({ path, type: out.type, bytes: out.bytes });
				byMedia.set(id, path);
				figureImages.set(f.id, path);
			}
		// equations drawn from their previews, numbered in reading order like the PDF engine's rendered equations
		let k = 0;
		for (const b of built)
			for (const blk of b.blocks)
				for (const l of 'lines' in blk ? blk.lines : [])
					for (const sp of l.spans) {
						const svg = sp.math?.id ? equationSvgs.get(sp.math.id) : undefined;
						if (!svg || equationImages.has(sp.math!.id!)) continue;
						const path = `images/equation-${++k}.svg`;
						images.push({ path, type: 'image/svg+xml', bytes: new TextEncoder().encode(svg) });
						equationImages.set(sp.math!.id!, path);
					}
	}

	// ---- render
	const allText = built.flatMap((b) => [...b.blocks, ...b.notes]).filter((x): x is Extract<Block, { lines: unknown }> => 'lines' in x);
	const curly = allText.some((b) => /[‘’“”]/.test(blockText(b)));
	const french = documentFrench(undefined, allText.map(blockText));
	const opts = { target: o.target, flavor: o.flavor ?? 'gfm', pageBreaks: 'none' as const, figureImages, ...(equationImages.size ? { equationImages } : {}) };
	const pictureIds = new Set(figureImages.keys());
	const tableImages = new Set([...pictures].filter(([, r]) => r.kind === 'tableImage').map(([k]) => `pptx:${k}`));
	const parts: string[] = [];
	for (const b of built) {
		// a table picture OCR could not read cleanly: its picture with images on, else `*[Table image]*`
		const shown = b.blocks.map((x): Block => (x.kind === 'figure' && x.id && tableImages.has(x.id) && !figureImages.has(x.id) ? { kind: 'note', text: 'Table image', page: x.page } : x));
		const blocks = placeCredits(shown, o.images && md ? pictureIds : null);
		let text = blocks.length ? typedExponents(hardBreaks(render({ blocks, curly, french }, opts), md).trim(), md, b.slide.num, report.exponents) : '';
		if (b.notes.length) {
			const notes = typedExponents(hardBreaks(render({ blocks: b.notes, curly, french }, { ...opts, figureImages: new Map() }), md).trim(), md, b.slide.num, report.exponents);
			const block = md ? ['> **Notes**', '>', ...notes.split('\n').map((l) => (l ? `> ${l}` : '>'))].join('\n') : `Notes:\n${notes}`;
			text = text ? `${text}\n\n${block}` : block;
		}
		if (text) parts.push(text);
	}
	o.onProgress?.(1);
	return { text: parts.length ? parts.join('\n\n') + '\n' : '', images, slides: slides.length, hidden, report };
}

/** A table read by OCR is trusted only with this mean word confidence … */
const TABLE_MIN_CONF = 75;
/** … and at most this share of garbage cells. */
const TABLE_MAX_GARBAGE = 0.2;

/** A word or number as OCR should read it: "0.045", "$1,000", "(4%)", "-.015", "Year", "S&P/TSX". */
const REAL_TOKEN = /^(?:[(\-−+$€£]*\.?\d[\d.,]*%?\)?|[\p{L}][\p{L}'’.&/-]*[.,:;]?)$/u;

/** Share of non-empty texts that are garbage: mostly symbols and brackets, or mostly not words or numbers. */
export function garbageShare(texts: readonly string[]): number {
	const filled = texts.map((t) => t.trim()).filter(Boolean);
	if (!filled.length) return 0;
	const bad = filled.filter((t) => {
		const tokens = t.split(/\s+/);
		const real = tokens.filter((k) => REAL_TOKEN.test(k)).length;
		if (real === tokens.length) return false;
		const alnum = (t.match(/[\p{L}\p{N}]/gu) ?? []).length;
		return alnum / [...t.replace(/\s+/g, '')].length < 0.6 || real < tokens.length / 2;
	}).length;
	return bad / filled.length;
}

/** OCR every picture-of-text region (text first, then tables, as the PDF engine does); null when OCR cannot start. */
async function readRegions(regions: readonly Region[], lexPages: PageData[], o: ConvertPptxOptions, report: PptxReport): Promise<Map<string, Block[] | 'table-image'> | null> {
	let engine: OcrEngine;
	o.onProgress?.(0.86, 'Loading OCR');
	try {
		// start-up steps ("language data 40%") are progress too, so a slow download is never taken for a stall (D25)
		engine = await o.ocrEngine!(o.ocrLanguage || 'eng', (step) => o.onProgress?.(0.86, `Loading OCR (${step})`));
	} catch (e) {
		o.onWarn?.(`OCR could not start, so pictures of text were not read (${e instanceof Error ? e.message : String(e)}).`);
		return null;
	}
	const lex = buildLexicon(lexPages, o.ocrLanguage || 'eng');
	const clean = (res: OcrResult, page: number) => void cleanOcrResult(lex, res, page);
	const out = new Map<string, Block[] | 'table-image'>();
	const ordered = [...regions.filter((r) => r.kind !== 'table'), ...regions.filter((r) => r.kind === 'table')];
	// While tesseract works on a picture, repeat the current progress: a heartbeat for the queue's stall watchdog (D25;
	// a long but healthy recognition is not a hang). Same fraction and label, so nothing on screen changes.
	let beat: [number, string] = [0.86, 'Reading pictures (OCR)'];
	engine.onActivity?.(() => o.onProgress?.(beat[0], beat[1]));
	try {
		for (let i = 0; i < ordered.length; i++) {
			if (o.signal?.aborted) throw cancelled();
			const r = ordered[i]!;
			beat = [0.86 + (0.06 * i) / ordered.length, `Reading picture ${i + 1} of ${ordered.length} (OCR)`];
			o.onProgress?.(beat[0], beat[1]);
			let items: TextItem[] = [];
			let tables: OcrTable[] = [];
			if (r.kind === 'table') {
				const tr = await readTable(engine, r, [], (res) => clean(res, r.page));
				if (!tr) {
					report.rejected.push(r.page);
					continue;
				}
				items = tr.items;
				tables = tr.tables;
				// confidence: tesseract's mean word confidence, and the share of cells that are not words or numbers
				const cells = tables.flatMap((t) => t.cells.flat().map((c) => c.map((it) => it.str).join(' ')));
				const garbage = garbageShare(cells);
				const low = tr.conf < TABLE_MIN_CONF || garbage > TABLE_MAX_GARBAGE;
				report.read.push({ slide: r.page, words: items.length, table: true, conf: Math.round(tr.conf), garbage: Math.round(garbage * 100) / 100, ...(low ? { low } : {}) });
				if (low) {
					out.set(r.key, 'table-image');
					continue;
				}
				out.set(r.key, fillFigures(stubAnalysis(r.page, r.figureId!, r.box), [{ page: r.page, figureId: r.figureId!, items, tables }]).blocks);
				continue;
			} else {
				const res = dropNoise(await engine.recognize(encodePgm(r.gray, r.width, r.height)));
				if (!looksLikeText(res)) {
					report.rejected.push(r.page);
					continue;
				}
				await rereadScripts(engine, res, r);
				clean(res, r.page);
				items = ocrItems(res, r, []);
				report.read.push({ slide: r.page, words: items.length, conf: Math.round(res.conf), garbage: Math.round(garbageShare(res.lines.flatMap((l) => l.words.map((w) => w.text))) * 100) / 100 });
			}
			const blocks = fillFigures(stubAnalysis(r.page, r.figureId!, r.box), [{ page: r.page, figureId: r.figureId!, items, tables }]).blocks;
			out.set(r.key, blocks);
		}
	} finally {
		engine.onActivity?.(undefined);
		await engine.terminate().catch(() => undefined);
	}
	return out;
}
