/**
 * "Include images": the raster images behind each figure placeholder, written as `images/figure-N.png` (or `.jpg`
 * for photos when the platform can encode JPEG). Cheap by design:
 *  - only pages that have figures are revisited (one `getOperatorList` each, which pdf.js caches per page);
 *  - pixels come from pdf.js's decoded image objects (no page rendering, no canvas needed); every image painted
 *    inside the figure box is composited onto a white canvas at the images' own resolution, capped at
 *    `MAX_DIM` px on the long side;
 *  - at most `MAX_PER_PAGE` figures per page and `MAX_TOTAL` per document; figures with no raster image (vector
 *    charts, glyph charts) keep their `*[Figure]*` placeholder.
 * Vector drawing and text on top of a picture are not included (iteration 3: render the region instead).
 */
import { collectGraphics, type ImagePlacement, type Matrix, type PdfjsDocument, type PdfjsLib } from './extract.ts';
import { encodePng } from './png.ts';
import type { FigureRef } from './pipeline.ts';
import type { Box } from './types.ts';

export const MAX_PER_PAGE = 8;
export const MAX_TOTAL = 60;
export const MAX_DIM = 1600;
/** Images smaller than this (px, either side) are decoration. */
const MIN_PX = 24;

export interface ImageFile {
	path: string;
	type: string;
	bytes: Uint8Array;
}

export interface Pixels {
	width: number;
	height: number;
	/** pdf.js ImageKind: 1 = 1 bpp grey, 2 = RGB, 3 = RGBA */
	kind: number;
	data: Uint8Array | Uint8ClampedArray;
}

export interface PageObjs {
	objs: { get(id: string, cb?: (d: unknown) => void): unknown };
	commonObjs: { get(id: string, cb?: (d: unknown) => void): unknown };
	getOperatorList(p?: object): Promise<{ fnArray: number[]; argsArray: unknown[][] }>;
	getViewport(p: { scale: number }): { transform: number[]; width: number; height: number };
	cleanup?(): void;
}

function pixelsOf(d: unknown): Pixels | null {
	const o = d as Partial<Pixels> | null;
	if (!o || typeof o.width !== 'number' || typeof o.height !== 'number' || !o.data || typeof o.kind !== 'number') return null;
	if (o.width < 1 || o.height < 1) return null;
	return o as Pixels;
}

/** Resolve a decoded image object (pdf.js resolves them while it builds the operator list). */
export function getObj(page: PageObjs, id: string): Promise<Pixels | null> {
	const store = id.startsWith('g_') ? page.commonObjs : page.objs;
	return new Promise((resolve) => {
		const timer = setTimeout(() => resolve(null), 4000);
		try {
			store.get(id, (d) => {
				clearTimeout(timer);
				resolve(pixelsOf(d));
			});
		} catch {
			clearTimeout(timer);
			resolve(null);
		}
	});
}

/** Sample one pixel (RGBA 0–255) of a decoded pdf.js image. */
function sample(p: Pixels, col: number, row: number): [number, number, number, number] {
	if (p.kind === 1) {
		const stride = (p.width + 7) >> 3;
		const bit = (p.data[row * stride + (col >> 3)]! >> (7 - (col & 7))) & 1;
		const v = bit ? 255 : 0;
		return [v, v, v, 255];
	}
	if (p.kind === 2) {
		const i = (row * p.width + col) * 3;
		return [p.data[i]!, p.data[i + 1]!, p.data[i + 2]!, 255];
	}
	const i = (row * p.width + col) * 4;
	return [p.data[i]!, p.data[i + 1]!, p.data[i + 2]!, p.data[i + 3]!];
}

function invert(m: Matrix): Matrix | null {
	const det = m[0] * m[3] - m[1] * m[2];
	if (Math.abs(det) < 1e-9) return null;
	return [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det, (m[2] * m[5] - m[3] * m[4]) / det, (m[1] * m[4] - m[0] * m[5]) / det];
}

const overlap = (a: Box, b: Box) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
const areaOf = (b: Box) => Math.max(0, b.x1 - b.x0) * Math.max(0, b.y1 - b.y0);

export interface Raster {
	rgb: Uint8Array;
	width: number;
	height: number;
	/** Distinct colours seen on an 8-px grid (capped near 4096). */
	colours: number;
	/** Pixels per point. */
	scale: number;
}

export type Layer = { p: Pixels; ctm: Matrix; box: Box };

/** Composite the placements over the figure box onto white; returns RGB pixels. */
export function composite(box: Box, layers: Layer[], maxDim = MAX_DIM, maxScale = 4): Raster | null {
	const w = box.x1 - box.x0;
	const h = box.y1 - box.y0;
	// resolution: the densest image's pixels per point, at least 1, capped by maxDim
	let scale = 1;
	for (const l of layers) scale = Math.max(scale, Math.min(l.p.width / Math.max(1, l.box.x1 - l.box.x0), l.p.height / Math.max(1, l.box.y1 - l.box.y0)));
	scale = Math.min(scale, maxDim / Math.max(w, h), maxScale);
	const W = Math.max(1, Math.round(w * scale));
	const H = Math.max(1, Math.round(h * scale));
	if (W < MIN_PX || H < MIN_PX) return null;
	const rgb = new Uint8Array(W * H * 3).fill(255);
	const inv = layers.map((l) => invert(l.ctm));
	const seen = new Set<number>();
	for (let y = 0; y < H; y++) {
		const Y = box.y0 + (y + 0.5) / scale;
		for (let x = 0; x < W; x++) {
			const X = box.x0 + (x + 0.5) / scale;
			for (let k = 0; k < layers.length; k++) {
				const m = inv[k];
				if (!m) continue;
				const u = m[0] * X + m[2] * Y + m[4];
				const v = m[1] * X + m[3] * Y + m[5];
				if (u < 0 || u >= 1 || v < 0 || v >= 1) continue;
				const p = layers[k]!.p;
				const [r, g, b, a] = sample(p, Math.min(p.width - 1, Math.floor(u * p.width)), Math.min(p.height - 1, Math.floor((1 - v) * p.height)));
				const o = (y * W + x) * 3;
				if (a >= 255) {
					rgb[o] = r;
					rgb[o + 1] = g;
					rgb[o + 2] = b;
				} else if (a > 0) {
					rgb[o] = (r * a + rgb[o]! * (255 - a)) / 255;
					rgb[o + 1] = (g * a + rgb[o + 1]! * (255 - a)) / 255;
					rgb[o + 2] = (b * a + rgb[o + 2]! * (255 - a)) / 255;
				}
			}
			if (seen.size <= 4096 && (x & 7) === 0 && (y & 7) === 0) {
				const o = (y * W + x) * 3;
				seen.add((rgb[o]! << 16) | (rgb[o + 1]! << 8) | rgb[o + 2]!);
			}
		}
	}
	return { rgb, width: W, height: H, colours: seen.size, scale };
}

/** The decoded images painted over `box` (at least half of the smaller of the two boxes overlapping). */
export async function layersIn(page: PageObjs, placements: readonly ImagePlacement[], box: Box, cache: Map<string, Pixels | null>): Promise<Layer[]> {
	const inside = placements.filter((pl) => overlap(pl.box, box) >= 0.5 * Math.min(areaOf(pl.box), areaOf(box)));
	const layers: Layer[] = [];
	for (const pl of inside.slice(0, 50)) {
		let px: Pixels | null = null;
		if (pl.id) {
			if (!cache.has(pl.id)) cache.set(pl.id, await getObj(page, pl.id));
			px = cache.get(pl.id) ?? null;
		} else px = pixelsOf(pl.inline);
		if (px && px.width >= 4 && px.height >= 4) layers.push({ p: px, ctm: pl.ctm, box: pl.box });
	}
	return layers;
}

/** JPEG through OffscreenCanvas when the platform has it (browser workers); null otherwise. */
async function encodeJpeg(rgb: Uint8Array, width: number, height: number): Promise<Uint8Array | null> {
	const OC = (globalThis as { OffscreenCanvas?: new (w: number, h: number) => { getContext(t: '2d'): { putImageData(d: ImageData, x: number, y: number): void } | null; convertToBlob(o: object): Promise<Blob> } }).OffscreenCanvas;
	if (!OC || typeof ImageData === 'undefined') return null;
	try {
		const canvas = new OC(width, height);
		const ctx = canvas.getContext('2d');
		if (!ctx) return null;
		const rgba = new Uint8ClampedArray(width * height * 4);
		for (let i = 0, j = 0; i < rgb.length; i += 3, j += 4) {
			rgba[j] = rgb[i]!;
			rgba[j + 1] = rgb[i + 1]!;
			rgba[j + 2] = rgb[i + 2]!;
			rgba[j + 3] = 255;
		}
		ctx.putImageData(new ImageData(rgba, width, height), 0, 0);
		const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
		return new Uint8Array(await blob.arrayBuffer());
	} catch {
		return null;
	}
}

/**
 * Extract the figures' images. Returns figure id → relative path (for the Markdown) and the files, numbered in
 * reading order (`images/figure-1.png`, …).
 */
export async function extractFigureImages(
	pdfjs: PdfjsLib,
	doc: PdfjsDocument,
	figures: readonly FigureRef[],
	signal?: AbortSignal,
	/** Iteration 4: draws the figures that have no raster picture (or only a flat fill) instead of leaving a placeholder. */
	render?: (figs: FigureRef[]) => Promise<Map<string, Uint8Array>>
): Promise<{ paths: Map<string, string>; files: ImageFile[]; rendered: number }> {
	const paths = new Map<string, string>();
	const files: ImageFile[] = [];
	const byPage = new Map<number, FigureRef[]>();
	for (const f of figures) (byPage.get(f.page) ?? byPage.set(f.page, []).get(f.page)!).push(f);
	const results = new Map<string, { bytes: Uint8Array; ext: string; type: string }>();
	const vector: FigureRef[] = [];
	for (const [num, figs] of byPage) {
		if (signal?.aborted || results.size >= MAX_TOTAL) break;
		let page: PageObjs;
		try {
			page = (await doc.getPage(num)) as unknown as PageObjs;
		} catch {
			continue;
		}
		try {
			const vp = page.getViewport({ scale: 1 });
			const ops = await page.getOperatorList();
			const { placements } = collectGraphics(pdfjs, ops, vp.transform);
			const cache = new Map<string, Pixels | null>();
			for (const f of figs.slice(0, MAX_PER_PAGE)) {
				if (results.size >= MAX_TOTAL) break;
				const layers = await layersIn(page, placements, f.box, cache);
				if (!layers.length) {
					vector.push(f);
					continue;
				}
				const img = composite(f.box, layers);
				// a flat colour block (a shape fill, a blank frame) is decoration: keep the placeholder (or draw what is on it)
				if (!img || img.colours <= 2) {
					if (img) vector.push(f);
					continue;
				}
				// photos (many colours) as JPEG when the platform can; drawings and screenshots as PNG
				const jpeg = img.colours > 2000 ? await encodeJpeg(img.rgb, img.width, img.height) : null;
				if (jpeg) results.set(f.id, { bytes: jpeg, ext: 'jpg', type: 'image/jpeg' });
				else results.set(f.id, { bytes: await encodePng(img.rgb, img.width, img.height), ext: 'png', type: 'image/png' });
			}
		} catch {
			/* a figure we cannot decode keeps its placeholder */
		} finally {
			page.cleanup?.();
		}
	}
	let rendered = 0;
	if (render && vector.length && !signal?.aborted && results.size < MAX_TOTAL) {
		const drawn = await render(vector.slice(0, MAX_TOTAL - results.size));
		for (const [id, bytes] of drawn) ((results.set(id, { bytes, ext: 'png', type: 'image/png' }), rendered++));
	}
	let n = 0;
	for (const f of figures) {
		const r = results.get(f.id);
		if (!r || paths.has(f.id)) continue;
		const path = `images/figure-${++n}.${r.ext}`;
		paths.set(f.id, path);
		files.push({ path, type: r.type, bytes: r.bytes });
	}
	return { paths, files, rendered };
}
