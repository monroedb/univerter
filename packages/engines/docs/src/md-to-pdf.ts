/// <reference path="./vendor.d.ts" />
/**
 * Markdown → PDF with pdfmake (MIT; pdfkit + a layout engine): real text (selectable, searchable), headings with
 * PDF destinations, lists, GFM tables, fenced code, block quotes, page numbers, A4/Letter, serif or sans.
 *
 * Fonts are embedded (subsetted by pdfkit) from WOFF2 files served from our own origin: Source Serif 4 /
 * Source Sans 3 / Source Code Pro (OFL), fetched per Unicode subset only when the document uses it. pdfmake's URL
 * access policy denies every network fetch; images are only taken from `data:` URLs in the Markdown (remote or
 * relative images become an "[alt]" placeholder, since nothing may leave the device).
 */
import { ConversionError } from '@univerter/core';
import { FONT_URLS, type FontFamilyId, type FontStyleId } from './fonts.generated.ts';
import { buildLayout, imageHrefs, lexMarkdown, type FontUse, type Paper, type ResolvedImage, type Typeface } from './pdf-layout.ts';

type PdfMake = typeof import('pdfmake/build/pdfmake.js').default;
let pdfMakePromise: Promise<PdfMake> | undefined;

function loadPdfMake(): Promise<PdfMake> {
	pdfMakePromise ??= import('pdfmake/build/pdfmake.js')
		.then((m) => {
			const pdfMake = ((m as { default?: PdfMake }).default ?? (m as unknown as PdfMake)) as PdfMake;
			pdfMake.setUrlAccessPolicy(() => false);
			pdfMake.setLocalAccessPolicy?.(() => false);
			return pdfMake;
		})
		.catch((e) => {
			pdfMakePromise = undefined;
			throw new ConversionError('engine-load-failed', undefined, { detail: String(e) });
		});
	return pdfMakePromise;
}

const fontFiles = new Map<string, Promise<void>>();
const fileName = (family: FontFamilyId, subset: string, style: FontStyleId) => `${family}-${subset}-${style}.woff`;

function ensureFontFile(pdfMake: PdfMake, family: FontFamilyId, subset: string, style: FontStyleId): Promise<void> {
	const name = fileName(family, subset, style);
	let p = fontFiles.get(name);
	if (!p) {
		const url = FONT_URLS[family][subset]?.[style];
		if (!url) return Promise.resolve();
		p = fetch(new URL(url, self.location.href))
			.then(async (res) => {
				if (!res.ok) throw new Error(`HTTP ${res.status}`);
				pdfMake.sharedVirtualfs.writeFileSync(name, new Uint8Array(await res.arrayBuffer()));
			})
			.catch((e) => {
				fontFiles.delete(name);
				throw new ConversionError('engine-load-failed', "The PDF fonts couldn't be loaded. If you're offline, connect once so they can be saved.", {
					detail: `${name}: ${String(e)}`
				});
			});
		fontFiles.set(name, p);
	}
	return p;
}

/** Load every font file the layout uses (plus each family/subset's regular face) and describe them for pdfmake. */
async function prepareFonts(pdfMake: PdfMake, uses: FontUse[]): Promise<Record<string, Record<string, string>>> {
	const descriptors: Record<string, Record<string, string>> = {};
	const loads: Promise<void>[] = [];
	const families = new Map<string, { family: FontFamilyId; subset: string }>();
	for (const u of uses) families.set(`${u.family}-${u.subset}`, u);
	for (const [key, { family, subset }] of families) {
		const has = (style: FontStyleId) => Boolean(FONT_URLS[family][subset]?.[style]);
		const pick = (style: FontStyleId, fallback: FontStyleId) => (has(style) ? style : fallback);
		const styles = {
			normal: '400-normal' as FontStyleId,
			bold: pick('700-normal', '400-normal'),
			italics: pick('400-italic', '400-normal'),
			bolditalics: pick('700-italic', pick('700-normal', '400-normal'))
		};
		descriptors[key] = Object.fromEntries(Object.entries(styles).map(([k, s]) => [k, fileName(family, subset, s)]));
		const needed = new Set<FontStyleId>(['400-normal']);
		for (const u of uses) if (u.family === family && u.subset === subset) needed.add(styles[u.style === '700-normal' ? 'bold' : u.style === '400-italic' ? 'italics' : u.style === '700-italic' ? 'bolditalics' : 'normal']);
		for (const s of needed) loads.push(ensureFontFile(pdfMake, family, subset, s));
	}
	await Promise.all(loads);
	return descriptors;
}

/** data: image → PNG/JPEG data URL + pixel size (other formats are re-encoded to PNG in the worker). */
async function resolveImage(href: string): Promise<ResolvedImage | null> {
	const m = /^data:(image\/(?:png|jpe?g|gif|webp|avif|bmp));base64,/i.exec(href.trim());
	if (!m || typeof createImageBitmap !== 'function') return null;
	try {
		const bytes = Uint8Array.from(atob(href.slice(m[0].length).replace(/\s+/g, '')), (c) => c.charCodeAt(0));
		const type = m[1]!.toLowerCase().replace('jpg', 'jpeg');
		const bitmap = await createImageBitmap(new Blob([bytes], { type }));
		const { width, height } = bitmap;
		if (type === 'image/png' || type === 'image/jpeg') {
			bitmap.close();
			return { dataUrl: href.trim(), width, height };
		}
		const canvas = new OffscreenCanvas(width, height);
		canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
		bitmap.close();
		const png = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
		let bin = '';
		for (let i = 0; i < png.length; i += 0x8000) bin += String.fromCharCode(...png.subarray(i, i + 0x8000));
		return { dataUrl: `data:image/png;base64,${btoa(bin)}`, width, height };
	} catch {
		return null;
	}
}

export interface MdToPdfOptions {
	readonly paper: Paper;
	readonly typeface: Typeface;
	readonly title: string;
	readonly signal: AbortSignal;
	readonly onProgress: (fraction: number, label?: string) => void;
}

export async function markdownToPdf(md: string, opts: MdToPdfOptions): Promise<Uint8Array> {
	const tokens = lexMarkdown(md);
	opts.onProgress(0.05, 'Reading Markdown');
	const images = new Map<string, ResolvedImage>();
	for (const href of imageHrefs(tokens)) {
		if (opts.signal.aborted) throw new ConversionError('cancelled');
		const img = await resolveImage(href);
		if (img) images.set(href, img);
	}
	const layout = buildLayout(tokens, { paper: opts.paper, typeface: opts.typeface, title: opts.title, images });
	opts.onProgress(0.15, 'Loading fonts');
	const pdfMake = await loadPdfMake();
	const fonts = await prepareFonts(pdfMake, layout.fonts);
	if (opts.signal.aborted) throw new ConversionError('cancelled');
	opts.onProgress(0.3, 'Laying out pages');
	pdfMake.fonts = fonts;
	pdfMake.progressCallback = (f: number) => opts.onProgress(0.3 + 0.65 * f, 'Writing PDF');
	try {
		const out = await pdfMake.createPdf(layout.doc).getBuffer();
		return out instanceof Uint8Array ? out : new Uint8Array(out as ArrayBuffer);
	} catch (e) {
		if (opts.signal.aborted) throw new ConversionError('cancelled');
		throw e;
	} finally {
		pdfMake.progressCallback = undefined;
	}
}
