import type { OutputFile } from '@univerter/core';
import { afterAll, describe, expect, it } from 'vitest';
import { readImageInfo, sniffFormat } from './containers.ts';
import { gifToPng, imageToAvif, imageToJpg, imageToPng, imageToWebp } from './specs.ts';
import { bytesOf, fixture, inputFrom, opts, pixels, syntheticPhoto } from './test-helpers.ts';

const worker = new Worker(new URL('./test-worker.ts', import.meta.url), { type: 'module' });
afterAll(() => worker.terminate());
let nextId = 1;

type Result = { ok: true; out: OutputFile[]; labels: string[]; hasDocument: boolean } | { ok: false; code: string; message: string };

function run(kind: 'raster' | 'gif', input: unknown, options: object, target?: string, onLabel?: (l: string, id: number) => void): Promise<Result> {
	const id = nextId++;
	return new Promise((resolve) => {
		const h = (e: MessageEvent) => {
			if (e.data.id !== id) return;
			if (e.data.progress) return onLabel?.(e.data.progress, id);
			worker.removeEventListener('message', h);
			resolve(e.data);
		};
		worker.addEventListener('message', h);
		worker.postMessage({ id, kind, target, input, options });
	});
}

const SPECS = { jpg: imageToJpg, png: imageToPng, webp: imageToWebp, avif: imageToAvif } as const;

describe('engines inside a Web Worker (no DOM)', () => {
	for (const [name, target] of [
		['photo-exif-orientation6.heic', 'jpg'],
		['photo-exif-orientation6.jpg', 'avif'],
		['transparent.png', 'webp'],
		['photo.avif', 'png'],
		['photo.bmp', 'jpg']
	] as const) {
		it(`${name} → ${target}`, async () => {
			const r = await run('raster', await fixture(name), opts(SPECS[target], { maxWidth: 200 }), target);
			if (!r.ok) throw new Error(`${r.code}: ${r.message}`);
			expect(r.hasDocument).toBe(false);
			const bytes = await bytesOf(r.out[0]!.blob);
			expect(sniffFormat(bytes)).toBe(target);
			const px = await pixels(r.out[0]!.blob);
			expect(px.width).toBe(200);
			if (name.includes('orientation6')) expect(px.at(10, 10)[0]).toBeGreaterThan(180); // red top-left: upright
			expect(readImageInfo(bytes)?.exif).toBeUndefined();
			expect(r.labels).toEqual(expect.arrayContaining(['decode', 'resize', 'encode']));
		});
	}

	it('GIF frames', async () => {
		const r = await run('gif', await fixture('animated.gif'), opts(gifToPng));
		if (!r.ok) throw new Error(r.message);
		expect(r.out).toHaveLength(6);
	});

	it('cancel mid-AVIF-encode from inside the worker', async () => {
		const input = inputFrom('big.jpg', await syntheticPhoto(3000, 2000), 'image/jpeg');
		let started = 0;
		const r = await run('raster', input, opts(imageToAvif, { effort: 'small' }), 'avif', (label, id) => {
			if (label === 'encode') {
				started = performance.now();
				setTimeout(() => worker.postMessage({ cancel: id }), 300);
			}
		});
		expect(r.ok).toBe(false);
		expect((r as { code: string }).code).toBe('cancelled');
		expect(performance.now() - started).toBeLessThan(1000);
	});
});
