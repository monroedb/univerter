/// <reference types="vite/client" />
/** The app runs engines in a Web Worker: check the real worker path (nested encoder workers, OffscreenCanvas). */
import { expect, it } from 'vitest';
import { detectFormat, type InputFile } from '@univerter/core';

const urls = import.meta.glob('../../../../fixtures/{audio,video}/public/*', { query: '?url', import: 'default', eager: true }) as Record<string, string>;

async function file(suffix: string): Promise<InputFile> {
	const [path, url] = Object.entries(urls).find(([p]) => p.endsWith(suffix))!;
	const blob = await (await fetch(url)).blob();
	const name = path.split('/').pop()!;
	return { name, type: '', size: blob.size, format: detectFormat(name, '')!, blob };
}

function inWorker(id: string, f: InputFile, options?: Record<string, unknown>): Promise<{ ok: boolean; blob?: Blob; type?: string; inWorker?: boolean; error?: string; probe?: unknown }> {
	const w = new Worker(new URL('./test-worker.ts', import.meta.url), { type: 'module' });
	return new Promise((resolve, reject) => {
		w.onmessage = (e) => {
			w.terminate();
			resolve(e.data);
		};
		w.onerror = (e) => {
			w.terminate();
			reject(new Error(e.message));
		};
		w.postMessage({ id, file: f, options });
	});
}

for (const [id, suffix, type] of [
	['audio-to-mp3', 'tone-stereo-44k.wav', 'audio/mpeg'],
	['audio-to-flac', 'tone-stereo-44k.mp3', 'audio/flac'],
	['audio-to-m4a', 'tone-stereo-48k-opus.ogg', 'audio/mp4'],
	['audio-to-ogg', 'tone-stereo-44k.flac', 'audio/ogg'],
	['video-to-webm', 'h264-aac-360p.mp4', 'video/webm'],
	['video-to-mp4', 'vp9-opus-360p.webm', 'video/mp4'],
	['video-to-gif', 'portrait-rotated-90.mov', 'image/gif'],
	['video-to-mp3', 'h264-aac-360p.mov', 'audio/mpeg']
] as const) {
	it(`${id} from ${suffix} inside a Worker`, async () => {
		const r = await inWorker(id, await file(suffix), id === 'video-to-gif' ? { duration: 1, width: 120 } : undefined);
		expect(r.error).toBeUndefined();
		expect(r.ok).toBe(true);
		expect(r.inWorker).toBe(true);
		expect(r.type).toBe(type);
		expect(r.blob!.size).toBeGreaterThan(500);
	});
}
