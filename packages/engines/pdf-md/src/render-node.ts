/**
 * Node canvases for rendered regions (tests and the runner only, never the browser bundle): `@napi-rs/canvas`,
 * pdf.js's own optional Node canvas.
 */
import { createRequire } from 'node:module';
import type { CanvasMaker } from './render.ts';

interface NapiCanvas {
	width: number;
	height: number;
	getContext(t: '2d'): { getImageData(x: number, y: number, w: number, h: number): { data: Uint8ClampedArray } };
}

export const nodeCanvas: CanvasMaker = (w, h) => {
	const require = createRequire(import.meta.url);
	const { createCanvas } = require('@napi-rs/canvas') as { createCanvas(w: number, h: number): NapiCanvas };
	const c = createCanvas(w, h);
	const ctx = c.getContext('2d');
	return {
		context: ctx,
		rgba: () => ctx.getImageData(0, 0, w, h).data,
		release: () => {
			c.width = 0;
			c.height = 0;
		}
	};
};
