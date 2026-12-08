/**
 * Image engines (loaded lazily by specs.ts). One module serves every image converter; each factory binds a target.
 */
import type { Engine, InputFile, OptionValues, Support } from '@univerter/core';
import { readImageInfo, swapsAxes } from './containers.ts';
import { convertGif, type GifTestHooks } from './gif.ts';
import { convertRaster, type RasterTestHooks } from './raster.ts';
import { MAX_PIXELS, MAX_SIDE, peakMemoryForPixels, WARN_PIXELS, type RasterTarget } from './size.ts';
import { convertSvg } from './svg.ts';

/** Enough of the file to find the dimensions (JPEG EXIF/ICC blocks can push SOF past 64 KB). */
const PROBE_BYTES = 1024 * 1024;

const gb = (n: number) => `${(n / 1024 ** 3).toFixed(1)} GB`;

async function probeRaster(input: InputFile, target: RasterTarget): Promise<Support> {
	const head = new Uint8Array(await input.blob.slice(0, PROBE_BYTES).arrayBuffer());
	const info = readImageInfo(head);
	if (!info) return { kind: 'native' };
	if (info.sequenceOnly && input.size <= PROBE_BYTES && (info.format === 'heic' || info.format === 'avif')) {
		return { kind: 'unsupported', reason: 'This file is an image sequence (a burst or animation), not a still photo.' };
	}
	const { width, height } = info;
	if (!width || !height) return { kind: 'native' };
	const [w, h] = swapsAxes(info.orientation) ? [height, width] : [width, height];
	if (width * height > MAX_PIXELS || width > MAX_SIDE || height > MAX_SIDE) {
		return { kind: 'unsupported', reason: `At ${w.toLocaleString('en')} × ${h.toLocaleString('en')} pixels this image is larger than browsers can decode.` };
	}
	const peakMemoryBytes = peakMemoryForPixels(width, height, target);
	const note = info.animated ? 'Animated image: only the first frame is converted.' : undefined;
	if (width * height > WARN_PIXELS) {
		return {
			kind: 'native',
			peakMemoryBytes,
			note: `Very large image (${w.toLocaleString('en')} × ${h.toLocaleString('en')} px): converting it needs about ${gb(peakMemoryBytes)} of memory and may fail on this device.`
		};
	}
	return note ? { kind: 'native', note, peakMemoryBytes } : { kind: 'native', peakMemoryBytes };
}

export interface ImageEngineHooks extends RasterTestHooks {}

export const createImageEngine = (target: RasterTarget, hooks: ImageEngineHooks = {}): Engine => ({
	convert: (input, options: OptionValues, ctx) => convertRaster(target, input, options, ctx, hooks),
	probe: (input) => probeRaster(input, target)
});

export const createSvgEngine = (): Engine => ({ convert: (input, options, ctx) => convertSvg(input, options, ctx) });

export const createGifFramesEngine = (hooks: GifTestHooks = {}): Engine => ({
	convert: (input, options, ctx) => convertGif(input, options, ctx, hooks)
});
