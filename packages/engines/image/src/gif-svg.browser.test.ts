import { describe, expect, it } from 'vitest';
import { createGifFramesEngine, createSvgEngine } from './engine.ts';
import { GIF_FRAMES, GIF_PROBES } from './gif-expect.ts';
import { gifToPng, svgToPng } from './specs.ts';
import { expectError, fixture, inputFrom, localFixture, localFixtures, makeCtx, near, opts, pixels } from './test-helpers.ts';

describe('GIF → PNG frames', () => {
	for (const mode of ['ImageDecoder', 'gifuct fallback'] as const) {
		it(`all frames, composited with every disposal method (${mode})`, async () => {
			const ctx = makeCtx();
			const out = await createGifFramesEngine({ forceFallback: mode !== 'ImageDecoder' }).convert(await fixture('animated.gif'), opts(gifToPng), ctx);
			expect(out.map((o) => o.path)).toEqual(Array.from({ length: GIF_FRAMES }, (_, i) => `animated-frame-00${i + 1}.png`));
			expect(out[0]!.primary).toBe(true);
			for (let i = 0; i < out.length; i++) {
				expect(out[i]!.type).toBe('image/png');
				const px = await pixels(out[i]!.blob);
				expect([px.width, px.height]).toEqual([64, 48]);
				for (const [x, y, want] of GIF_PROBES) {
					const got = px.at(x, y);
					const w = want[i]!;
					// Fully transparent pixels may carry any colour; compare alpha only.
					const ok = w[3] === 0 ? got[3] === 0 : near(got, w, 2);
					expect(ok, `${mode} frame ${i} at ${x},${y}: ${got} ≠ ${w}`).toBe(true);
				}
			}
			expect(ctx.labels.at(-1)).toBe(`Frame ${GIF_FRAMES} of ${GIF_FRAMES}`);
		});
	}

	it('first frame only → one PNG named after the GIF', async () => {
		for (const forceFallback of [false, true]) {
			const out = await createGifFramesEngine({ forceFallback }).convert(await fixture('animated.gif'), opts(gifToPng, { frames: 'first' }), makeCtx());
			expect(out.map((o) => o.path)).toEqual(['animated.png']);
			const px = await pixels(out[0]!.blob);
			expect(near(px.at(7, 7), [128, 128, 128, 255], 2)).toBe(true);
		}
	});

	it('damaged / non-GIF input is corrupt-input', async () => {
		const bytes = new Uint8Array(await (await fixture('animated.gif')).blob.arrayBuffer());
		for (const forceFallback of [false, true]) {
			const cut = inputFrom('cut.gif', bytes.slice(0, 40));
			const err = await expectError(createGifFramesEngine({ forceFallback }).convert(cut, opts(gifToPng), makeCtx()));
			expect(err.code).toBe('corrupt-input');
			expect(err.message).toMatch(/GIF/);
		}
		const err = await expectError(createGifFramesEngine().convert(await fixture('photo.png').then((f) => ({ ...f, name: 'x.gif', format: 'gif' as const })), opts(gifToPng), makeCtx()));
		expect(err.code).toBe('corrupt-input');
	});

	it('cancel stops between frames', async () => {
		const ctx = makeCtx();
		ctx.controller.abort();
		const err = await expectError(createGifFramesEngine().convert(await fixture('animated.gif'), opts(gifToPng), ctx));
		expect(err.code).toBe('cancelled');
	});

	const gifs = Object.keys(localFixtures).filter((k) => /\.gif$/i.test(k));
	it.skipIf(gifs.length === 0)(`local GIFs (${gifs.length}) give as many frames via both paths`, async () => {
		for (const key of gifs) {
			const input = await localFixture(key);
			const a = await createGifFramesEngine().convert(input, opts(gifToPng), makeCtx());
			const b = await createGifFramesEngine({ forceFallback: true }).convert(input, opts(gifToPng), makeCtx());
			expect(a.length, key).toBe(b.length);
		}
	});
});

describe('SVG → PNG', () => {
	it('renders text and gradients at 2× by default, transparent background', async () => {
		const ctx = makeCtx();
		const out = await createSvgEngine().convert(await fixture('drawing.svg'), opts(svgToPng), ctx);
		expect(out.map((o) => [o.path, o.type])).toEqual([['drawing.png', 'image/png']]);
		const px = await pixels(out[0]!.blob);
		expect([px.width, px.height]).toEqual([400, 200]);
		expect(px.at(2, 30)[0]).toBeGreaterThan(230); // gradient starts red
		expect(px.at(397, 30)[2]).toBeGreaterThan(230); // … ends blue
		expect(near(px.at(390, 190), [0, 200, 0, 255], 3)).toBe(true); // green square, bottom right
		expect(px.at(300, 130)[3]).toBe(0); // transparent background
		// Text: some dark, opaque pixels where "Univerter" is drawn.
		let dark = 0;
		for (let y = 140; y < 180; y++) for (let x = 20; x < 220; x++) if (px.at(x, y)[3] > 200 && px.at(x, y)[0] < 80) dark++;
		expect(dark).toBeGreaterThan(200);
		expect(ctx.labels).toEqual(expect.arrayContaining(['decode', 'encode']));
	});

	it('width overrides scale; white background', async () => {
		const out = await createSvgEngine().convert(await fixture('drawing.svg'), opts(svgToPng, { maxWidth: 100, scale: 8, background: 'white' }), makeCtx());
		const px = await pixels(out[0]!.blob);
		expect([px.width, px.height]).toEqual([100, 50]);
		expect(near(px.at(75, 33), [255, 255, 255, 255], 2)).toBe(true);
	});

	it('hostile SVG: no script runs, nothing is fetched, the rest renders', async () => {
		const g = globalThis as { __svgPwned?: number };
		delete g.__svgPwned;
		const before = performance.getEntriesByType('resource').length;
		const out = await createSvgEngine().convert(await fixture('hostile.svg'), opts(svgToPng, { scale: 1 }), makeCtx());
		await new Promise((r) => setTimeout(r, 200));
		expect(g.__svgPwned).toBeUndefined();
		const fetched = performance.getEntriesByType('resource').slice(before).map((e) => e.name);
		expect(fetched.filter((u) => u.includes('example.invalid'))).toEqual([]);
		const px = await pixels(out[0]!.blob);
		expect([px.width, px.height]).toEqual([100, 100]);
		expect(near(px.at(50, 50), [0, 200, 0, 255], 3)).toBe(true);
	});

	it('broken SVG gives a readable error', async () => {
		const err = await expectError(createSvgEngine().convert(await fixture('broken.svg'), opts(svgToPng), makeCtx()));
		expect(err.code).toBe('corrupt-input');
		expect(err.message).toMatch(/SVG has a syntax error/);
		const notSvg = await expectError(createSvgEngine().convert(inputFrom('x.svg', new TextEncoder().encode('<html><body>hi</body></html>')), opts(svgToPng), makeCtx()));
		expect(notSvg.code).toBe('corrupt-input');
		const empty = await expectError(createSvgEngine().convert(inputFrom('e.svg', new Uint8Array(0)), opts(svgToPng), makeCtx()));
		expect(empty.code).toBe('empty-input');
	});

	it('refuses absurd output sizes', async () => {
		const err = await expectError(
			createSvgEngine().convert(inputFrom('big.svg', new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="10000" height="10000"/>')), opts(svgToPng, { scale: 8 }), makeCtx())
		);
		expect(err.code).toBe('invalid-options');
	});

	it('sizes from viewBox and units', async () => {
		const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 30 10"><rect width="30" height="10" fill="#f00"/></svg>';
		let out = await createSvgEngine().convert(inputFrom('vb.svg', new TextEncoder().encode(svg)), opts(svgToPng, { scale: 1 }), makeCtx());
		let px = await pixels(out[0]!.blob);
		expect([px.width, px.height]).toEqual([30, 10]);
		expect(near(px.at(29, 9), [255, 0, 0, 255], 2)).toBe(true);
		const mm = '<svg xmlns="http://www.w3.org/2000/svg" width="25.4mm" height="1in"><rect width="100%" height="100%" fill="#00f"/></svg>';
		out = await createSvgEngine().convert(inputFrom('mm.svg', new TextEncoder().encode(mm)), opts(svgToPng, { scale: 1 }), makeCtx());
		px = await pixels(out[0]!.blob);
		expect([px.width, px.height]).toEqual([96, 96]);
		expect(near(px.at(95, 95), [0, 0, 255, 255], 2)).toBe(true);
	});

	const svgs = Object.keys(localFixtures).filter((k) => /\.svg$/i.test(k));
	it.skipIf(svgs.length === 0)(`local SVGs (${svgs.length}) render`, async () => {
		for (const key of svgs) {
			const out = await createSvgEngine().convert(await localFixture(key), opts(svgToPng, { scale: 1 }), makeCtx());
			expect((await pixels(out[0]!.blob)).width, key).toBeGreaterThan(0);
		}
	});
});
