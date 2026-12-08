/**
 * Encoders.
 *
 * JPEG with "Smaller JPG (slower)": MozJPEG (jsquash WASM). Measured in Chrome 158 at quality 82: ~29–30% smaller on
 * smooth photos, 15–25% on very grainy ones, and 4–12× slower; the codec is a dynamic import, so it only downloads when the option is used.
 * JPEG, PNG and lossy WebP: the browser's own encoder via `OffscreenCanvas.convertToBlob` (native libjpeg-turbo /
 * libpng / libwebp with SIMD: roughly 10× faster than the WASM builds, no codec download, and no extra RGBA copy).
 * If a browser can't encode a type (Safari returns PNG when asked for WebP), we fall back to the jsquash WASM
 * encoder. Lossless WebP always uses jsquash (canvas can't ask for it).
 * AVIF: no browser encodes it from a canvas, so jsquash/libavif in a terminable helper worker (see avif.ts).
 */
import { ConversionError } from '@univerter/core';
import { encodeAvif } from './avif.ts';
import { toConversionError } from './errors.ts';
import { avifSpeedFor, canvasQuality, MIME, type RasterOptions } from './size.ts';

export type Canvas2D = OffscreenCanvasRenderingContext2D;

export interface EncodeResult {
	readonly bytes: Uint8Array;
	/** Which encoder produced it (for tests and diagnostics). */
	readonly via: 'canvas' | 'wasm';
}

const readPixels = (c: OffscreenCanvas) => {
	const ctx = c.getContext('2d') as Canvas2D | null;
	if (!ctx) throw new ConversionError('out-of-memory', undefined, { detail: 'getContext(2d) returned null' });
	return ctx.getImageData(0, 0, c.width, c.height);
};

async function viaCanvas(c: OffscreenCanvas, type: string, quality?: number): Promise<Uint8Array | undefined> {
	const blob = await c.convertToBlob(quality === undefined ? { type } : { type, quality });
	if (blob.type !== type) return undefined; // the browser doesn't encode this type
	return new Uint8Array(await blob.arrayBuffer());
}

export async function encodeCanvas(c: OffscreenCanvas, o: RasterOptions, signal: AbortSignal, opts: { forceWasm?: boolean } = {}): Promise<EncodeResult> {
	try {
		switch (o.target) {
			case 'jpg': {
				const b = opts.forceWasm || o.smallerJpg ? undefined : await viaCanvas(c, MIME.jpg, canvasQuality(o.quality));
				if (b) return { bytes: b, via: 'canvas' };
				const { default: encode } = await import('@jsquash/jpeg/encode.js');
				return { bytes: new Uint8Array(await encode(readPixels(c), { quality: o.quality })), via: 'wasm' };
			}
			case 'png': {
				const b = opts.forceWasm ? undefined : await viaCanvas(c, MIME.png);
				if (b) return { bytes: b, via: 'canvas' };
				const { default: encode } = await import('@jsquash/png/encode.js');
				return { bytes: new Uint8Array(await encode(readPixels(c))), via: 'wasm' };
			}
			case 'webp': {
				if (!o.lossless && !opts.forceWasm) {
					const b = await viaCanvas(c, MIME.webp, canvasQuality(o.quality));
					if (b) return { bytes: b, via: 'canvas' };
				}
				const { default: encode } = await import('@jsquash/webp/encode.js');
				const px = readPixels(c);
				const bytes = await encode(px, o.lossless ? { lossless: 1, quality: 75, method: 4, exact: 0 } : { quality: o.quality, method: 4 });
				return { bytes: new Uint8Array(bytes), via: 'wasm' };
			}
			case 'avif': {
				const px = readPixels(c);
				const speed = avifSpeedFor(c.width * c.height, o.avifEffort);
				return { bytes: new Uint8Array(await encodeAvif(px, o.quality, speed, signal)), via: 'wasm' };
			}
		}
	} catch (e) {
		throw toConversionError(e, 'internal', `Couldn't encode the ${o.target.toUpperCase()} file.`);
	}
}
