/**
 * Decoding to something drawable, always visually upright.
 *
 * 1. The browser's decoder: `createImageBitmap(blob, { imageOrientation: 'from-image' })` (applies EXIF orientation
 *    and HEIF/AVIF irot/imir). Fast, native, works in workers.
 * 2. When the browser can't decode the format: a WASM decoder (jsquash for AVIF/WebP/JPEG/PNG, libheif for HEIC),
 *    then we apply the orientation ourselves from the header.
 * Failing both means the file is damaged (`corrupt-input`).
 */
import { ConversionError } from '@univerter/core';
import type { ImageInfo, SniffedFormat } from './containers.ts';
import { isMemoryError, toConversionError } from './errors.ts';
import { pngComplete, swapsAxes } from './containers.ts';

export interface Decoded {
	readonly source: ImageBitmap | OffscreenCanvas;
	readonly width: number;
	readonly height: number;
	/** Which decoder ran (tests and diagnostics). */
	readonly via: 'native' | 'wasm';
	close(): void;
}

const MIME: Partial<Record<SniffedFormat, string>> = {
	png: 'image/png',
	jpg: 'image/jpeg',
	gif: 'image/gif',
	webp: 'image/webp',
	bmp: 'image/bmp',
	avif: 'image/avif',
	heic: 'image/heic'
};

const LABEL: Partial<Record<SniffedFormat, string>> = { png: 'PNG', jpg: 'JPEG', gif: 'GIF', webp: 'WebP', bmp: 'BMP', avif: 'AVIF', heic: 'HEIC' };

export interface DecodeOptions {
	/** Skip the browser decoder (tests exercise the WASM paths in Chrome with this). */
	readonly forceWasm?: boolean;
}

async function nativeBitmap(bytes: Uint8Array, format: SniffedFormat): Promise<ImageBitmap> {
	const blob = new Blob([bytes as BlobPart], { type: MIME[format] ?? '' });
	try {
		return await createImageBitmap(blob, { imageOrientation: 'from-image' });
	} catch (e) {
		// Older engines only know 'none' | 'flipY'; their default already honours EXIF.
		if (e instanceof TypeError) return createImageBitmap(blob);
		throw e;
	}
}

export async function decodeRaster(bytes: Uint8Array, info: ImageInfo, signal: AbortSignal, opts: DecodeOptions = {}): Promise<Decoded> {
	const { format } = info;
	// Checked up front so every browser agrees (Firefox and Safari would decode a truncated PNG into a partial image).
	if (format === 'png' && !pngComplete(bytes)) throw new ConversionError('corrupt-input', "This PNG file looks damaged and can't be read.", { detail: 'PNG ends before its IEND chunk (truncated)' });
	let nativeError: unknown;
	if (!opts.forceWasm || format === 'bmp' || format === 'gif') {
		try {
			const bmp = await nativeBitmap(bytes, format);
			return { source: bmp, width: bmp.width, height: bmp.height, via: 'native', close: () => bmp.close() };
		} catch (e) {
			if (isMemoryError(e)) throw toConversionError(e, 'out-of-memory');
			nativeError = e;
		}
	}
	if (signal.aborted) throw new ConversionError('cancelled');

	let pixels: ImageData;
	let orientation = info.orientation;
	try {
		switch (format) {
			case 'heic': {
				const { decodeHeic } = await import('./heic.ts');
				pixels = await decodeHeic(bytes, signal);
				orientation = 1; // libheif already applied irot/imir
				break;
			}
			case 'avif': {
				const { default: decode } = await import('@jsquash/avif/decode.js');
				const out = await decode(bytes.slice().buffer);
				if (!out) throw new Error('AVIF decoder returned nothing');
				pixels = out as ImageData;
				break;
			}
			case 'webp': {
				const { default: decode } = await import('@jsquash/webp/decode.js');
				pixels = await decode(bytes.slice().buffer);
				break;
			}
			case 'jpg': {
				const { default: decode } = await import('@jsquash/jpeg/decode.js');
				pixels = await decode(bytes.slice().buffer, { preserveOrientation: false });
				break;
			}
			case 'png': {
				const { default: decode } = await import('@jsquash/png/decode.js');
				pixels = await decode(bytes.slice().buffer);
				break;
			}
			default:
				throw new ConversionError('corrupt-input', `This ${LABEL[format] ?? 'image'} file looks damaged and can't be read.`, {
					detail: String((nativeError as Error)?.message ?? nativeError ?? '')
				});
		}
	} catch (e) {
		if (e instanceof ConversionError && e.code !== 'internal') throw e;
		throw toConversionError(e, 'corrupt-input', `This ${LABEL[format] ?? 'image'} file looks damaged and can't be read.`);
	}
	if (signal.aborted) throw new ConversionError('cancelled');
	const canvas = orient(pixels, orientation);
	return { source: canvas, width: canvas.width, height: canvas.height, via: 'wasm', close: () => ((canvas.width = 0), (canvas.height = 0)) };
}

/** Put RGBA pixels on a canvas, applying an EXIF orientation (1-8) so the result is upright. */
export function orient(px: ImageData, orientation: number): OffscreenCanvas {
	const src = new OffscreenCanvas(px.width, px.height);
	src.getContext('2d')!.putImageData(px, 0, 0);
	if (orientation <= 1 || orientation > 8) return src;
	const w = px.width;
	const h = px.height;
	const out = swapsAxes(orientation) ? new OffscreenCanvas(h, w) : new OffscreenCanvas(w, h);
	const c = out.getContext('2d')!;
	// Transforms from the EXIF spec (stored → displayed).
	switch (orientation) {
		case 2: c.setTransform(-1, 0, 0, 1, w, 0); break;
		case 3: c.setTransform(-1, 0, 0, -1, w, h); break;
		case 4: c.setTransform(1, 0, 0, -1, 0, h); break;
		case 5: c.setTransform(0, 1, 1, 0, 0, 0); break;
		case 6: c.setTransform(0, 1, -1, 0, h, 0); break;
		case 7: c.setTransform(0, -1, -1, 0, h, w); break;
		case 8: c.setTransform(0, -1, 1, 0, 0, w); break;
	}
	c.drawImage(src, 0, 0);
	src.width = src.height = 0;
	return out;
}
