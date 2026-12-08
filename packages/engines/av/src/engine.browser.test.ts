/// <reference types="vite/client" />
/**
 * Real conversions in a real browser: every fixture (fixtures/{audio,video}/public, plus any files you drop in
 * fixtures/{audio,video}/local) through every spec that accepts it, via the real `Engine`. Each output is demuxed
 * again with Mediabunny and checked for container, codecs, duration, size, sample rate and channels.
 *
 * Conversions this browser can't do must say so up front (probe → unsupported with a reason) and convert must then
 * throw `unsupported-browser` with the same reason; those cases are counted, logged, and not failures.
 */
import { describe, expect, it } from 'vitest';
import { ALL_FORMATS, BlobSource, Input } from 'mediabunny';
import { ConversionError, defaultOptions, detectFormat, type AnyConverterSpec, type ConvertContext, type InputFile, type OptionValues } from '@univerter/core';
import { specs } from './specs.ts';

const audioUrls = import.meta.glob('../../../../fixtures/audio/{public,local}/*', { query: '?url', import: 'default', eager: true }) as Record<string, string>;
const videoUrls = import.meta.glob('../../../../fixtures/video/{public,local}/*', { query: '?url', import: 'default', eager: true }) as Record<string, string>;

const isDamaged = (p: string) => /damaged/.test(p);
const baseName = (p: string) => p.split('/').pop()!;
const ALL = { ...audioUrls, ...videoUrls };
const usable = Object.keys(ALL).filter((p) => !isDamaged(p) && !/\.(md|txt)$/i.test(p));

async function load(path: string): Promise<InputFile> {
	const url = ALL[path]!;
	const blob = await (await fetch(url)).blob();
	const name = baseName(path);
	const format = detectFormat(name, '');
	if (!format) throw new Error(`unknown fixture format ${name}`);
	return { name, type: blob.type, size: blob.size, format, blob };
}

function ctx(signal = new AbortController().signal, onProgress: ConvertContext['onProgress'] = () => {}): ConvertContext {
	return {
		onProgress,
		signal,
		throwIfAborted: () => {
			if (signal.aborted) throw new ConversionError('cancelled');
		}
	};
}

const spec = (id: string) => specs.find((s) => s.id === id)!;

interface MediaInfo {
	mime: string;
	duration: number;
	video?: { codec: string | null; width: number; height: number };
	audio?: { codec: string | null; sampleRate: number; channels: number; duration: number };
}

async function inspect(blob: Blob): Promise<MediaInfo> {
	const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
	try {
		const v = await input.getPrimaryVideoTrack();
		const a = await input.getPrimaryAudioTrack();
		return {
			mime: await input.getMimeType(),
			duration: await input.computeDuration(),
			...(v ? { video: { codec: await v.getCodec(), width: await v.getDisplayWidth(), height: await v.getDisplayHeight() } } : {}),
			...(a
				? {
						audio: {
							codec: await a.getCodec(),
							sampleRate: await a.getSampleRate(),
							channels: await a.getNumberOfChannels(),
							duration: (await a.computeDuration()) - (await a.getFirstTimestamp())
						}
					}
				: {})
		};
	} finally {
		input.dispose();
	}
}

const EXPECT_AUDIO: Record<string, { mime: RegExp; codec: string }> = {
	mp3: { mime: /audio\/mpeg/, codec: 'mp3' },
	wav: { mime: /audio\/(wav|wave|x-wav)/, codec: 'pcm-s16' },
	ogg: { mime: /ogg/, codec: 'opus' },
	flac: { mime: /flac/, codec: 'flac' },
	m4a: { mime: /mp4/, codec: 'aac' }
};

/** Runs probe + convert; returns null (and logs) when this browser reports it can't. */
async function convertOrSkip(s: AnyConverterSpec, file: InputFile, options: OptionValues, log: string[]) {
	const engine = await s.engine();
	const support = await engine.probe!(file, options, { signal: new AbortController().signal });
	if (support.kind === 'unsupported') {
		log.push(`${s.id} ${file.name}: ${support.reason}`);
		const err = await engine.convert(file, options, ctx()).then(
			() => null,
			(e: unknown) => e
		);
		expect(err, 'convert must fail when probe says unsupported').toBeInstanceOf(ConversionError);
		expect((err as ConversionError).message).toBe(support.reason);
		return null;
	}
	expect(support.kind).toBe('native');
	const progress: number[] = [];
	const out = await engine.convert(file, options, ctx(undefined, (f) => progress.push(f)));
	expect(out).toHaveLength(1);
	expect(out[0]!.blob.size).toBeGreaterThan(0);
	expect(out[0]!.path.endsWith(`.${s.to}`)).toBe(true);
	return { out: out[0]!, support, progress };
}

const skipped: string[] = [];

describe('audio → audio', () => {
	const audioFiles = Object.keys(audioUrls).filter((p) => !isDamaged(p) && !/\.(md|txt)$/i.test(p));
	for (const path of audioFiles) {
		for (const target of ['mp3', 'wav', 'ogg', 'flac', 'm4a'] as const) {
			const s = spec(`audio-to-${target}`);
			const name = baseName(path);
			const fmt = detectFormat(name, '');
			if (!fmt || !s.from.includes(fmt)) continue;
			it(`${name} → ${target}`, async () => {
				const file = await load(path);
				const src = await inspect(file.blob);
				const r = await convertOrSkip(s, file, defaultOptions(s.options), skipped);
				if (!r) return;
				const info = await inspect(r.out.blob);
				expect(info.mime).toMatch(EXPECT_AUDIO[target]!.mime);
				expect(info.audio?.codec).toBe(EXPECT_AUDIO[target]!.codec);
				expect(info.video).toBeUndefined();
				expect(Math.abs(info.audio!.duration - src.audio!.duration)).toBeLessThan(0.2);
				if (target !== 'ogg') expect(info.audio!.sampleRate).toBe(target === 'mp3' ? nearestMp3(src.audio!.sampleRate) : src.audio!.sampleRate);
				else expect(info.audio!.sampleRate).toBe(48000);
				expect(info.audio!.channels).toBe(Math.min(src.audio!.channels, 2));
				expect(r.progress.at(-1) ?? 0).toBeGreaterThan(0.5);
			});
		}
	}
});

function nearestMp3(rate: number) {
	return [48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000].find((r) => r <= rate) ?? 8000;
}

describe('audio options', () => {
	const wav = Object.keys(audioUrls).find((p) => p.endsWith('tone-stereo-44k.wav'))!;
	const cases: [string, OptionValues, (i: MediaInfo) => void][] = [
		['mp3', { bitrate: '96', sampleRate: '22050', channels: 'mono' }, (i) => expect([i.audio!.sampleRate, i.audio!.channels]).toEqual([22050, 1])],
		['m4a', { bitrate: '128', sampleRate: '48000', channels: 'original' }, (i) => expect([i.audio!.sampleRate, i.audio!.channels]).toEqual([48000, 2])],
		['ogg', { bitrate: '96', channels: 'mono' }, (i) => expect([i.audio!.sampleRate, i.audio!.channels]).toEqual([48000, 1])],
		['flac', { sampleRate: '48000', channels: 'mono' }, (i) => expect([i.audio!.sampleRate, i.audio!.channels]).toEqual([48000, 1])],
		['wav', { bitDepth: '24', sampleRate: '22050', channels: 'original' }, (i) => expect([i.audio!.codec, i.audio!.sampleRate]).toEqual(['pcm-s24', 22050])],
		['wav', { bitDepth: '32f', sampleRate: 'original', channels: 'mono' }, (i) => expect([i.audio!.codec, i.audio!.channels]).toEqual(['pcm-f32', 1])]
	];
	for (const [target, opts, check] of cases) {
		it(`wav → ${target} ${JSON.stringify(opts)}`, async () => {
			const s = spec(`audio-to-${target}`);
			const file = await load(wav);
			const r = await convertOrSkip(s, file, { ...defaultOptions(s.options), ...opts }, skipped);
			if (!r) return;
			const info = await inspect(r.out.blob);
			check(info);
			expect(Math.abs(info.audio!.duration - 3)).toBeLessThan(0.2);
		});
	}

	it('MP3 bitrate option changes the size', async () => {
		const s = spec('audio-to-mp3');
		const file = await load(wav);
		const lo = await convertOrSkip(s, file, { ...defaultOptions(s.options), bitrate: '96' }, skipped);
		const hi = await convertOrSkip(s, file, { ...defaultOptions(s.options), bitrate: '320' }, skipped);
		expect(hi!.out.blob.size).toBeGreaterThan(lo!.out.blob.size * 2.5);
	});
});

const VIDEO_EXPECT = { mp4: { mime: /video\/mp4/, video: 'avc', audio: 'aac' }, webm: { mime: /video\/webm/, video: /^vp[89]$/, audio: 'opus' } };

describe('video → video', () => {
	const videoFiles = Object.keys(videoUrls).filter((p) => !isDamaged(p) && !/\.(md|txt)$/i.test(p));
	for (const path of videoFiles) {
		for (const target of ['mp4', 'webm'] as const) {
			const s = spec(`video-to-${target}`);
			const name = baseName(path);
			const fmt = detectFormat(name, '');
			if (!fmt || !s.from.includes(fmt)) continue;
			it(`${name} → ${target}`, async () => {
				const file = await load(path);
				const src = await inspect(file.blob);
				const r = await convertOrSkip(s, file, defaultOptions(s.options), skipped);
				if (!r) return;
				const info = await inspect(r.out.blob);
				const e = VIDEO_EXPECT[target];
				expect(info.mime).toMatch(e.mime);
				expect(info.video?.codec).toMatch(e.video);
				expect([info.video!.width, info.video!.height]).toEqual([src.video!.width, src.video!.height]);
				expect(Math.abs(info.duration - src.duration)).toBeLessThan(0.2);
				if (src.audio) expect(info.audio?.codec).toBe(e.audio);
				else expect(info.audio).toBeUndefined();
			});
		}
	}

	it('resolution option scales the short side, keeps aspect, never upscales', async () => {
		const file = await load(Object.keys(videoUrls).find((p) => p.endsWith('h264-aac-360p.mp4'))!);
		const s = spec('video-to-webm');
		const r = await convertOrSkip(s, file, { ...defaultOptions(s.options), resolution: '240', quality: 'small' }, skipped);
		const info = await inspect(r!.out.blob);
		expect([info.video!.width, info.video!.height]).toEqual([426, 240]);
		const up = await convertOrSkip(s, file, { ...defaultOptions(s.options), resolution: '1080' }, skipped);
		const upInfo = await inspect(up!.out.blob);
		expect([upInfo.video!.width, upInfo.video!.height]).toEqual([640, 360]);
	});

	it('portrait video with a rotation flag stays portrait, and resizes on the short side', async () => {
		const file = await load(Object.keys(videoUrls).find((p) => p.endsWith('portrait-rotated-90.mov'))!);
		const src = await inspect(file.blob);
		expect(src.video!.height).toBeGreaterThan(src.video!.width);
		for (const target of ['mp4', 'webm'] as const) {
			const s = spec(`video-to-${target}`);
			const r = await convertOrSkip(s, file, { ...defaultOptions(s.options), resolution: '240' }, skipped);
			if (!r) continue;
			const info = await inspect(r.out.blob);
			expect([info.video!.width, info.video!.height]).toEqual([240, 426]);
		}
	});

	it('quality option: small file is smaller than high', async () => {
		const file = await load(Object.keys(videoUrls).find((p) => p.endsWith('h264-aac-360p.mp4'))!);
		const s = spec('video-to-webm');
		const small = await convertOrSkip(s, file, { ...defaultOptions(s.options), quality: 'small' }, skipped);
		const high = await convertOrSkip(s, file, { ...defaultOptions(s.options), quality: 'high' }, skipped);
		expect(high!.out.blob.size).toBeGreaterThan(small!.out.blob.size);
	});

	it('WebM codec option: VP8 and VP9 on request, VP9 by default in Chrome', async () => {
		const file = await load(Object.keys(videoUrls).find((p) => p.endsWith('.mp4'))!);
		const s = spec('video-to-webm');
		const codecs: Record<string, string | null | undefined> = {};
		for (const codec of ['auto', 'vp8', 'vp9']) {
			const r = await convertOrSkip(s, file, { ...defaultOptions(s.options), quality: 'small', codec }, skipped);
			if (!r) return;
			codecs[codec] = (await inspect(r.out.blob)).video?.codec;
		}
		expect(codecs).toEqual({ auto: navigator.userAgent.includes('Firefox/') ? codecs.auto : 'vp9', vp8: 'vp8', vp9: 'vp9' });
	});

	it('keep audio off drops the sound', async () => {
		const file = await load(Object.keys(videoUrls).find((p) => p.endsWith('vp9-opus-360p.webm'))!);
		const s = spec('video-to-mp4');
		const r = await convertOrSkip(s, file, { ...defaultOptions(s.options), audio: false }, skipped);
		if (!r) return;
		const info = await inspect(r.out.blob);
		expect(info.audio).toBeUndefined();
		expect(info.video?.codec).toBe('avc');
	});
});

/** Frame count and size of a GIF, read back with the browser's own decoder when it has one, else by parsing. */
async function gifInfo(blob: Blob): Promise<{ frames: number; width: number; height: number }> {
	const b = new Uint8Array(await blob.arrayBuffer());
	expect(String.fromCharCode(...b.subarray(0, 6))).toBe('GIF89a');
	const width = b[6]! | (b[7]! << 8);
	const height = b[8]! | (b[9]! << 8);
	let p = 13;
	if (b[10]! & 0x80) p += 3 << ((b[10]! & 7) + 1);
	let frames = 0;
	const skipSub = () => {
		while (b[p] !== 0) p += b[p]! + 1;
		p++;
	};
	while (p < b.length) {
		const t = b[p++];
		if (t === 0x3b) break;
		if (t === 0x21) {
			p++;
			skipSub();
		} else if (t === 0x2c) {
			frames++;
			const flags = b[p + 8]!;
			p += 9;
			if (flags & 0x80) p += 3 << ((flags & 7) + 1);
			p++; // LZW min code size
			skipSub();
		} else throw new Error(`bad GIF block 0x${t?.toString(16)} at ${p}`);
	}
	return { frames, width, height };
}

describe('video → GIF', () => {
	const videoFiles = Object.keys(videoUrls).filter((p) => !isDamaged(p) && !/\.(md|txt)$/i.test(p));
	for (const path of videoFiles) {
		it(`${baseName(path)} → gif (10 fps, 160 px, 1.5 s)`, async () => {
			const s = spec('video-to-gif');
			const file = await load(path);
			const src = await inspect(file.blob);
			const opts = { ...defaultOptions(s.options), fps: 10, width: 160, start: 0.2, duration: 1.5 };
			const r = await convertOrSkip(s, file, opts, skipped);
			if (!r) return;
			const g = await gifInfo(r.out.blob);
			expect(g.width).toBe(160);
			expect(g.height).toBe(Math.round((160 * src.video!.height) / src.video!.width));
			expect(Math.abs(g.frames - 15)).toBeLessThanOrEqual(1);
			expect(r.progress.at(-1)).toBe(1);
		});
	}

	it('clamps to the end of the clip', async () => {
		const s = spec('video-to-gif');
		const file = await load(Object.keys(videoUrls).find((p) => p.endsWith('vp9-opus-360p.webm'))!);
		const r = await convertOrSkip(s, file, { ...defaultOptions(s.options), fps: 8, width: 96, start: 1, duration: 10 }, skipped);
		const g = await gifInfo(r!.out.blob);
		expect(Math.abs(g.frames - 8)).toBeLessThanOrEqual(1); // 2 s clip → 1 s from start=1
	});

	it('start past the end is a readable option error', async () => {
		const s = spec('video-to-gif');
		const engine = await s.engine();
		const file = await load(Object.keys(videoUrls).find((p) => p.endsWith('vp9-opus-360p.webm'))!);
		const err = (await engine.convert(file, { ...defaultOptions(s.options), start: 30 }, ctx()).catch((e) => e)) as ConversionError;
		expect(err.code).toBe('invalid-options');
		expect(err.message).toMatch(/past the end/);
	});
});

describe('video → MP3', () => {
	const videoFiles = Object.keys(videoUrls).filter((p) => !isDamaged(p) && !/\.(md|txt)$/i.test(p));
	for (const path of videoFiles) {
		it(`${baseName(path)} → mp3`, async () => {
			const s = spec('video-to-mp3');
			const file = await load(path);
			const src = await inspect(file.blob);
			const engine = await s.engine();
			if (!src.audio) {
				const support = await engine.probe!(file, defaultOptions(s.options), { signal: new AbortController().signal });
				expect(support).toEqual({ kind: 'unsupported', reason: 'This video has no sound.', code: 'unsupported-input' });
				const err = (await engine.convert(file, defaultOptions(s.options), ctx()).catch((e) => e)) as ConversionError;
				expect(err.code).toBe('unsupported-input');
				expect(err.message).toBe('This video has no sound.');
				return;
			}
			const r = await convertOrSkip(s, file, defaultOptions(s.options), skipped);
			if (!r) return;
			const info = await inspect(r.out.blob);
			expect(info.audio?.codec).toBe('mp3');
			expect(info.video).toBeUndefined();
			expect(Math.abs(info.audio!.duration - src.audio.duration)).toBeLessThan(0.2);
		});
	}
});

describe('errors', () => {
	it('truncated MP4 → a readable error (a misleading one with mediabunny 1.66.3, see the comment)', async () => {
		for (const id of ['video-to-mp4', 'video-to-webm', 'video-to-gif', 'video-to-mp3']) {
			const s = spec(id);
			const engine = await s.engine();
			const file = await load(Object.keys(videoUrls).find((p) => p.endsWith('damaged-truncated.mp4'))!);
			const support = await engine.probe!(file, defaultOptions(s.options), { signal: new AbortController().signal });
			expect(support.kind).toBe('unsupported');
			const err = (await engine.convert(file, defaultOptions(s.options), ctx()).catch((e) => e)) as ConversionError;
			expect(err).toBeInstanceOf(ConversionError);
			// mediabunny 1.66.3 (pinned until Dec 10, docs/DECISIONS.md known issues) reads a truncated MP4 as having no
			// track; 1.66.5 reports it as damaged. With 1.66.5, restore: code 'corrupt-input', message
			// "This file looks damaged or incomplete."
			expect(err.code).toBe('unsupported-input');
			expect(err.message).toBe(id === 'video-to-mp3' ? 'This video has no sound.' : 'This file has no video track.');
		}
	});

	it('truncated FLAC → corrupt-input, or a shorter file (decoders keep what they can)', async () => {
		const s = spec('audio-to-mp3');
		const engine = await s.engine();
		const file = await load(Object.keys(audioUrls).find((p) => p.endsWith('damaged-truncated.flac'))!);
		const res = await engine.convert(file, defaultOptions(s.options), ctx()).catch((e) => e);
		if (res instanceof Error) {
			expect((res as ConversionError).code, String(res)).toBe('corrupt-input');
		} else {
			const info = await inspect((res as { blob: Blob }[])[0]!.blob);
			expect(info.audio!.duration).toBeLessThan(3);
		}
	});

	it('random bytes named .mp3 → corrupt-input', async () => {
		const s = spec('audio-to-wav');
		const engine = await s.engine();
		const bytes = new Uint8Array(8192).map((_, i) => (i * 2654435761) >>> 24);
		const blob = new Blob([bytes]);
		const err = (await engine.convert({ name: 'noise.mp3', type: '', size: blob.size, format: 'mp3', blob }, defaultOptions(s.options), ctx()).catch((e) => e)) as ConversionError;
		expect(err.code).toBe('corrupt-input');
	});

	it('empty file → empty-input', async () => {
		const s = spec('audio-to-wav');
		const engine = await s.engine();
		const blob = new Blob([]);
		const err = (await engine.convert({ name: 'x.mp3', type: '', size: 0, format: 'mp3', blob }, defaultOptions(s.options), ctx()).catch((e) => e)) as ConversionError;
		expect(err.code).toBe('empty-input');
	});
});

describe('cancel', () => {
	it('stops a video conversion promptly', async () => {
		const s = spec('video-to-webm');
		const engine = await s.engine();
		const file = await load(Object.keys(videoUrls).find((p) => p.endsWith('hevc-aac-720p-iphone-like.mov')) ?? Object.keys(videoUrls).find((p) => p.endsWith('h264-aac-360p.mp4'))!);
		const ac = new AbortController();
		let abortedAt = 0;
		const started = engine.convert(file, { ...defaultOptions(s.options), quality: 'high' }, ctx(ac.signal, (f) => {
			if (f > 0.05 && !ac.signal.aborted) {
				abortedAt = performance.now();
				ac.abort();
			}
		}));
		const err = (await started.catch((e) => e)) as ConversionError;
		if (abortedAt === 0) return; // finished before any progress (shouldn't happen)
		expect(err).toBeInstanceOf(ConversionError);
		expect(err.code).toBe('cancelled');
		expect(performance.now() - abortedAt).toBeLessThan(1000);
	});

	it('stops a GIF promptly', async () => {
		const s = spec('video-to-gif');
		const engine = await s.engine();
		const file = await load(Object.keys(videoUrls).find((p) => p.endsWith('h264-aac-360p.mp4'))!);
		const ac = new AbortController();
		let calls = 0;
		const err = (await engine
			.convert(file, { ...defaultOptions(s.options), fps: 30, width: 320, duration: 3 }, ctx(ac.signal, () => {
				if (++calls === 3) ac.abort();
			}))
			.catch((e) => e)) as ConversionError;
		expect(err.code).toBe('cancelled');
		expect(calls).toBeLessThan(6);
	});
});

describe('probe', () => {
	it('reports HEVC as this browser actually supports it', async () => {
		const file = await load(Object.keys(videoUrls).find((p) => p.endsWith('hevc-aac-720p-iphone-like.mov'))!);
		const input = new Input({ source: new BlobSource(file.blob), formats: ALL_FORMATS });
		const track = (await input.getPrimaryVideoTrack())!;
		expect(await track.getCodec()).toBe('hevc');
		const config = (await track.getDecoderConfig())!;
		input.dispose();
		const decodes = typeof VideoDecoder !== 'undefined' && (await VideoDecoder.isConfigSupported(config)).supported === true;
		for (const id of ['video-to-mp4', 'video-to-webm', 'video-to-gif']) {
			const s = spec(id);
			const support = await (await s.engine()).probe!(file, defaultOptions(s.options), { signal: new AbortController().signal });
			if (decodes) expect(support.kind, `${id}: ${JSON.stringify(support)}`).not.toBe('unsupported');
			else {
				expect(support.kind).toBe('unsupported');
				expect((support as { reason: string }).reason).toMatch(/HEVC/);
			}
		}
		console.log(`[av] HEVC decode in this browser: ${decodes}`);
	});

	it('names the engine in the note', async () => {
		const s = spec('audio-to-mp3');
		const file = await load(Object.keys(audioUrls).find((p) => p.endsWith('tone-stereo-44k.wav'))!);
		const support = await (await s.engine()).probe!(file, defaultOptions(s.options), { signal: new AbortController().signal });
		expect(support).toEqual({ kind: 'native', note: 'MP3 (bundled encoder)' });
	});

	it('logs what this browser could not do', () => {
		console.log(`[av] skipped as unsupported in this browser (${skipped.length}):\n${skipped.join('\n')}`);
	});
});

void usable;
