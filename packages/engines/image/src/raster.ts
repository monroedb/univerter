/**
 * The raster pipeline: read header → decode (upright) → resize → encode → (optionally) carry EXIF over.
 * Runs in a Web Worker: only OffscreenCanvas, createImageBitmap and WASM.
 */
import { ConversionError, replaceExtension, type ConvertContext, type InputFile, type OptionValues, type OutputFile } from '@univerter/core';
import { readImageInfo, type ImageInfo } from './containers.ts';
import { decodeRaster, type DecodeOptions } from './decode.ts';
import { encodeCanvas } from './encode.ts';
import { isMemoryError, toConversionError } from './errors.ts';
import { prepareExif, withExif } from './exif.ts';
import { fitWithin, MAX_PIXELS, MAX_SIDE, MIME, rasterOptions, type RasterTarget } from './size.ts';

export interface RasterTestHooks extends DecodeOptions {
	/** Use the WASM encoders even where the browser has a native one. */
	readonly forceWasmEncode?: boolean;
}

const LABEL: Record<string, string> = { png: 'PNG', jpg: 'JPEG', gif: 'GIF', webp: 'WebP', bmp: 'BMP', avif: 'AVIF', heic: 'HEIC', svg: 'SVG' };

export async function readInput(input: InputFile): Promise<{ bytes: Uint8Array; info: ImageInfo }> {
	if (input.size === 0) throw new ConversionError('empty-input');
	let bytes: Uint8Array;
	try {
		bytes = new Uint8Array(await input.blob.arrayBuffer());
	} catch (e) {
		throw toConversionError(e, 'corrupt-input', "This file couldn't be read.");
	}
	if (bytes.length === 0) throw new ConversionError('empty-input');
	const info = readImageInfo(bytes);
	if (!info) {
		const label = LABEL[input.format] ?? 'image';
		throw new ConversionError('corrupt-input', `This file isn't a valid ${label} image: it may be damaged or have the wrong extension.`);
	}
	return { bytes, info };
}

/** Throw early, before allocating anything, when an image is too big for any browser canvas. */
export function assertDecodable(info: ImageInfo): void {
	if (info.sequenceOnly && (info.format === 'heic' || info.format === 'avif')) {
		throw new ConversionError(
			'unsupported-input',
			`This ${LABEL[info.format]} file is an image sequence (a burst or animation), not a still photo, so it can't be converted here.`
		);
	}
	const { width, height } = info;
	if (width && height && (width * height > MAX_PIXELS || width > MAX_SIDE || height > MAX_SIDE)) {
		throw new ConversionError(
			'too-large',
			`This image is ${width.toLocaleString('en')} × ${height.toLocaleString('en')} pixels, more than a browser can hold in one image (about 268 megapixels, 32,767 px per side).`
		);
	}
}

function context2d(c: OffscreenCanvas): OffscreenCanvasRenderingContext2D {
	const ctx = c.getContext('2d', { alpha: true }) as OffscreenCanvasRenderingContext2D | null;
	if (!ctx) throw new ConversionError('out-of-memory', undefined, { detail: `Couldn't create a ${c.width}×${c.height} canvas` });
	return ctx;
}

/**
 * Draw `src` at `width × height`. Big reductions go through successive halvings (each a high-quality bilinear
 * step), which avoids the aliasing a single large downscale gives in some browsers.
 */
export function drawScaled(src: CanvasImageSource & { width: number; height: number }, width: number, height: number, background?: string): OffscreenCanvas {
	let cur: CanvasImageSource & { width: number; height: number } = src;
	const tmp: OffscreenCanvas[] = [];
	let w = src.width;
	let h = src.height;
	while (w / 2 >= width * 1.0001 && h / 2 >= height * 1.0001) {
		w = Math.max(width, Math.round(w / 2));
		h = Math.max(height, Math.round(h / 2));
		const step = new OffscreenCanvas(w, h);
		const c = context2d(step);
		c.imageSmoothingEnabled = true;
		c.imageSmoothingQuality = 'high';
		c.drawImage(cur, 0, 0, w, h);
		tmp.push(step);
		cur = step;
	}
	const out = new OffscreenCanvas(width, height);
	const c = context2d(out);
	if (background) {
		c.fillStyle = background;
		c.fillRect(0, 0, width, height);
	}
	c.imageSmoothingEnabled = true;
	c.imageSmoothingQuality = 'high';
	c.drawImage(cur, 0, 0, width, height);
	for (const t of tmp) t.width = t.height = 0;
	return out;
}

export async function convertRaster(target: RasterTarget, input: InputFile, options: OptionValues, ctx: ConvertContext, hooks: RasterTestHooks = {}): Promise<OutputFile[]> {
	const o = rasterOptions(target, options);
	ctx.onProgress(0, 'Reading');
	const { bytes, info } = await readInput(input);
	assertDecodable(info);
	ctx.throwIfAborted();

	ctx.onProgress(0.05, 'decode');
	const decoded = await decodeRaster(bytes, info, ctx.signal, hooks);
	let canvas: OffscreenCanvas;
	try {
		ctx.throwIfAborted();
		const size = fitWithin(decoded.width, decoded.height, o.maxWidth, o.maxHeight);
		ctx.onProgress(0.35, 'resize');
		canvas = drawScaled(decoded.source, size.width, size.height, o.background);
	} catch (e) {
		throw isMemoryError(e) ? toConversionError(e, 'out-of-memory') : e;
	} finally {
		decoded.close();
	}
	ctx.throwIfAborted();

	ctx.onProgress(0.45, 'encode');
	const { width, height } = canvas;
	const encoded = await encodeCanvas(canvas, o, ctx.signal, { forceWasm: hooks.forceWasmEncode });
	canvas.width = canvas.height = 0;
	ctx.throwIfAborted();

	let bytesOut = encoded.bytes;
	if (!o.stripMetadata && info.exif && target !== 'avif') {
		const tiff = prepareExif(info.exif, { width, height });
		if (tiff) bytesOut = withExif(bytesOut, target, tiff, { width, height });
	}
	ctx.onProgress(1, 'encode');
	return [{ path: replaceExtension(input.name, target), type: MIME[target], blob: new Blob([bytesOut as BlobPart], { type: MIME[target] }), primary: true }];
}
