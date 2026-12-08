/**
 * Timings for a 12 MP photo (4000 × 3000). Off by default; run with:
 *   VITE_IMAGE_BENCH=1 npx vitest run --project browser src/bench.browser.test.ts
 * A 12 MP HEIC dropped in fixtures/images/local/ named bench*.heic is timed too.
 */
import { describe, expect, it } from 'vitest';
import { createImageEngine } from './engine.ts';
import type { RasterTarget } from './size.ts';
import { imageToAvif, imageToJpg, imageToPng, imageToWebp } from './specs.ts';
import { inputFrom, localFixture, localFixtures, makeCtx, opts, syntheticPhoto } from './test-helpers.ts';

const SPECS = { jpg: imageToJpg, png: imageToPng, webp: imageToWebp, avif: imageToAvif } as const;

describe.skipIf(!import.meta.env.VITE_IMAGE_BENCH)('12 MP timings', () => {
	for (const grain of ['tiled', 'per-pixel'] as const)
	it(`JPEG 4000×3000 (${grain} grain) → every target`, async () => {
		const input = inputFrom('bench.jpg', await syntheticPhoto(4000, 3000, 'image/jpeg', grain), 'image/jpeg');
		const rows: string[] = [];
		const time = async (label: string, target: RasterTarget, raw: Record<string, unknown> = {}, hooks = {}) => {
			const t0 = performance.now();
			const out = await createImageEngine(target, hooks).convert(input, opts(SPECS[target], raw), makeCtx());
			rows.push(`${label.padEnd(34)} ${((performance.now() - t0) / 1000).toFixed(2)} s  ${(out[0]!.blob.size / 1e6).toFixed(2)} MB`);
		};
		await time('jpg (canvas) q82', 'jpg');
		await time('jpg (wasm mozjpeg) q82', 'jpg', {}, { forceWasmEncode: true });
		await time('png (canvas)', 'png');
		await time('webp (canvas) q82', 'webp');
		await time('webp (wasm libwebp) q82', 'webp', {}, { forceWasmEncode: true });
		await time('webp lossless (wasm)', 'webp', { lossless: true });
		await time('avif q60 balanced (speed 8)', 'avif');
		await time('avif q60 fast (speed 10)', 'avif', { effort: 'fast' });
		await time('avif q60 small (speed 6)', 'avif', { effort: 'small' });
		await time('jpg maxWidth 1600', 'jpg', { maxWidth: 1600 });
		console.log(`\n12 MP ${grain} grain, input ${(input.size / 1e6).toFixed(1)} MB (${navigator.userAgent.match(/Chrome\/\S+/)?.[0]}, ${navigator.hardwareConcurrency} cores, crossOriginIsolated=${crossOriginIsolated})\n${rows.join('\n')}`);
		expect(rows.length).toBe(10);
	});

	const heics = Object.keys(localFixtures).filter((k) => /bench[^/]*\.heic$/i.test(k));
	it.skipIf(heics.length === 0)('HEIC 12 MP → JPG / AVIF', async () => {
		for (const key of heics) {
			const input = await localFixture(key);
			for (const target of ['jpg', 'png', 'webp', 'avif'] as const) {
				const t0 = performance.now();
				await createImageEngine(target).convert(input, opts(SPECS[target]), makeCtx());
				console.log(`${key.split('/').pop()} → ${target}: ${((performance.now() - t0) / 1000).toFixed(2)} s`);
			}
		}
	});
});
