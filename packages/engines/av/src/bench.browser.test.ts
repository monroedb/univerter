/// <reference types="vite/client" />
/**
 * Rough speed numbers. Runs only when you drop a file named `bench-*.mp4|mov|webm` in fixtures/video/local/
 * (gitignored); prints `[av-bench]` lines. Never fails on speed.
 */
import { it } from 'vitest';
import { ConversionError, defaultOptions, detectFormat, type OptionValues } from '@univerter/core';
import { specs } from './specs.ts';

const benchUrls = import.meta.glob('../../../../fixtures/video/local/bench-*.{mp4,mov,webm}', { query: '?url', import: 'default', eager: true }) as Record<string, string>;

const runs: [string, OptionValues][] = [
	['video-to-webm', {}],
	['video-to-mp4', { resolution: '720' }],
	['video-to-mp4', { quality: 'small' }],
	['video-to-mp3', {}],
	['video-to-gif', {}]
];

if (Object.keys(benchUrls).length === 0) it.skip('bench (drop a bench-*.mp4 in fixtures/video/local/ to run)', () => {});

for (const [path, url] of Object.entries(benchUrls)) {
	for (const [id, opts] of runs) {
		it(`bench ${path.split('/').pop()} ${id} ${JSON.stringify(opts)}`, async () => {
			const blob = await (await fetch(url)).blob();
			const name = path.split('/').pop()!;
			const s = specs.find((x) => x.id === id)!;
			const engine = await s.engine();
			const t0 = performance.now();
			const out = await engine.convert(
				{ name, type: blob.type, size: blob.size, format: detectFormat(name, '')!, blob },
				{ ...defaultOptions(s.options), ...opts },
				{ onProgress() {}, signal: new AbortController().signal, throwIfAborted() {} }
			).catch((e: ConversionError) => e);
			const ms = performance.now() - t0;
			const size = out instanceof Error ? `error ${out.message}` : `${(out[0]!.blob.size / 1e6).toFixed(1)} MB`;
			console.log(`[av-bench] ${navigator.userAgent.match(/(Chrome|Firefox|Version)\/[\d.]+/)?.[0]} ${name} ${id} ${JSON.stringify(opts)}: ${(ms / 1000).toFixed(1)} s → ${size}`);
		}, 600_000);
	}
}
