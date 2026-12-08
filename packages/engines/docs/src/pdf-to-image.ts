/**
 * PDF → PNG/JPG, one image per page, rendered by pdf.js onto an OffscreenCanvas inside the engine's worker.
 *
 * pdf.js normally expects a DOM: here it gets an OffscreenCanvas factory, a no-op SVG-filter factory (the same
 * fallback pdf.js uses under Node; only exotic transfer-function/luminosity effects differ) and a minimal
 * `ownerDocument` exposing the worker's FontFaceSet so embedded fonts render as real fonts.
 * Huge pages are scaled down to stay under MAX_PIXELS / MAX_SIDE instead of crashing the tab.
 */
import { ConversionError, parsePageRange, replaceExtension, splitName, type OutputFile } from '@univerter/core';
import { docsAssets } from './assets.ts';

/** ~4 bytes per pixel: 40 MP ≈ 160 MB of canvas. Browsers refuse canvases above ~268 MP or 16k–32k per side. */
export const MAX_PIXELS = 40_000_000;
export const MAX_SIDE = 16_000;

type PdfJs = typeof import('pdfjs-dist/legacy/build/pdf.mjs');
let pdfjsPromise: Promise<PdfJs> | undefined;

function loadPdfJs(): Promise<PdfJs> {
	pdfjsPromise ??= import('pdfjs-dist/legacy/build/pdf.mjs').catch((e) => {
		pdfjsPromise = undefined;
		throw new ConversionError('engine-load-failed', undefined, { detail: String(e) });
	});
	return pdfjsPromise;
}

class OffscreenCanvasFactory {
	create(width: number, height: number) {
		if (width <= 0 || height <= 0) throw new Error('Invalid canvas size');
		const canvas = new OffscreenCanvas(width, height);
		return { canvas, context: canvas.getContext('2d', { willReadFrequently: true }) };
	}
	reset(cc: { canvas: OffscreenCanvas | null }, width: number, height: number) {
		if (!cc.canvas) throw new Error('Canvas is not specified');
		cc.canvas.width = width;
		cc.canvas.height = height;
	}
	destroy(cc: { canvas: OffscreenCanvas | null; context: unknown }) {
		if (cc.canvas) cc.canvas.width = cc.canvas.height = 0;
		cc.canvas = null;
		cc.context = null;
	}
	getNoAlphaContext(canvas: OffscreenCanvas) {
		return canvas.getContext('2d', { alpha: false, willReadFrequently: true });
	}
}

class NoFilterFactory {
	addFilter() { return 'none'; }
	addHCMFilter() { return 'none'; }
	addAlphaFilter() { return 'none'; }
	addLuminosityFilter() { return 'none'; }
	addKnockoutFilter() { return 'none'; }
	addHighlightHCMFilter() { return 'none'; }
	addSelectionHCMFilter() { return 'none'; }
	addSelectionFilter() { return 'none'; }
	createSelectionStyle() { return null; }
	destroy() {}
}

/** The bits of `document` pdf.js touches when it is handed an explicit ownerDocument. */
function workerDocument(): object | undefined {
	const fonts = (self as unknown as { fonts?: FontFaceSet }).fonts;
	if (!fonts) return undefined;
	return {
		fonts,
		createElement(tag: string) {
			if (tag === 'canvas') return new OffscreenCanvas(1, 1);
			throw new Error(`no DOM in a worker (<${tag}>)`);
		}
	};
}

export interface PdfToImageOptions {
	readonly format: 'png' | 'jpg';
	readonly dpi: number;
	readonly pages: string;
	readonly quality: number;
	readonly signal: AbortSignal;
	readonly onProgress: (fraction: number, label?: string) => void;
}

function mapPdfError(e: unknown): unknown {
	const name = (e as { name?: string } | null)?.name ?? '';
	const msg = e instanceof Error ? e.message : String(e);
	if (name === 'PasswordException') return new ConversionError('password-protected', 'This PDF is password-protected.', { detail: msg });
	if (name === 'InvalidPDFException' || name === 'FormatError' || /Invalid PDF|corrupt|bad XRef|startxref/i.test(msg)) {
		return new ConversionError('corrupt-input', 'This PDF looks damaged or incomplete.', { detail: msg });
	}
	return e;
}

export function pageFileName(inputName: string, page: number, pageCount: number, ext: string): string {
	const base = splitName(replaceExtension(inputName, '')).base;
	const digits = Math.max(3, String(pageCount).length);
	return `${base}-page-${String(page).padStart(digits, '0')}.${ext}`;
}

/** Scale for the requested dpi, reduced if the page would exceed the canvas limits. */
export function fitScale(widthPt: number, heightPt: number, dpi: number): { scale: number; reduced: boolean } {
	let scale = dpi / 72;
	const w = widthPt * scale;
	const h = heightPt * scale;
	const shrink = Math.min(1, MAX_SIDE / w, MAX_SIDE / h, Math.sqrt(MAX_PIXELS / (w * h)));
	if (shrink < 1) scale *= shrink;
	return { scale, reduced: shrink < 1 };
}

export async function pdfToImages(inputName: string, bytes: Uint8Array, opts: PdfToImageOptions): Promise<OutputFile[]> {
	if (bytes.byteLength === 0) throw new ConversionError('empty-input');
	if (typeof OffscreenCanvas === 'undefined') throw new ConversionError('unsupported-browser');
	const pdfjs = await loadPdfJs();
	const a = docsAssets();
	pdfjs.GlobalWorkerOptions.workerSrc = a.pdfjsWorker;
	const ownerDocument = workerDocument();
	const task = pdfjs.getDocument({
		data: bytes,
		cMapUrl: a.pdfjsCMaps,
		cMapPacked: true,
		standardFontDataUrl: a.pdfjsStandardFonts,
		wasmUrl: a.pdfjsWasm,
		iccUrl: a.pdfjsIccs,
		useWorkerFetch: true,
		useSystemFonts: false,
		disableFontFace: !ownerDocument,
		isOffscreenCanvasSupported: true,
		disableWorkerRendering: true,
		enableXfa: false,
		CanvasFactory: OffscreenCanvasFactory,
		FilterFactory: NoFilterFactory,
		...(ownerDocument ? { ownerDocument } : {})
	} as Parameters<PdfJs['getDocument']>[0]);
	const abort = () => void task.destroy();
	opts.signal.addEventListener('abort', abort, { once: true });
	try {
		let doc: Awaited<typeof task.promise>;
		try {
			doc = await task.promise;
		} catch (e) {
			if (opts.signal.aborted) throw new ConversionError('cancelled');
			throw mapPdfError(e);
		}
		const pages = parsePageRange(opts.pages, doc.numPages);
		if (pages.length === 0) {
			throw new ConversionError('invalid-options', `None of the pages "${opts.pages}" exist: this PDF has ${doc.numPages} page${doc.numPages === 1 ? '' : 's'}.`);
		}
		const type = opts.format === 'png' ? 'image/png' : 'image/jpeg';
		const outputs: OutputFile[] = [];
		for (const [i, n] of pages.entries()) {
			if (opts.signal.aborted) throw new ConversionError('cancelled');
			const page = await doc.getPage(n);
			const base = page.getViewport({ scale: 1 });
			const { scale, reduced } = fitScale(base.width, base.height, opts.dpi);
			const viewport = page.getViewport({ scale });
			const width = Math.max(1, Math.floor(viewport.width));
			const height = Math.max(1, Math.floor(viewport.height));
			opts.onProgress(i / pages.length, `Page ${i + 1} of ${pages.length}${reduced ? ' (reduced to fit memory)' : ''}`);
			const canvas = new OffscreenCanvas(width, height);
			const renderTask = page.render({ canvas: canvas as unknown as HTMLCanvasElement, viewport, background: 'white' });
			const cancelRender = () => renderTask.cancel();
			opts.signal.addEventListener('abort', cancelRender, { once: true });
			try {
				await renderTask.promise;
			} catch (e) {
				if (opts.signal.aborted) throw new ConversionError('cancelled');
				throw mapPdfError(e);
			} finally {
				opts.signal.removeEventListener('abort', cancelRender);
			}
			const blob = await canvas.convertToBlob(opts.format === 'jpg' ? { type, quality: Math.min(1, Math.max(0.01, opts.quality / 100)) } : { type });
			canvas.width = canvas.height = 0;
			page.cleanup();
			outputs.push({ path: pageFileName(inputName, n, doc.numPages, opts.format), type, blob, ...(i === 0 ? { primary: true } : {}) });
			opts.onProgress((i + 1) / pages.length, `Page ${i + 1} of ${pages.length}`);
		}
		return outputs;
	} finally {
		opts.signal.removeEventListener('abort', abort);
		await task.destroy().catch(() => {});
	}
}
