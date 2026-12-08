/**
 * Node image decoder (tests and the comparison script): `@napi-rs/canvas` (already installed with pdf.js, MIT). Not
 * part of the browser build (excluded in tsconfig.json); the engine uses `browserDecoder` in a worker.
 */
import { createRequire } from 'node:module';
import type { ImageDecoder } from './images.ts';

interface NapiCanvas {
	createCanvas(w: number, h: number): { getContext(t: '2d'): { drawImage(i: unknown, x: number, y: number, w: number, h: number): void; getImageData(x: number, y: number, w: number, h: number): { data: Uint8ClampedArray } } };
	loadImage(src: Uint8Array): Promise<{ width: number; height: number }>;
}

export const nodeDecoder: ImageDecoder = async (bytes, _type, maxDim = 2400) => {
	const require = createRequire(import.meta.url);
	const C = require('@napi-rs/canvas') as NapiCanvas;
	let img: { width: number; height: number };
	try {
		img = await C.loadImage(bytes);
	} catch {
		return null;
	}
	const k = Math.min(1, maxDim / Math.max(img.width, img.height));
	const w = Math.max(1, Math.round(img.width * k));
	const h = Math.max(1, Math.round(img.height * k));
	const ctx = C.createCanvas(w, h).getContext('2d');
	ctx.drawImage(img, 0, 0, w, h);
	return { data: ctx.getImageData(0, 0, w, h).data, width: w, height: h };
};
