/**
 * GIF frame compositing (pure, unit-tested in Node). Used when the browser has no WebCodecs `ImageDecoder`.
 *
 * Each GIF frame is a patch drawn over the canvas left by the previous frame, then "disposed":
 *   0 / 1  keep the canvas as it is,
 *   2      restore the frame's rectangle to the background (transparent, as every browser does),
 *   3      restore the canvas to what it was before this frame was drawn.
 */

export interface GifFramePatch {
	readonly left: number;
	readonly top: number;
	readonly width: number;
	readonly height: number;
	/** Palette indices, row by row (already de-interlaced). */
	readonly pixels: ArrayLike<number>;
	readonly colorTable: readonly (readonly [number, number, number])[];
	readonly transparentIndex?: number;
	readonly disposal: number;
}

/**
 * Yields the fully composited RGBA canvas after each frame. The yielded array is reused: copy or encode it before
 * asking for the next frame.
 */
export function* compositeGif(width: number, height: number, frames: Iterable<GifFramePatch>): Generator<Uint8ClampedArray, void, void> {
	let canvas = new Uint8ClampedArray(width * height * 4);
	for (const f of frames) {
		const saved = f.disposal === 3 ? canvas.slice() : undefined;
		const x0 = Math.max(0, f.left);
		const y0 = Math.max(0, f.top);
		const x1 = Math.min(width, f.left + f.width);
		const y1 = Math.min(height, f.top + f.height);
		for (let y = y0; y < y1; y++) {
			const row = (y - f.top) * f.width;
			for (let x = x0; x < x1; x++) {
				const idx = f.pixels[row + (x - f.left)];
				if (idx === undefined || idx === f.transparentIndex) continue;
				const c = f.colorTable[idx];
				const o = (y * width + x) * 4;
				canvas[o] = c ? c[0] : 0;
				canvas[o + 1] = c ? c[1] : 0;
				canvas[o + 2] = c ? c[2] : 0;
				canvas[o + 3] = 255;
			}
		}
		yield canvas;
		if (f.disposal === 2) {
			for (let y = y0; y < y1; y++) canvas.fill(0, (y * width + x0) * 4, (y * width + x1) * 4);
		} else if (saved) canvas = saved;
	}
}
