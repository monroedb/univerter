/**
 * PDF → Markdown / Text engine (docs/pdf-md-engine.md). Runs inside the app's conversion Web Worker.
 *
 * pdf.js worker mode is explicit: one nested module worker per engine worker (`PDFWorker({ port })`), created once
 * and reused by every conversion. pdf.js's own default would, inside our worker, fall back to a "fake worker" when it
 * cannot start one; that fallback imports pdf.worker into *this* thread, whose auto-start then talks on our worker's
 * `self` and posts a stray `{ sourceName: 'worker', action: 'ready' }` message to the page. With an explicit port
 * pdf.js never takes that path, its protocol stays on a private channel, and parsing runs off the conversion thread.
 * Only when nested workers are unavailable (or the worker script fails to load) does pdf.js run in this thread.
 *
 * Every asset (pdf.js worker, CMaps, standard fonts, WASM decoders; tesseract.js worker, core and language data)
 * comes from our own origin. OCR (tesseract.js) is imported only when OCR actually runs.
 */
/// <reference path="./tesseract-esm.d.ts" />
import { ConversionError, replaceExtension, type ConvertContext, type Engine, type InputFile, type OptionValues } from '@univerter/core';
import { convertPdf, type EngineFeatures } from './convert.ts';
import type { PdfAssets, PdfjsLib } from './extract.ts';
import { startTesseractWithRetry, tesseractEngine, type OcrFactory, type OcrMode, type TesseractLib, type TesseractListener } from './ocr.ts';
import { offscreenCanvas } from './render.ts';
import type { Flavor, PageBreaks } from './types.ts';

export interface OcrAssets {
	/** tesseract.js worker script (classic worker). */
	workerPath?: string;
	/** Folder with `tesseract-core-*-lstm.wasm.js` (tesseract.js picks the SIMD variant the device supports). */
	corePath?: string;
	/** Folder with `<lang>.traineddata.gz`. */
	langPath?: string;
}

export interface PdfEngineConfig extends PdfAssets {
	/** URL of pdf.js's worker script (legacy build, D26). Default: the Vite-bundled copy; else `/engines/pdfjs/pdf.worker.min.mjs`. */
	workerSrc?: string;
	ocr?: OcrAssets;
	/** Replace the OCR engine (tests). */
	ocrEngine?: OcrFactory;
	/** Internal feature switches (tests; see `EngineFeatures`). */
	features?: EngineFeatures;
}

/** Default asset locations: `engine-assets.json` copies pdf.js's files to `/engines/pdfjs/` in the app. */
export const DEFAULT_ASSETS: Required<PdfAssets> = {
	cMapUrl: '/engines/pdfjs/cmaps/',
	standardFontDataUrl: '/engines/pdfjs/standard_fonts/',
	wasmUrl: '/engines/pdfjs/wasm/',
	iccUrl: '/engines/pdfjs/iccs/'
};

/** tesseract.js files, copied to `/engines/tesseract/` by `engine-assets.json`. */
export const DEFAULT_OCR_ASSETS: Required<OcrAssets> = {
	workerPath: '/engines/tesseract/worker.min.js',
	corePath: '/engines/tesseract/core/',
	langPath: '/engines/tesseract/lang'
};

let overrides: PdfEngineConfig = {};

/** Point the engine at other asset URLs (tests, a CDN-less dev server). Applies to conversions started later. */
export function configurePdfEngine(config: PdfEngineConfig): void {
	overrides = { ...overrides, ...config, ocr: { ...overrides.ocr, ...config.ocr } };
}

type PdfjsModule = PdfjsLib & {
	GlobalWorkerOptions: { workerSrc: string };
	PDFWorker: new (p: { port: Worker; name?: string }) => { destroy(): void };
};

let pdfjsPromise: Promise<{ lib: PdfjsLib; worker?: unknown }> | null = null;

/** Start pdf.js's worker as a nested module worker and wait for its "ready" handshake (null when it cannot start). */
function startNestedWorker(src: string): Promise<Worker | null> {
	if (typeof Worker === 'undefined') return Promise.resolve(null);
	let w: Worker;
	try {
		w = new Worker(src, { type: 'module', name: 'pdfjs' });
	} catch {
		return Promise.resolve(null);
	}
	return new Promise((resolve) => {
		const done = (ok: boolean) => {
			clearTimeout(timer);
			w.removeEventListener('message', onMsg);
			w.removeEventListener('error', onErr);
			if (!ok) w.terminate();
			resolve(ok ? w : null);
		};
		const onMsg = (e: MessageEvent) => {
			if (e.data?.sourceName === 'worker' && e.data?.action === 'ready') done(true);
		};
		const onErr = () => done(false);
		const timer = setTimeout(() => done(false), 15_000);
		w.addEventListener('message', onMsg);
		w.addEventListener('error', onErr);
	});
}

async function loadPdfjs(): Promise<{ lib: PdfjsLib; worker?: unknown }> {
	pdfjsPromise ??= (async () => {
		const lib = (await import('pdfjs-dist/legacy/build/pdf.mjs')) as unknown as PdfjsModule;
		let src = overrides.workerSrc;
		if (!src) {
			try {
				src = (await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')).default;
			} catch {
				src = '/engines/pdfjs/pdf.worker.min.mjs';
			}
		}
		lib.GlobalWorkerOptions.workerSrc = src;
		const port = await startNestedWorker(src);
		// one PDFWorker for the life of this engine worker; documents opened with `worker` do not destroy it
		return port ? { lib, worker: new lib.PDFWorker({ port, name: 'pdfjs' }) } : { lib };
	})().catch((e) => {
		pdfjsPromise = null;
		throw new ConversionError('engine-load-failed', undefined, { detail: e instanceof Error ? e.message : String(e), cause: e });
	});
	return pdfjsPromise;
}

/** A path on our own origin (no scheme, or the same origin): OCR never fetches from anywhere else. */
function sameOrigin(url: string): boolean {
	if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) return true;
	try {
		return typeof location !== 'undefined' && new URL(url).origin === location.origin;
	} catch {
		return false;
	}
}

/** Browser OCR: tesseract.js's ESM build, its classic worker, WASM core and language data, all from our origin. */
export const browserOcr: OcrFactory = async (lang, onStep) => {
	const a = { ...DEFAULT_OCR_ASSETS, ...overrides.ocr };
	for (const u of [a.workerPath, a.corePath, a.langPath]) if (!sameOrigin(u)) throw new Error(`OCR assets must come from this site (${u})`);
	onStep?.('engine');
	const T = (await import('tesseract.js/dist/tesseract.esm.min.js')).default as TesseractLib;
	const listener: TesseractListener = {};
	const worker = await startTesseractWithRetry(
		T,
		lang,
		{ workerPath: a.workerPath, corePath: a.corePath, langPath: a.langPath, workerBlobURL: false, cacheMethod: 'none', gzip: true },
		onStep,
		500,
		listener
	);
	return tesseractEngine(worker, listener);
};

const str = (v: unknown, d: string) => (typeof v === 'string' ? v : d);

/** The OCR option: 'off' | 'ask' | 'always' (a boolean saved by an older version: true = always). */
export function ocrMode(v: unknown): OcrMode {
	if (v === 'off' || v === 'ask' || v === 'always') return v;
	return v === true ? 'always' : 'ask';
}

export function createPdfEngine(target: 'md' | 'txt'): Engine {
	return {
		async convert(input: InputFile, options: OptionValues, ctx: ConvertContext) {
			ctx.throwIfAborted();
			const { lib: pdfjs, worker } = await loadPdfjs();
			const data = new Uint8Array(await input.blob.arrayBuffer());
			ctx.throwIfAborted();
			const { workerSrc: _w, ocr: _o, ocrEngine, features, ...assetOverrides } = overrides;
			const result = await convertPdf(pdfjs, data, {
				target,
				flavor: str(options.flavor, 'gfm') as Flavor,
				pageBreaks: str(options.pageBreaks, 'none') as PageBreaks,
				pages: str(options.pages, ''),
				images: target === 'md' && options.images === true,
				assets: { ...DEFAULT_ASSETS, ...assetOverrides },
				pdfWorker: worker,
				ocr: ocrMode(options.ocr),
				ocrLanguage: str(options.ocrLanguage, 'eng'),
				ocrEngine: ocrEngine ?? browserOcr,
				canvas: offscreenCanvas,
				features,
				onSuggest: (s) => ctx.suggest?.({ id: s.id, message: s.message, actionLabel: s.actionLabel, options: s.options }),
				onWarn: (m) => ctx.warn?.(m),
				signal: ctx.signal,
				onProgress: (f, label) => ctx.onProgress(f, label)
			});
			ctx.throwIfAborted();
			const type = target === 'md' ? 'text/markdown' : 'text/plain';
			const main = { path: replaceExtension(input.name, target), type, blob: new Blob([result.text], { type: `${type};charset=utf-8` }), primary: true };
			// "Include images": name.md + images/figure-N.png (the app zips several outputs)
			return [main, ...result.images.map((f) => ({ path: f.path, type: f.type, blob: new Blob([f.bytes as BlobPart], { type: f.type }) }))];
		}
	};
}
