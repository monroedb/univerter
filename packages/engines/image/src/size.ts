/**
 * Pure size and option maths (unit-tested in Node).
 */
import type { OptionValues } from '@univerter/core';

export type RasterTarget = 'png' | 'jpg' | 'webp' | 'avif';

export const MIME: Record<RasterTarget, string> = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', avif: 'image/avif' };

/** Largest canvas area Chrome and Firefox accept (and the most any browser decodes into one bitmap). */
export const MAX_PIXELS = 268_435_456;
/** Largest canvas side length in Chrome/Firefox/Safari. */
export const MAX_SIDE = 32_767;

/** Bytes of memory per pixel at the peak of a conversion (decoded bitmap + canvas + pixel copy + encoder state). */
export const PEAK_BYTES_PER_PIXEL: Record<RasterTarget, number> = { png: 12, jpg: 12, webp: 12, avif: 24 };
/** Baseline: codec code + WASM heaps. */
export const BASE_PEAK_BYTES = 64 * 1024 * 1024;
/** Above this many pixels the UI should warn even on a large machine. */
export const WARN_PIXELS = 100_000_000;

export interface Size {
	readonly width: number;
	readonly height: number;
}

/**
 * Fit `w × h` inside `maxW × maxH`, keeping the aspect ratio and never upscaling. A bound of 0 (or less, or not
 * finite) means "no limit" on that side. Results are at least 1 px.
 */
export function fitWithin(w: number, h: number, maxW = 0, maxH = 0): Size {
	const bw = Number.isFinite(maxW) && maxW > 0 ? maxW : Infinity;
	const bh = Number.isFinite(maxH) && maxH > 0 ? maxH : Infinity;
	const scale = Math.min(1, bw / w, bh / h);
	if (scale >= 1) return { width: w, height: h };
	return { width: Math.max(1, Math.min(bw, Math.round(w * scale))), height: Math.max(1, Math.min(bh, Math.round(h * scale))) };
}

/** Rough peak memory for converting a `width × height` image to `target`. */
export function peakMemoryForPixels(width: number, height: number, target: RasterTarget): number {
	return BASE_PEAK_BYTES + width * height * PEAK_BYTES_PER_PIXEL[target];
}

/**
 * Peak memory from the file size alone (the spec hook gets no pixel dimensions). Compressed photos hold roughly
 * 3-8 pixels per byte (JPEG ≈ 3, HEIC/AVIF ≈ 6-8); we assume 6. The probe reads the real dimensions.
 */
export function peakMemoryForBytes(bytes: number, target: RasterTarget): number {
	return BASE_PEAK_BYTES + bytes * 6 * PEAK_BYTES_PER_PIXEL[target];
}

export interface RasterOptions {
	readonly target: RasterTarget;
	/** 1-100. */
	readonly quality: number;
	readonly maxWidth: number;
	readonly maxHeight: number;
	readonly stripMetadata: boolean;
	/** CSS colour painted under transparent pixels; undefined keeps transparency. */
	readonly background: string | undefined;
	readonly lossless: boolean;
	/** AVIF encoder effort: 'balanced' adapts libavif's speed to the image size. */
	readonly avifEffort: AvifEffort;
	/** JPEG only: encode with MozJPEG (smaller, much slower) instead of the browser's encoder. */
	readonly smallerJpg: boolean;
}

const BACKGROUNDS: Record<string, string> = { white: '#ffffff', black: '#000000' };
export const DEFAULT_QUALITY: Record<RasterTarget, number> = { png: 100, jpg: 82, webp: 82, avif: 60 };

const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

/** Normalise resolved option values for one target (defensive: the host has already validated them). */
export function rasterOptions(target: RasterTarget, o: OptionValues): RasterOptions {
	const quality = Math.round(Math.min(100, Math.max(1, num(o.quality, DEFAULT_QUALITY[target]))));
	const bg = typeof o.background === 'string' ? o.background : 'white';
	return {
		target,
		quality,
		maxWidth: Math.max(0, Math.floor(num(o.maxWidth, 0))),
		maxHeight: Math.max(0, Math.floor(num(o.maxHeight, 0))),
		stripMetadata: o.stripMetadata !== false,
		// Only JPEG has no alpha channel; everything else keeps transparency.
		background: target === 'jpg' ? (BACKGROUNDS[bg] ?? '#ffffff') : undefined,
		lossless: target === 'png' || (target === 'webp' && o.lossless === true),
		avifEffort: o.effort === 'fast' || o.effort === 'small' ? o.effort : 'balanced',
		smallerJpg: target === 'jpg' && o.smallerJpg === true
	};
}

export type AvifEffort = 'fast' | 'balanced' | 'small';

/**
 * libavif speed (0 = slowest/smallest … 10 = fastest). WASM encoding is slow, so 'balanced' uses speed 7 up to
 * ~8 MP and speeds up for bigger images; 'small' spends more time for ~5-10% smaller files.
 */
export function avifSpeedFor(pixels: number, effort: AvifEffort): number {
	if (effort === 'fast') return 10;
	if (effort === 'small') return pixels > 8_000_000 ? 6 : 5;
	if (pixels > 24_000_000) return 9;
	if (pixels > 8_000_000) return 8;
	return 7;
}

/** Map quality 1-100 to the 0-1 range canvas encoders take. Capped below 1 so lossy WebP never turns lossless. */
export const canvasQuality = (q: number) => Math.min(0.99, Math.max(0.01, q / 100));

/** "photo.gif" → "photo-frame-001.png" (3 digits, more when needed). */
export function frameName(base: string, index: number, total: number): string {
	const digits = Math.max(3, String(total).length);
	return `${base}-frame-${String(index + 1).padStart(digits, '0')}.png`;
}

/**
 * Size of a rasterised SVG: `width` (if > 0) wins over `scale`; the aspect ratio is kept.
 */
export function svgOutputSize(intrinsic: Size, scale: number, width: number): Size {
	const s = width > 0 ? width / intrinsic.width : scale > 0 ? scale : 1;
	return { width: Math.max(1, Math.round(intrinsic.width * s)), height: Math.max(1, Math.round(intrinsic.height * s)) };
}
