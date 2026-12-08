/**
 * Picture bytes → files and pixels. "Include images" exports PNG / JPEG / GIF as they are; BMP, EMF / WMF holding a
 * bitmap, and TIFF (where the platform can decode it) become PNG; anything else keeps its placeholder. The
 * picture-of-text check needs greyscale pixels: decoded by the platform (`ImageDecoder`, injected: the browser's
 * `createImageBitmap` + `OffscreenCanvas` in a worker, `@napi-rs/canvas` in Node), cropped like the slide shows it.
 */
import { encodePng } from '@univerter/engine-pdf-md/shared';
import { decodeBmp, readMetafile, type Dib } from './metafile.ts';
import type { Box } from './model.ts';

/** RGBA pixels, top-down. */
export interface Rgba {
	data: Uint8Array | Uint8ClampedArray;
	width: number;
	height: number;
}

/** Decodes an encoded image (PNG, JPEG, GIF, TIFF…) to RGBA, or null when the platform cannot. */
export type ImageDecoder = (bytes: Uint8Array, type: string, maxDim?: number) => Promise<Rgba | null>;

export const MIME: Record<string, string> = {
	png: 'image/png',
	jpg: 'image/jpeg',
	jpeg: 'image/jpeg',
	jpe: 'image/jpeg',
	gif: 'image/gif',
	bmp: 'image/bmp',
	tif: 'image/tiff',
	tiff: 'image/tiff',
	emf: 'image/x-emf',
	wmf: 'image/x-wmf',
	svg: 'image/svg+xml',
	webp: 'image/webp'
};

export const extOf = (name: string) => name.slice(name.lastIndexOf('.') + 1).toLowerCase();

/** The browser decoder (workers too): `createImageBitmap` + `OffscreenCanvas`, scaled down to `maxDim`. */
export const browserDecoder: ImageDecoder = async (bytes, type, maxDim = 2400) => {
	if (typeof createImageBitmap === 'undefined' || typeof OffscreenCanvas === 'undefined') return null;
	let bmp: ImageBitmap;
	try {
		bmp = await createImageBitmap(new Blob([bytes as BlobPart], { type }));
	} catch {
		return null;
	}
	try {
		const k = Math.min(1, maxDim / Math.max(bmp.width, bmp.height));
		const w = Math.max(1, Math.round(bmp.width * k));
		const h = Math.max(1, Math.round(bmp.height * k));
		const c = new OffscreenCanvas(w, h);
		const ctx = c.getContext('2d');
		if (!ctx) return null;
		ctx.drawImage(bmp, 0, 0, w, h);
		const img = ctx.getImageData(0, 0, w, h);
		c.width = c.height = 0;
		return { data: img.data, width: w, height: h };
	} catch {
		return null;
	} finally {
		bmp.close();
	}
};

/** RGBA over white → RGB. */
export function toRgb(px: Rgba): Uint8Array {
	const n = px.width * px.height;
	const rgb = new Uint8Array(n * 3);
	for (let i = 0; i < n; i++) {
		const a = px.data[i * 4 + 3]!;
		for (let k = 0; k < 3; k++) {
			const v = px.data[i * 4 + k]!;
			rgb[i * 3 + k] = a === 255 ? v : Math.round((v * a + 255 * (255 - a)) / 255);
		}
	}
	return rgb;
}

const dibRgba = (d: Dib): Rgba => ({ data: d.rgba, width: d.width, height: d.height });

/**
 * Bytes for "Include images": the file as it is for web formats, else a PNG; null when it cannot be decoded. A cropped
 * picture (`a:srcRect`) is cut to what the slide shows and written as PNG (the whole file when the platform cannot
 * decode it).
 */
export async function exportImage(bytes: Uint8Array, ext: string, box: Box, decode: ImageDecoder | undefined, crop?: { l: number; t: number; r: number; b: number }): Promise<{ bytes: Uint8Array; ext: string; type: string } | null> {
	if (crop && (crop.l > 0 || crop.t > 0 || crop.r > 0 || crop.b > 0)) {
		const px = await picturePixels(bytes, ext, crop, decode, 4096);
		if (px) return { bytes: await encodePng(px.rgb, px.width, px.height), ext: 'png', type: 'image/png' };
	}
	if (ext === 'png' || ext === 'gif') return { bytes, ext, type: MIME[ext]! };
	if (ext === 'jpg' || ext === 'jpeg' || ext === 'jpe') return { bytes, ext: 'jpg', type: 'image/jpeg' };
	let px: Rgba | null = null;
	if (ext === 'bmp') {
		const d = decodeBmp(bytes);
		px = d ? dibRgba(d) : null;
	} else if (ext === 'emf' || ext === 'wmf') {
		const m = readMetafile(bytes, box);
		const bm = m?.bitmap;
		// only a metafile that is essentially one bitmap (no text drawn over it)
		if (bm && m.text.items.length === 0) {
			if (bm.encoded) {
				const e = bm.encoded.type === 'image/png' ? 'png' : 'jpg';
				return { bytes: bm.encoded.bytes, ext: e, type: bm.encoded.type };
			}
			if (bm.dib) px = dibRgba(bm.dib);
		}
	} else if (decode && (ext === 'tif' || ext === 'tiff' || ext === 'webp')) px = await decode(bytes, MIME[ext]!, 4096);
	if (!px) return null;
	return { bytes: await encodePng(toRgb(px), px.width, px.height), ext: 'png', type: 'image/png' };
}

/** Greyscale-ready RGB pixels of a picture as the slide shows it (crop applied), for the picture-of-text check. */
export async function picturePixels(bytes: Uint8Array, ext: string, crop: { l: number; t: number; r: number; b: number } | undefined, decode: ImageDecoder | undefined, maxDim = 2400): Promise<{ rgb: Uint8Array; width: number; height: number; colours: number } | null> {
	let px: Rgba | null = null;
	if (ext === 'bmp') {
		const d = decodeBmp(bytes);
		px = d ? dibRgba(d) : null;
	} else if (ext === 'emf' || ext === 'wmf') {
		const bm = readMetafile(bytes, { x0: 0, y0: 0, x1: 1, y1: 1 })?.bitmap;
		if (bm?.dib) px = dibRgba(bm.dib);
		else if (bm?.encoded && decode) px = await decode(bm.encoded.bytes, bm.encoded.type, maxDim);
	} else if (decode && MIME[ext]) px = await decode(bytes, MIME[ext]!, maxDim);
	if (!px) return null;
	// crop (fractions of the image from each edge), then cap the long side
	const c = crop ?? { l: 0, t: 0, r: 0, b: 0 };
	const x0 = Math.max(0, Math.round(px.width * Math.max(0, c.l)));
	const y0 = Math.max(0, Math.round(px.height * Math.max(0, c.t)));
	const x1 = Math.min(px.width, Math.round(px.width * (1 - Math.max(0, c.r))));
	const y1 = Math.min(px.height, Math.round(px.height * (1 - Math.max(0, c.b))));
	const cw = x1 - x0;
	const ch = y1 - y0;
	if (cw < 16 || ch < 16) return null;
	const k = Math.min(1, maxDim / Math.max(cw, ch));
	const W = Math.max(1, Math.round(cw * k));
	const H = Math.max(1, Math.round(ch * k));
	const rgb = new Uint8Array(W * H * 3);
	const seen = new Set<number>();
	for (let y = 0; y < H; y++) {
		const sy = y0 + Math.min(ch - 1, Math.floor((y + 0.5) / k));
		for (let x = 0; x < W; x++) {
			const sx = x0 + Math.min(cw - 1, Math.floor((x + 0.5) / k));
			const i = (sy * px.width + sx) * 4;
			const a = px.data[i + 3]!;
			const o = (y * W + x) * 3;
			for (let q = 0; q < 3; q++) {
				const v = px.data[i + q]!;
				rgb[o + q] = a === 255 ? v : Math.round((v * a + 255 * (255 - a)) / 255);
			}
			if (seen.size <= 4096 && (x & 7) === 0 && (y & 7) === 0) seen.add((rgb[o]! << 16) | (rgb[o + 1]! << 8) | rgb[o + 2]!);
		}
	}
	return { rgb, width: W, height: H, colours: seen.size };
}
