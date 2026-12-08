/**
 * "Include images", iteration 4 (D18 2): regions rendered with pdf.js — figures that have no raster picture of their
 * own (vector charts and diagrams, charts drawn with text glyphs, a flat fill with drawing on top) and equations the
 * engine could not read confidently (`*[Equation]*`). Each region is rendered alone (the canvas is the region, the
 * page is shifted under it), cropped with a small margin, capped at `MAX_DIM` px on the long side and 3 px/pt, and
 * encoded as PNG with our encoder; the canvas is released right after.
 *
 * The canvas is injected (`CanvasMaker`), like pdf.js and OCR: the browser worker uses `OffscreenCanvas`, Node tests
 * and the runner use `@napi-rs/canvas` (`render-node.ts`). Without one, placeholders stay.
 */
import type { PdfjsDocument } from './extract.ts';
import { MAX_DIM } from './images.ts';
import { encodePng } from './png.ts';
import type { Box } from './types.ts';

/** A 2D canvas of the given size, its context, its pixels (RGBA) and a way to free it. */
export interface RegionCanvas {
	context: unknown;
	rgba(): Uint8Array | Uint8ClampedArray;
	release(): void;
}
export type CanvasMaker = (width: number, height: number) => RegionCanvas | null;

interface Ctx2d {
	fillStyle: string;
	fillRect(x: number, y: number, w: number, h: number): void;
	getImageData(x: number, y: number, w: number, h: number): { data: Uint8ClampedArray };
}

/** Browser (worker) canvases: `OffscreenCanvas`. Null where there is none. */
export const offscreenCanvas: CanvasMaker = (w, h) => {
	const OC = (globalThis as { OffscreenCanvas?: new (w: number, h: number) => { width: number; height: number; getContext(t: '2d', o?: object): unknown } }).OffscreenCanvas;
	if (!OC) return null;
	const c = new OC(w, h);
	const ctx = c.getContext('2d', { willReadFrequently: true }) as Ctx2d | null;
	if (!ctx) return null;
	return {
		context: ctx,
		rgba: () => ctx.getImageData(0, 0, w, h).data,
		release: () => {
			c.width = 0;
			c.height = 0;
		}
	};
};

/**
 * A pdf.js `CanvasFactory` over `OffscreenCanvas`, for documents opened inside a Web Worker (pdf.js's default makes
 * its scratch canvases with `document.createElement`, which a worker does not have).
 */
export class OffscreenCanvasFactory {
	constructor(_o?: object) {}
	create(width: number, height: number): { canvas: unknown; context: unknown } {
		const c = new OffscreenCanvas(Math.max(1, width), Math.max(1, height));
		return { canvas: c, context: c.getContext('2d', { willReadFrequently: true }) };
	}
	reset(cc: { canvas: { width: number; height: number } | null }, width: number, height: number): void {
		if (!cc.canvas) throw new Error('Canvas is not specified');
		cc.canvas.width = width;
		cc.canvas.height = height;
	}
	destroy(cc: { canvas: { width: number; height: number } | null; context: unknown }): void {
		if (cc.canvas) cc.canvas.width = cc.canvas.height = 0;
		cc.canvas = null;
		cc.context = null;
	}
	getNoAlphaContext(canvas: { getContext(t: '2d', o: object): unknown }): unknown {
		return canvas.getContext('2d', { alpha: false, willReadFrequently: true });
	}
}

interface RenderPage {
	getViewport(p: { scale: number }): { width: number; height: number; transform: number[] };
	render(p: object): { promise: Promise<void>; cancel?(): void };
	cleanup?(): void;
}

export interface RegionRequest {
	key: string;
	page: number;
	box: Box;
}

export interface RenderedRegion {
	bytes: Uint8Array;
	width: number;
	height: number;
}

/** Pixels per point for a region: up to 3, capped so the long side stays within `MAX_DIM`. */
export function regionScale(w: number, h: number, maxDim = MAX_DIM): number {
	return Math.max(0.25, Math.min(3, maxDim / Math.max(1, w, h)));
}

/** Most regions rendered per document, and the time budget for all of them. */
export const MAX_RENDERED = 60;
export const RENDER_BUDGET_MS = 20_000;

/**
 * Render each requested region (page, box in points with its margin already added) to PNG. Regions that fail, are
 * blank (one colour) or go over the count / time budget are left out, so their placeholder stays.
 */
export async function renderRegions(doc: PdfjsDocument, reqs: readonly RegionRequest[], make: CanvasMaker, signal?: AbortSignal, budgetMs = RENDER_BUDGET_MS): Promise<Map<string, RenderedRegion>> {
	const out = new Map<string, RenderedRegion>();
	const t0 = performance.now();
	const byPage = new Map<number, RegionRequest[]>();
	for (const r of reqs.slice(0, MAX_RENDERED)) (byPage.get(r.page) ?? byPage.set(r.page, []).get(r.page)!).push(r);
	for (const [num, rs] of byPage) {
		if (signal?.aborted || performance.now() - t0 > budgetMs) break;
		let page: RenderPage;
		try {
			page = (await doc.getPage(num)) as unknown as RenderPage;
		} catch {
			continue;
		}
		try {
			const vp1 = page.getViewport({ scale: 1 });
			for (const r of rs) {
				if (signal?.aborted || performance.now() - t0 > budgetMs) break;
				const box = { x0: Math.max(0, r.box.x0), y0: Math.max(0, r.box.y0), x1: Math.min(vp1.width, r.box.x1), y1: Math.min(vp1.height, r.box.y1) };
				const w = box.x1 - box.x0;
				const h = box.y1 - box.y0;
				if (w < 4 || h < 4) continue;
				const s = regionScale(w, h);
				const W = Math.max(1, Math.round(w * s));
				const H = Math.max(1, Math.round(h * s));
				const canvas = make(W, H);
				if (!canvas) return out;
				try {
					const ctx = canvas.context as Ctx2d;
					ctx.fillStyle = '#ffffff';
					ctx.fillRect(0, 0, W, H);
					const viewport = page.getViewport({ scale: s });
					await page.render({ canvasContext: ctx, viewport, transform: [1, 0, 0, 1, -box.x0 * s, -box.y0 * s], annotationMode: 0, background: 'rgb(255,255,255)' }).promise;
					const rgba = canvas.rgba();
					const rgb = new Uint8Array(W * H * 3);
					let first = -1;
					let varied = false;
					for (let i = 0, j = 0; j < rgb.length; i += 4, j += 3) {
						rgb[j] = rgba[i]!;
						rgb[j + 1] = rgba[i + 1]!;
						rgb[j + 2] = rgba[i + 2]!;
						const v = (rgba[i]! << 16) | (rgba[i + 1]! << 8) | rgba[i + 2]!;
						if (first < 0) first = v;
						else if (v !== first) varied = true;
					}
					if (!varied) continue;
					out.set(r.key, { bytes: await encodePng(rgb, W, H), width: W, height: H });
				} catch {
					/* a region pdf.js cannot draw keeps its placeholder */
				} finally {
					canvas.release();
				}
			}
		} finally {
			page.cleanup?.();
		}
	}
	return out;
}

/** A region with its margin: `m` points around a figure, a quarter of the text size around an equation. */
export function withMargin(b: Box, m: number): Box {
	return { x0: b.x0 - m, y0: b.y0 - m, x1: b.x1 + m, y1: b.y1 + m };
}
