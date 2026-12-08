import { describe, expect, it } from 'vitest';
import { exifHasGps, exifOrientation, readImageInfo, sniffFormat } from './containers.ts';
import { createImageEngine } from './engine.ts';
import type { RasterTarget } from './size.ts';
import { imageToAvif, imageToJpg, imageToPng, imageToWebp } from './specs.ts';
import { bytesOf, expectError, fixture, inputFrom, localFixture, localFixtures, makeCtx, near, opts, pixels, syntheticPhoto } from './test-helpers.ts';

const SPECS = { jpg: imageToJpg, png: imageToPng, webp: imageToWebp, avif: imageToAvif } as const;
const TARGETS: RasterTarget[] = ['jpg', 'png', 'webp', 'avif'];

const GREEN = [0, 200, 0];
const BLUE = [0, 0, 230];
const RED = [230, 0, 0];
const YELLOW = [240, 220, 0];

interface Source {
	name: string;
	width: number;
	height: number;
	/** Corner colours TL, TR, BL, BR as displayed. */
	corners?: number[][];
	alpha?: boolean;
	exif?: boolean;
}

const UPRIGHT = [GREEN, BLUE, RED, YELLOW];
const ROTATED = [RED, GREEN, YELLOW, BLUE]; // stored image rotated 90° CW for display
const SOURCES: Source[] = [
	{ name: 'photo.png', width: 640, height: 480, corners: UPRIGHT },
	{ name: 'photo-exif-orientation6.jpg', width: 600, height: 800, corners: ROTATED, exif: true },
	{ name: 'photo-exif-gps.jpg', width: 640, height: 480, corners: UPRIGHT, exif: true },
	{ name: 'photo.webp', width: 640, height: 480, corners: UPRIGHT },
	{ name: 'photo.avif', width: 640, height: 480, corners: UPRIGHT },
	{ name: 'photo.heic', width: 640, height: 480, corners: UPRIGHT },
	{ name: 'photo-exif-orientation6.heic', width: 600, height: 800, corners: ROTATED, exif: true },
	{ name: 'photo.bmp', width: 640, height: 480, corners: UPRIGHT },
	{ name: 'transparent.png', width: 256, height: 256, alpha: true },
	{ name: 'transparent.webp', width: 256, height: 256, alpha: true },
	{ name: 'sequence-with-still.heic', width: 256, height: 256, alpha: true }
];

const TOL: Record<RasterTarget, number> = { png: 6, jpg: 40, webp: 40, avif: 48 };

async function convert(target: RasterTarget, name: string, raw: Record<string, unknown> = {}, hooks = {}) {
	const input = await fixture(name);
	const ctx = makeCtx();
	const out = await createImageEngine(target, hooks).convert(input, opts(SPECS[target], raw), ctx);
	return { out, ctx, input };
}

function checkCorners(px: Awaited<ReturnType<typeof pixels>>, corners: number[][], tol: number, label: string) {
	const m = 16;
	const pts = [
		[m, m],
		[px.width - 1 - m, m],
		[m, px.height - 1 - m],
		[px.width - 1 - m, px.height - 1 - m]
	];
	pts.forEach(([x, y], i) => {
		const got = px.at(x!, y!);
		expect(near(got.slice(0, 3), corners[i]!, tol), `${label}: corner ${i} at ${x},${y} = ${got}, want ${corners[i]}`).toBe(true);
	});
}

describe('every fixture → every target', () => {
	for (const src of SOURCES) {
		const srcFormat = src.name.split('.').pop()!.replace('jpeg', 'jpg');
		for (const target of TARGETS) {
			if (srcFormat === target) continue;
			it(`${src.name} → ${target}`, async () => {
				const { out, ctx } = await convert(target, src.name);
				expect(out).toHaveLength(1);
				const [o] = out;
				expect(o!.path).toBe(src.name.replace(/\.[^.]+$/, `.${target}`));
				expect(o!.type).toBe(target === 'jpg' ? 'image/jpeg' : `image/${target}`);
				const bytes = await bytesOf(o!.blob);
				expect(sniffFormat(bytes)).toBe(target);
				// Metadata is removed by default.
				expect(readImageInfo(bytes)?.exif).toBeUndefined();
				expect(new TextDecoder('latin1').decode(bytes).includes('Exif\0')).toBe(false);
				const px = await pixels(o!.blob);
				expect([px.width, px.height]).toEqual([src.width, src.height]);
				if (src.corners) checkCorners(px, src.corners, TOL[target], `${src.name}→${target}`);
				if (src.alpha) {
					// Opaque green top-right block and red disc survive; the transparent corner is transparent or the JPG background.
					expect(near(px.at(src.width - 10, 10).slice(0, 3), [0, 200, 0], TOL[target])).toBe(true);
					expect(near(px.at(128, 128).slice(0, 3), [220, 20, 20], TOL[target])).toBe(true);
					if (target === 'jpg') expect(near(px.at(5, 5), [255, 255, 255, 255], 8)).toBe(true);
					else expect(px.at(5, 5)[3]).toBeLessThan(10);
				}
				expect(ctx.labels).toEqual(expect.arrayContaining(['decode', 'resize', 'encode']));
				expect(ctx.fractions.at(-1)).toBe(1);
			});
		}
	}
});

describe('options', () => {
	it('quality changes the size a lot (JPG, WebP, AVIF)', async () => {
		for (const target of ['jpg', 'webp', 'avif'] as const) {
			const lo = (await convert(target, 'photo.png', { quality: 30 })).out[0]!.blob.size;
			const hi = (await convert(target, 'photo.png', { quality: 90 })).out[0]!.blob.size;
			expect(hi / lo, `${target}: q30=${lo} q90=${hi}`).toBeGreaterThan(1.8);
		}
	});

	it('"Smaller JPG (slower)" uses MozJPEG: clearly smaller at the same quality, still a valid upright JPEG', async () => {
		const fast = (await convert('jpg', 'photo.png', { quality: 82 })).out[0]!;
		const small = (await convert('jpg', 'photo.png', { quality: 82, smallerJpg: true })).out[0]!;
		expect(small.blob.size / fast.blob.size, `browser=${fast.blob.size} mozjpeg=${small.blob.size}`).toBeLessThan(0.9);
		expect(sniffFormat(await bytesOf(small.blob))).toBe('jpg');
		checkCorners(await pixels(small.blob), UPRIGHT, TOL.jpg, 'mozjpeg');
	});

	it('the probe reports real decoded memory from the header, not the file size', async () => {
		const input = await fixture('photo.png');
		const support = await createImageEngine('jpg').probe!(input, {}, { signal: new AbortController().signal });
		const { width, height } = readImageInfo(await bytesOf(input.blob))!;
		expect(support.kind).toBe('native');
		expect((support as { peakMemoryBytes?: number }).peakMemoryBytes).toBeGreaterThanOrEqual(width! * height! * 4);
	});

	it('resizes within max width/height, keeps aspect, never upscales', async () => {
		let px = await pixels((await convert('jpg', 'photo.png', { maxWidth: 320 })).out[0]!.blob);
		expect([px.width, px.height]).toEqual([320, 240]);
		checkCorners(px, UPRIGHT, 50, 'resized');
		px = await pixels((await convert('png', 'photo.png', { maxWidth: 4000, maxHeight: 4000 })).out[0]!.blob);
		expect([px.width, px.height]).toEqual([640, 480]);
		// Orientation is applied before fitting: 600×800 displayed → 75×100.
		px = await pixels((await convert('webp', 'photo-exif-orientation6.jpg', { maxHeight: 100 })).out[0]!.blob);
		expect([px.width, px.height]).toEqual([75, 100]);
		px = await pixels((await convert('avif', 'photo.heic', { maxWidth: 100, maxHeight: 100 })).out[0]!.blob);
		expect([px.width, px.height]).toEqual([100, 75]);
	});

	it('paints transparency black for JPG when asked', async () => {
		const px = await pixels((await convert('jpg', 'transparent.png', { background: 'black' })).out[0]!.blob);
		expect(near(px.at(5, 5), [0, 0, 0, 255], 8)).toBe(true);
	});

	it('lossless WebP is pixel-exact', async () => {
		const { out } = await convert('webp', 'photo.png', { lossless: true });
		const a = await pixels(out[0]!.blob);
		const b = await pixels((await fixture('photo.png')).blob);
		for (const [x, y] of [[0, 0], [100, 100], [333, 222], [639, 479]]) expect(a.at(x!, y!)).toEqual(b.at(x!, y!));
	});
});

describe('metadata', () => {
	for (const target of ['jpg', 'png', 'webp'] as const) {
		it(`keeps EXIF + GPS in ${target} when "Remove metadata" is off, with orientation reset`, async () => {
			for (const name of ['photo-exif-orientation6.jpg', 'photo-exif-orientation6.heic', 'photo-exif-gps.jpg']) {
				if (name.endsWith(target)) continue;
				const { out } = await convert(target, name, { stripMetadata: false });
				const bytes = await bytesOf(out[0]!.blob);
				const info = readImageInfo(bytes)!;
				expect(info.exif, `${name}→${target}`).toBeDefined();
				expect(exifHasGps(info.exif!)).toBe(true);
				expect(exifOrientation(info.exif!)).toBe(1);
				// Viewers that honour EXIF still see it upright (no double rotation).
				const px = await pixels(out[0]!.blob);
				checkCorners(px, name.includes('orientation6') ? ROTATED : UPRIGHT, TOL[target], `${name}→${target} keep`);
			}
		});
	}

	it('AVIF never carries metadata', async () => {
		const { out } = await convert('avif', 'photo-exif-gps.jpg', { stripMetadata: false });
		expect(readImageInfo(await bytesOf(out[0]!.blob))?.exif).toBeUndefined();
	});
});

describe('WASM fallbacks (browsers without a native decoder/encoder)', () => {
	for (const name of ['photo.avif', 'photo.webp', 'photo.png', 'photo-exif-orientation6.jpg']) {
		it(`decodes ${name} with jsquash, upright`, async () => {
			const { out } = await convert('png', name.endsWith('.png') ? 'photo.png' : name, {}, { forceWasm: true });
			const px = await pixels(out[0]!.blob);
			checkCorners(px, name.includes('orientation6') ? ROTATED : UPRIGHT, 48, name);
		});
	}

	it('encodes JPG, PNG and WebP with jsquash; quality still matters', async () => {
		for (const target of ['jpg', 'png', 'webp'] as const) {
			const { out } = await convert(target, 'photo-exif-orientation6.jpg', { quality: 80 }, { forceWasmEncode: true });
			const bytes = await bytesOf(out[0]!.blob);
			expect(sniffFormat(bytes)).toBe(target);
			checkCorners(await pixels(out[0]!.blob), ROTATED, TOL[target], `wasm ${target}`);
		}
		const lo = (await convert('jpg', 'photo.png', { quality: 30 }, { forceWasmEncode: true })).out[0]!.blob.size;
		const hi = (await convert('jpg', 'photo.png', { quality: 90 }, { forceWasmEncode: true })).out[0]!.blob.size;
		expect(hi / lo).toBeGreaterThan(1.8);
	});
});

describe('errors', () => {
	it('damaged files are corrupt-input with a readable message', async () => {
		for (const [name, target] of [
			['damaged-truncated.png', 'jpg'],
			['damaged.jpg', 'png'],
			['damaged-truncated.png', 'avif']
		] as const) {
			const err = await expectError(convert(target, name));
			expect(err.code, name).toBe('corrupt-input');
			expect(err.message).toMatch(/damaged/i);
			expect(err.message).not.toMatch(/undefined|null|\[object/);
		}
	});

	it('damaged HEIC and AVIF are corrupt-input', async () => {
		for (const name of ['photo.heic', 'photo.avif']) {
			const bytes = await bytesOf((await fixture(name)).blob);
			const cut = bytes.slice(0, Math.floor(bytes.length * 0.5));
			const err = await expectError(createImageEngine('jpg').convert(inputFrom(name, cut), opts(imageToJpg), makeCtx()));
			expect(err.code, name).toBe('corrupt-input');
		}
	});

	it('not an image / empty', async () => {
		let err = await expectError(createImageEngine('jpg').convert(inputFrom('notes.png', new TextEncoder().encode('hello, not a picture')), opts(imageToJpg), makeCtx()));
		expect(err.code).toBe('corrupt-input');
		expect(err.message).toMatch(/isn't a valid PNG/);
		err = await expectError(createImageEngine('jpg').convert(inputFrom('empty.png', new Uint8Array(0)), opts(imageToJpg), makeCtx()));
		expect(err.code).toBe('empty-input');
	});

	it('a HEIC image sequence without a still image is unsupported-input', async () => {
		const err = await expectError(convert('jpg', 'sequence-only.heic'));
		expect(err.code).toBe('unsupported-input');
		expect(err.message).toMatch(/sequence/);
	});

	it('huge images are refused up front (no crash) and the probe warns', async () => {
		const png = (w: number, h: number) => {
			const b = new Uint8Array(33);
			b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
			const dv = new DataView(b.buffer);
			dv.setUint32(16, w);
			dv.setUint32(20, h);
			b.set([8, 6, 0, 0, 0], 24);
			return inputFrom('huge.png', b);
		};
		const engine = createImageEngine('jpg');
		const err = await expectError(engine.convert(png(20000, 20000), opts(imageToJpg), makeCtx()));
		expect(err.code).toBe('too-large');
		expect(err.message).toMatch(/20,000 × 20,000/);
		expect(await engine.probe!(png(20000, 20000), opts(imageToJpg), { signal: new AbortController().signal })).toMatchObject({ kind: 'unsupported' });
		const warn = await engine.probe!(png(12000, 10000), opts(imageToJpg), { signal: new AbortController().signal });
		expect(warn).toMatchObject({ kind: 'native' });
		expect((warn as { note?: string }).note).toMatch(/Very large image \(12,000 × 10,000 px\).*GB/);
		expect(await engine.probe!(await fixture('photo.heic'), opts(imageToJpg), { signal: new AbortController().signal })).toMatchObject({ kind: 'native', peakMemoryBytes: expect.any(Number) });
		expect(await engine.probe!(await fixture('sequence-only.heic'), opts(imageToJpg), { signal: new AbortController().signal })).toMatchObject({ kind: 'unsupported' });
	});
});

describe('cancel', () => {
	it('stops mid-AVIF-encode promptly, and the next AVIF still works', async () => {
		const input = inputFrom('big.jpg', await syntheticPhoto(3000, 2000), 'image/jpeg');
		const ctx = makeCtx();
		let encodingAt = 0;
		const p = createImageEngine('avif').convert(input, opts(imageToAvif, { effort: 'small' }), {
			...ctx,
			onProgress(f, label) {
				ctx.onProgress(f, label);
				if (label === 'encode' && !encodingAt) {
					encodingAt = performance.now();
					setTimeout(() => ctx.controller.abort(), 300);
				}
			}
		});
		const err = await expectError(p);
		const stoppedAfter = performance.now() - encodingAt;
		expect(err.code).toBe('cancelled');
		expect(stoppedAfter).toBeLessThan(1000);
		const { out } = await convert('avif', 'transparent.png');
		expect(sniffFormat(await bytesOf(out[0]!.blob))).toBe('avif');
	});

	it('honours an already-aborted signal', async () => {
		const ctx = makeCtx();
		ctx.controller.abort();
		const err = await expectError(createImageEngine('jpg').convert(await fixture('photo.png'), opts(imageToJpg), ctx));
		expect(err.code).toBe('cancelled');
	});
});

describe('local fixtures (fixtures/images/local, optional)', () => {
	const keys = Object.keys(localFixtures).filter((k) => !/\.(gif|svg)$/i.test(k));
	it.skipIf(keys.length === 0)(`converts ${keys.length} local file(s) to every target`, async () => {
		for (const key of keys) {
			const input = await localFixture(key);
			for (const target of TARGETS) {
				const out = await createImageEngine(target).convert(input, opts(SPECS[target], { maxWidth: 1600, maxHeight: 1600, effort: target === 'avif' ? 'fast' : undefined }), makeCtx());
				const px = await pixels(out[0]!.blob);
				expect(Math.max(px.width, px.height), `${key}→${target}`).toBeLessThanOrEqual(1600);
				expect(sniffFormat(await bytesOf(out[0]!.blob))).toBe(target);
			}
		}
	});
});
