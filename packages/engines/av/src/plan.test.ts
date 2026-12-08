import { describe, expect, it } from 'vitest';
import { defaultOptions } from '@univerter/core';
import { audioSpecs, specs, videoToGif } from './specs.ts';
import {
	audioPlan,
	cantDecodeReason,
	cantEncodeReason,
	codecName,
	formatTime,
	gifPlan,
	nearestMp3SampleRate,
	pickWebmCodec,
	progressLabel,
	scaleToShortSide,
	videoQuality
} from './plan.ts';
import { wasmAudioEncodeSupports } from './encoders.ts';

describe('audioPlan', () => {
	it('maps each target to its codec and MIME', () => {
		expect(audioPlan('mp3', {})).toMatchObject({ codec: 'mp3', mime: 'audio/mpeg', bitrate: 192_000 });
		expect(audioPlan('m4a', {})).toMatchObject({ codec: 'aac', mime: 'audio/mp4' });
		expect(audioPlan('ogg', {})).toMatchObject({ codec: 'opus', mime: 'audio/ogg', bitrate: 128_000, sampleRate: 48000 });
		expect(audioPlan('flac', {})).toMatchObject({ codec: 'flac', mime: 'audio/flac' });
		expect(audioPlan('wav', {})).toMatchObject({ codec: 'pcm-s16', mime: 'audio/wav' });
	});

	it('reads bitrate, sample rate and channels', () => {
		const p = audioPlan('mp3', { bitrate: '320', sampleRate: '22050', channels: 'mono' });
		expect(p).toMatchObject({ bitrate: 320_000, sampleRate: 22050, numberOfChannels: 1 });
		const keep = audioPlan('m4a', { bitrate: '128', sampleRate: 'original', channels: 'original' });
		expect(keep.sampleRate).toBeUndefined();
		expect(keep.numberOfChannels).toBeUndefined();
		expect(audioPlan('flac', { channels: 'stereo' }).numberOfChannels).toBe(2);
	});

	it('lossless targets carry no bitrate; WAV bit depth picks the PCM codec', () => {
		expect(audioPlan('flac', { bitrate: '320' }).bitrate).toBeUndefined();
		expect(audioPlan('wav', { bitDepth: '24' }).codec).toBe('pcm-s24');
		expect(audioPlan('wav', { bitDepth: '32f' }).codec).toBe('pcm-f32');
	});

	it('Opus is always 48 kHz', () => {
		expect(audioPlan('ogg', { sampleRate: '22050' }).sampleRate).toBe(48000);
	});

	it('every spec default resolves to a valid plan', () => {
		for (const s of audioSpecs) {
			const target = s.to as Parameters<typeof audioPlan>[0];
			const p = audioPlan(target, defaultOptions(s.options));
			expect(p.extension).toBe(target);
		}
	});
});

describe('sizes and quality', () => {
	it('MP3 sample rate falls back to the nearest LAME rate at or below the source', () => {
		expect(nearestMp3SampleRate(96000)).toBe(48000);
		expect(nearestMp3SampleRate(44100)).toBe(44100);
		expect(nearestMp3SampleRate(37800)).toBe(32000);
		expect(nearestMp3SampleRate(4000)).toBe(8000);
	});

	it('scales on the short side, keeps aspect, even dimensions, never upscales', () => {
		expect(scaleToShortSide(1920, 1080, '720')).toEqual({ width: 1280, height: 720 });
		expect(scaleToShortSide(1080, 1920, '720')).toEqual({ width: 720, height: 1280 });
		expect(scaleToShortSide(640, 360, '240')).toEqual({ width: 426, height: 240 });
		expect(scaleToShortSide(641, 359, '240')).toEqual({ width: 428, height: 240 });
		expect(scaleToShortSide(640, 360, '1080')).toBeNull();
		expect(scaleToShortSide(640, 360, 'original')).toBeNull();
	});

	it('maps quality choices', () => {
		expect(videoQuality('high')).toBe('high');
		expect(videoQuality('balanced')).toBe('medium');
		expect(videoQuality('small')).toBe('low');
		expect(videoQuality(undefined)).toBe('medium');
	});
});

describe('gifPlan', () => {
	const track = { start: 0, end: 3, displayWidth: 640, displayHeight: 360 };
	it('samples fps × duration frames from start', () => {
		const p = gifPlan({ fps: 10, width: 160, start: 0.5, duration: 2 }, track);
		expect(p.timestamps).toHaveLength(20);
		expect(p.timestamps[0]).toBe(0.5);
		expect(p.timestamps[1]).toBeCloseTo(0.6);
		expect([p.width, p.height]).toEqual([160, 90]);
	});
	it('clamps to the clip end and never upscales', () => {
		const p = gifPlan({ fps: 12, width: 1280, start: 2, duration: 10 }, track);
		expect(p.timestamps).toHaveLength(12);
		expect(p.width).toBe(640);
	});
	it('is empty when start is past the end', () => {
		expect(gifPlan({ fps: 12, width: 480, start: 5, duration: 1 }, track).timestamps).toEqual([]);
	});
	it('respects a non-zero track start', () => {
		const p = gifPlan({ fps: 4, width: 100, start: 0, duration: 1 }, { ...track, start: 1.25 });
		expect(p.timestamps[0]).toBe(1.25);
	});
	it('spec defaults give a sensible plan', () => {
		const p = gifPlan(defaultOptions(videoToGif.options), { start: 0, end: 60, displayWidth: 1920, displayHeight: 1080 });
		expect(p.timestamps).toHaveLength(120);
		expect([p.width, p.height]).toEqual([480, 270]);
	});
});

describe('readable reasons', () => {
	it('names HEVC and iPhones', () => {
		expect(cantDecodeReason('video', 'hevc')).toMatch(/^This browser can't decode HEVC video \(common in iPhone MOV files\)\./);
		expect(cantDecodeReason('audio', 'ac3')).toBe("This browser can't decode the AC-3 (Dolby Digital) audio in this file.");
		expect(cantDecodeReason('video', null)).toBe("This file's video uses a codec we don't recognise.");
		expect(cantEncodeReason('video', 'avc', 'Try converting to WebM instead.')).toBe("This browser can't encode H.264 video. Try converting to WebM instead.");
		expect(codecName('pcm-s16')).toBe('PCM');
	});
	it('formats progress labels', () => {
		expect(formatTime(75.9)).toBe('1:15');
		expect(progressLabel(30, 125)).toBe('0:30 of 2:05');
		expect(progressLabel(3, 0)).toBe('0:03');
	});
});

describe('WASM encoder limits', () => {
	it('match the extensions', () => {
		expect(wasmAudioEncodeSupports('mp3', { sampleRate: 44100, numberOfChannels: 2 })).toBe(true);
		expect(wasmAudioEncodeSupports('mp3', { sampleRate: 96000, numberOfChannels: 2 })).toBe(false);
		expect(wasmAudioEncodeSupports('mp3', { sampleRate: 48000, numberOfChannels: 6 })).toBe(false);
		expect(wasmAudioEncodeSupports('aac', { sampleRate: 48000, numberOfChannels: 2, bitrate: 128000 })).toBe(true);
		expect(wasmAudioEncodeSupports('aac', { sampleRate: 48000, numberOfChannels: 2 })).toBe(false);
		expect(wasmAudioEncodeSupports('flac', { sampleRate: 44100, numberOfChannels: 2 })).toBe(true);
		expect(wasmAudioEncodeSupports('opus', { sampleRate: 48000, numberOfChannels: 2 })).toBe(false);
	});
});

describe('specs', () => {
	it('keeps ids and lazy loaders', () => {
		expect(specs.map((s) => s.id)).toEqual([
			'audio-to-mp3',
			'audio-to-wav',
			'audio-to-ogg',
			'audio-to-flac',
			'audio-to-m4a',
			'video-to-mp4',
			'video-to-webm',
			'video-to-gif',
			'video-to-mp3'
		]);
		for (const s of specs) expect(typeof s.engine).toBe('function');
	});
	it('reports unsupported in Node (no WebCodecs) with a plain reason', async () => {
		for (const s of specs) {
			const r = await s.available!();
			expect(r.kind).toBe('unsupported');
			expect((r as { reason: string }).reason).toMatch(/^This browser can't/);
		}
	});
	it('memory estimates grow with input and options', () => {
		const MB = 1024 * 1024;
		const wav = audioSpecs.find((s) => s.to === 'wav')!;
		const mp3 = audioSpecs.find((s) => s.to === 'mp3')!;
		expect(wav.estimatePeakMemory!(10 * MB, {})).toBeGreaterThan(mp3.estimatePeakMemory!(10 * MB, {}));
		const mp4 = specs.find((s) => s.id === 'video-to-mp4')!;
		expect(mp4.estimatePeakMemory!(1000 * MB, { resolution: '2160' })).toBeGreaterThan(mp4.estimatePeakMemory!(1000 * MB, { resolution: '720' }));
		const big = videoToGif.estimatePeakMemory!(0, { fps: 30, width: 1280, duration: 60 });
		const small = videoToGif.estimatePeakMemory!(0, { fps: 10, width: 320, duration: 5 });
		expect(big).toBeGreaterThan(small * 10);
	});
});

describe('pickWebmCodec', () => {
	const env = (firefox: boolean, shortSide: number, vp9 = true, vp8 = true) => ({ firefox, shortSide, vp9, vp8 });
	it('auto: VP9 everywhere except Firefox at 720p and above', () => {
		expect(pickWebmCodec('auto', env(false, 1080))).toBe('vp9');
		expect(pickWebmCodec(undefined, env(false, 1080))).toBe('vp9');
		expect(pickWebmCodec('auto', env(true, 1080))).toBe('vp8');
		expect(pickWebmCodec('auto', env(true, 720))).toBe('vp8');
		expect(pickWebmCodec('auto', env(true, 480))).toBe('vp9');
	});
	it('auto falls back to whichever codec the browser can encode', () => {
		expect(pickWebmCodec('auto', env(false, 1080, false, true))).toBe('vp8');
		expect(pickWebmCodec('auto', env(true, 1080, true, false))).toBe('vp9');
		expect(pickWebmCodec('auto', env(false, 1080, false, false))).toBeNull();
	});
	it('honours an explicit choice only when it is encodable', () => {
		expect(pickWebmCodec('vp9', env(true, 1080))).toBe('vp9');
		expect(pickWebmCodec('vp8', env(false, 360))).toBe('vp8');
		expect(pickWebmCodec('vp9', env(false, 360, false, true))).toBeNull();
		expect(pickWebmCodec('bogus', env(false, 360))).toBe('vp9');
	});
});
