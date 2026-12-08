/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { decompressFrame, parseGIF } from 'gifuct-js';
import { describe, expect, it } from 'vitest';
import { exifHasGps, exifOrientation, heifOrientation, hideSequenceTrack, pngComplete, readImageInfo, sniffFormat } from './containers.ts';
import { jpegWithExif, pngWithExif, prepareExif, webpWithExif } from './exif.ts';
import { compositeGif } from './gif-composite.ts';
import { GIF_FRAMES, GIF_PROBES, GIF_SIZE } from './gif-expect.ts';
import { avifSpeedFor, canvasQuality, fitWithin, frameName, peakMemoryForBytes, peakMemoryForPixels, rasterOptions, svgOutputSize } from './size.ts';

const fx = (name: string) => new Uint8Array(readFileSync(fileURLToPath(new URL(`../../../../fixtures/images/public/${name}`, import.meta.url))));

describe('size maths', () => {
	it('fits within bounds, keeps aspect and never upscales', () => {
		expect(fitWithin(4000, 3000, 1000, 0)).toEqual({ width: 1000, height: 750 });
		expect(fitWithin(4000, 3000, 0, 300)).toEqual({ width: 400, height: 300 });
		expect(fitWithin(4000, 3000, 1000, 300)).toEqual({ width: 400, height: 300 });
		expect(fitWithin(640, 480, 2000, 2000)).toEqual({ width: 640, height: 480 });
		expect(fitWithin(640, 480, 0, 0)).toEqual({ width: 640, height: 480 });
		expect(fitWithin(640, 480, -5, NaN)).toEqual({ width: 640, height: 480 });
		expect(fitWithin(10000, 1, 100, 0)).toEqual({ width: 100, height: 1 });
		expect(fitWithin(600, 800, 0, 100)).toEqual({ width: 75, height: 100 });
	});

	it('normalises options per target', () => {
		const j = rasterOptions('jpg', { quality: 150, background: 'black', maxWidth: 12.7, stripMetadata: false });
		expect(j).toMatchObject({ quality: 100, background: '#000000', maxWidth: 12, maxHeight: 0, stripMetadata: false, lossless: false });
		expect(rasterOptions('png', {})).toMatchObject({ background: undefined, lossless: true, stripMetadata: true, smallerJpg: false });
		expect(rasterOptions('jpg', { smallerJpg: true }).smallerJpg).toBe(true);
		expect(rasterOptions('webp', { smallerJpg: true }).smallerJpg).toBe(false);
		expect(rasterOptions('webp', { lossless: true })).toMatchObject({ lossless: true, quality: 82 });
		expect(rasterOptions('avif', { quality: 0, effort: 'nope' })).toMatchObject({ quality: 1, avifEffort: 'balanced', background: undefined });
		expect(canvasQuality(100)).toBe(0.99);
		expect(canvasQuality(30)).toBe(0.3);
	});

	it('picks faster AVIF presets for bigger images', () => {
		expect(avifSpeedFor(1_000_000, 'balanced')).toBe(7);
		expect(avifSpeedFor(12_000_000, 'balanced')).toBe(8);
		expect(avifSpeedFor(50_000_000, 'balanced')).toBe(9);
		expect(avifSpeedFor(12_000_000, 'fast')).toBe(10);
		expect(avifSpeedFor(1_000_000, 'small')).toBe(5);
	});

	it('estimates memory', () => {
		expect(peakMemoryForPixels(20000, 20000, 'avif')).toBeGreaterThan(9e9);
		expect(peakMemoryForBytes(4e6, 'jpg')).toBeLessThan(400 * 1024 ** 2);
	});

	it('names frames and SVG sizes', () => {
		expect(frameName('clip', 0, 6)).toBe('clip-frame-001.png');
		expect(frameName('clip', 1233, 1500)).toBe('clip-frame-1234.png');
		expect(frameName('clip', 4, 12000)).toBe('clip-frame-00005.png');
		expect(svgOutputSize({ width: 200, height: 100 }, 2, 0)).toEqual({ width: 400, height: 200 });
		expect(svgOutputSize({ width: 200, height: 100 }, 2, 50)).toEqual({ width: 50, height: 25 });
	});
});

describe('PNG completeness (truncated files must fail in every browser, not decode partially)', () => {
	it('a whole PNG reaches IEND; a cut-off one does not', () => {
		expect(pngComplete(fx('photo.png'))).toBe(true);
		expect(pngComplete(fx('transparent.png'))).toBe(true);
		expect(pngComplete(fx('damaged-truncated.png'))).toBe(false);
		const whole = fx('photo.png');
		expect(pngComplete(whole.subarray(0, whole.length - 1))).toBe(false);
		expect(pngComplete(whole.subarray(0, 8))).toBe(false);
	});
});

describe('header reads', () => {
	it('sniffs formats and sizes', () => {
		expect(readImageInfo(fx('photo.png'))).toMatchObject({ format: 'png', width: 640, height: 480, orientation: 1 });
		expect(readImageInfo(fx('photo-exif-orientation6.jpg'))).toMatchObject({ format: 'jpg', width: 800, height: 600, orientation: 6 });
		expect(readImageInfo(fx('photo.webp'))).toMatchObject({ format: 'webp', width: 640, height: 480 });
		expect(readImageInfo(fx('transparent.webp'))).toMatchObject({ format: 'webp', width: 256, height: 256 });
		expect(readImageInfo(fx('photo.avif'))).toMatchObject({ format: 'avif', width: 640, height: 480 });
		expect(readImageInfo(fx('photo.heic'))).toMatchObject({ format: 'heic', width: 640, height: 480, orientation: 1 });
		expect(readImageInfo(fx('photo-exif-orientation6.heic'))).toMatchObject({ format: 'heic', width: 800, height: 600, orientation: 6 });
		expect(readImageInfo(fx('photo.bmp'))).toMatchObject({ format: 'bmp', width: 640, height: 480 });
		expect(readImageInfo(fx('animated.gif'))).toMatchObject({ format: 'gif', width: 64, height: 48 });
		expect(readImageInfo(fx('drawing.svg'))?.format).toBe('svg');
		expect(readImageInfo(fx('sequence-only.heic'))).toMatchObject({ format: 'heic', sequenceOnly: true });
		expect(readImageInfo(fx('sequence-with-still.heic'))?.sequenceOnly).toBeFalsy();
		expect(sniffFormat(new TextEncoder().encode('hello world'))).toBeUndefined();
		expect(readImageInfo(new Uint8Array(0))).toBeUndefined();
	});

	it('finds EXIF (orientation, GPS) in JPEG and HEIC', () => {
		const jpg = readImageInfo(fx('photo-exif-gps.jpg'))!;
		expect(jpg.exif && exifHasGps(jpg.exif)).toBe(true);
		const heic = readImageInfo(fx('photo-exif-orientation6.heic'))!;
		expect(heic.exif).toBeDefined();
		expect(exifHasGps(heic.exif!)).toBe(true);
		expect(readImageInfo(fx('photo.png'))!.exif).toBeUndefined();
	});

	it('hides a HEIF sequence track but keeps the still image', () => {
		const seq = fx('sequence-with-still.heic');
		const still = hideSequenceTrack(seq)!;
		const latin = (b: Uint8Array) => Buffer.from(b).toString('latin1');
		expect(latin(seq)).toContain('moov');
		expect(latin(still)).not.toContain('moov');
		expect(readImageInfo(still)).toMatchObject({ format: 'heic', width: 256, height: 256 });
		expect(hideSequenceTrack(fx('photo.heic'))).toBeUndefined();
	});

	it('maps HEIF irot/imir to EXIF orientation', () => {
		expect([0, 1, 2, 3].map((r) => heifOrientation(r, undefined))).toEqual([1, 8, 3, 6]);
		expect(heifOrientation(0, 0)).toBe(2);
		expect(heifOrientation(0, 1)).toBe(4);
	});

	it('survives truncated and hostile headers', () => {
		const png = fx('photo.png');
		for (const n of [0, 1, 8, 20, 33, 60]) expect(() => readImageInfo(png.subarray(0, n))).not.toThrow();
		const heic = fx('photo.heic');
		for (let n = 0; n < 1200; n += 37) expect(() => readImageInfo(heic.subarray(0, n))).not.toThrow();
		const jpg = fx('photo-exif-orientation6.jpg');
		for (let n = 0; n < 400; n += 13) expect(() => readImageInfo(jpg.subarray(0, n))).not.toThrow();
	});
});

describe('EXIF carry-over', () => {
	const src = readImageInfo(fx('photo-exif-orientation6.jpg'))!.exif!;

	it('resets orientation and keeps GPS', () => {
		const t = prepareExif(src, { width: 600, height: 800 })!;
		expect(exifOrientation(src)).toBe(6);
		expect(exifOrientation(t)).toBe(1);
		expect(exifHasGps(t)).toBe(true);
		expect(exifOrientation(src)).toBe(6); // input untouched
	});

	it('inserts into JPEG, PNG and WebP so readers find it', () => {
		const t = prepareExif(src, { width: 640, height: 480 })!;
		const jpg = jpegWithExif(fx('photo-exif-gps.jpg'), t);
		expect(readImageInfo(jpg)).toMatchObject({ format: 'jpg', width: 640, height: 480, orientation: 1 });
		expect(exifHasGps(readImageInfo(jpg)!.exif!)).toBe(true);

		const png = pngWithExif(fx('photo.png'), t);
		expect(readImageInfo(png)).toMatchObject({ format: 'png', width: 640, height: 480, orientation: 1 });
		expect(exifHasGps(readImageInfo(png)!.exif!)).toBe(true);

		for (const name of ['photo.webp', 'transparent.webp']) {
			const w = webpWithExif(fx(name), t, name === 'photo.webp' ? { width: 640, height: 480 } : { width: 256, height: 256 });
			const info = readImageInfo(w)!;
			expect(info.format).toBe('webp');
			expect(info.width).toBe(name === 'photo.webp' ? 640 : 256);
			expect(exifHasGps(info.exif!)).toBe(true);
			// RIFF size is consistent
			expect(new DataView(w.buffer, w.byteOffset).getUint32(4, true)).toBe(w.length - 8);
		}
	});
});

describe('GIF compositing (fallback path)', () => {
	it('honours every disposal method', () => {
		const gif = parseGIF(fx('animated.gif').slice().buffer);
		expect(gif.lsd).toMatchObject(GIF_SIZE);
		const frames = gif.frames
			.filter((f) => 'image' in f)
			.map((f) => {
				const d = decompressFrame(f as Parameters<typeof decompressFrame>[0], gif.gct, false);
				return { left: d.dims.left, top: d.dims.top, width: d.dims.width, height: d.dims.height, pixels: d.pixels, colorTable: d.colorTable, transparentIndex: d.transparentIndex, disposal: d.disposalType };
			});
		expect(frames.length).toBe(GIF_FRAMES);
		let i = 0;
		for (const rgba of compositeGif(64, 48, frames)) {
			for (const [x, y, want] of GIF_PROBES) {
				const o = (y * 64 + x) * 4;
				expect([rgba[o], rgba[o + 1], rgba[o + 2], rgba[o + 3]], `frame ${i} at ${x},${y}`).toEqual([...want[i]!]);
			}
			i++;
		}
		expect(i).toBe(GIF_FRAMES);
	});
});
