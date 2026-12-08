/**
 * Browser-test helpers (not shipped): fixtures as InputFiles, a ConvertContext that records progress, and output
 * decoding for pixel assertions.
 */
import { ConversionError, detectFormat, isConversionError, resolveOptions, type AnyConverterSpec, type ConvertContext, type InputFile, type OptionValues } from '@univerter/core';

// Vite resolves globs against this file on disk and returns servable URLs (a plain `new URL('../..')` would climb
// out of the server root when this module is served as /src/test-helpers.ts).
const PUBLIC = import.meta.glob('../../../../fixtures/images/public/*', { query: '?url', import: 'default', eager: true }) as Record<string, string>;

export async function fixture(name: string): Promise<InputFile> {
	const url = PUBLIC[`../../../../fixtures/images/public/${name}`];
	if (!url) throw new Error(`no fixture named ${name}`);
	const res = await fetch(url);
	if (!res.ok) throw new Error(`fixture ${name}: HTTP ${res.status}`);
	return inputFrom(name, new Uint8Array(await res.arrayBuffer()));
}

export function inputFrom(name: string, bytes: Uint8Array | Blob, mime = ''): InputFile {
	const blob = bytes instanceof Blob ? bytes : new Blob([bytes as BlobPart], { type: mime });
	const format = detectFormat(name, mime) ?? 'png';
	return { name, type: mime, size: blob.size, format, blob };
}

/** Files the user dropped into fixtures/images/local/ (gitignored). Empty when the folder doesn't exist. */
export const localFixtures: Record<string, () => Promise<string>> = import.meta.glob('../../../../fixtures/images/local/**/*.{jpg,jpeg,png,webp,avif,heic,heif,bmp,gif,svg,JPG,JPEG,PNG,HEIC,HEIF}', {
	query: '?url',
	import: 'default'
}) as Record<string, () => Promise<string>>;

export async function localFixture(key: string): Promise<InputFile> {
	const url = await localFixtures[key]!();
	const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
	return inputFrom(key.split('/').pop()!, bytes);
}

export interface TestCtx extends ConvertContext {
	readonly labels: string[];
	readonly fractions: number[];
	readonly controller: AbortController;
}

export function makeCtx(onProgress?: (f: number, label?: string) => void): TestCtx {
	const controller = new AbortController();
	const labels: string[] = [];
	const fractions: number[] = [];
	return {
		labels,
		fractions,
		controller,
		signal: controller.signal,
		onProgress(f, label) {
			fractions.push(f);
			if (label && labels.at(-1) !== label) labels.push(label);
			onProgress?.(f, label);
		},
		throwIfAborted() {
			if (controller.signal.aborted) throw new ConversionError('cancelled');
		}
	};
}

/** Resolve options against the spec's schema (as the EngineHost does). */
export function opts(spec: AnyConverterSpec, raw: Record<string, unknown> = {}): OptionValues {
	const { values, issues } = resolveOptions(spec.options, raw);
	if (issues.length) throw new Error(`invalid options for ${spec.id}: ${JSON.stringify(issues)}`);
	return values;
}

export interface Pixels {
	readonly width: number;
	readonly height: number;
	at(x: number, y: number): [number, number, number, number];
}

/** Decode an output with the browser (honouring EXIF orientation, like any viewer would). */
export async function pixels(blob: Blob): Promise<Pixels> {
	const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
	const c = new OffscreenCanvas(bmp.width, bmp.height);
	const ctx = c.getContext('2d')!;
	ctx.drawImage(bmp, 0, 0);
	const data = ctx.getImageData(0, 0, bmp.width, bmp.height).data;
	const { width, height } = bmp;
	bmp.close();
	return {
		width,
		height,
		at(x, y) {
			const o = (y * width + x) * 4;
			return [data[o]!, data[o + 1]!, data[o + 2]!, data[o + 3]!];
		}
	};
}

export function near(actual: readonly number[], want: readonly number[], tol: number): boolean {
	return actual.every((v, i) => Math.abs(v - want[i]!) <= tol);
}

export async function expectError(p: Promise<unknown>): Promise<ConversionError> {
	try {
		await p;
	} catch (e) {
		if (isConversionError(e)) return e as ConversionError;
		throw new Error(`expected a ConversionError, got ${String(e)}`);
	}
	throw new Error('expected the conversion to fail');
}

export const bytesOf = async (b: Blob) => new Uint8Array(await b.arrayBuffer());

/** A large, noisy, photo-like JPEG made in the browser (for timing and cancel tests). */
export async function syntheticPhoto(width: number, height: number, type = 'image/jpeg', grain: 'tiled' | 'per-pixel' = 'tiled'): Promise<Blob> {
	const c = new OffscreenCanvas(width, height);
	const ctx = c.getContext('2d')!;
	const g = ctx.createLinearGradient(0, 0, width, height);
	g.addColorStop(0, '#3a7bd5');
	g.addColorStop(0.5, '#e0c3a3');
	g.addColorStop(1, '#2f5d34');
	ctx.fillStyle = g;
	ctx.fillRect(0, 0, width, height);
	let s = 12345;
	const r = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
	for (let i = 0; i < 400; i++) {
		ctx.fillStyle = `hsla(${r() * 360},70%,50%,0.35)`;
		ctx.beginPath();
		ctx.arc(r() * width, r() * height, 10 + r() * width * 0.08, 0, Math.PI * 2);
		ctx.fill();
	}
	if (grain === 'per-pixel') {
		// Worst case for encoders: fine detail everywhere (like a sharp, high-ISO photo).
		const img = ctx.getImageData(0, 0, width, height);
		const d = img.data;
		for (let i = 0; i < d.length; i += 4) {
			const n = (r() - 0.5) * 50;
			d[i] = d[i]! + n;
			d[i + 1] = d[i + 1]! + n;
			d[i + 2] = d[i + 2]! + n;
		}
		ctx.putImageData(img, 0, 0);
		return c.convertToBlob({ type, quality: 0.9 });
	}
	// Grain, in tiles so it stays fast.
	const tile = ctx.createImageData(256, 256);
	for (let i = 0; i < tile.data.length; i += 4) {
		const n = r() * 60;
		tile.data[i] = tile.data[i + 1] = tile.data[i + 2] = n;
		tile.data[i + 3] = 40;
	}
	const tc = new OffscreenCanvas(256, 256);
	tc.getContext('2d')!.putImageData(tile, 0, 0);
	for (let y = 0; y < height; y += 256) for (let x = 0; x < width; x += 256) ctx.drawImage(tc, x, y);
	return c.convertToBlob({ type, quality: 0.9 });
}
