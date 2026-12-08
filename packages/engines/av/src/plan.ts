/**
 * Pure helpers for the audio/video engine: option → encoder settings mapping, scaling maths, GIF frame plans and the
 * plain-language reasons shown when a browser can't do something. No Mediabunny or WebCodecs here, so this is unit
 * tested in Node.
 */
import type { OptionValues } from '@univerter/core';

export type AudioTarget = 'mp3' | 'wav' | 'ogg' | 'flac' | 'm4a';
export type VideoTarget = 'mp4' | 'webm';
/** Mediabunny codec ids we produce or report on (subset of its `AudioCodec` / `VideoCodec`). */
export type AudioCodecId = 'mp3' | 'aac' | 'opus' | 'flac' | 'vorbis' | 'pcm-s16' | 'pcm-s24' | 'pcm-f32' | (string & {});
export type VideoCodecId = 'avc' | 'hevc' | 'vp8' | 'vp9' | 'av1' | 'prores' | (string & {});

export interface AudioPlan {
	readonly target: AudioTarget;
	readonly codec: 'mp3' | 'aac' | 'opus' | 'flac' | 'pcm-s16' | 'pcm-s24' | 'pcm-f32';
	/** Bits per second, for lossy codecs. */
	readonly bitrate?: number;
	/** Hz; undefined keeps the source rate. */
	readonly sampleRate?: number;
	/** 1 or 2; undefined keeps the source layout. */
	readonly numberOfChannels?: number;
	readonly mime: string;
	readonly extension: string;
}

const AUDIO_MIME: Record<AudioTarget, string> = {
	mp3: 'audio/mpeg',
	wav: 'audio/wav',
	ogg: 'audio/ogg',
	flac: 'audio/flac',
	m4a: 'audio/mp4'
};

function int(value: unknown): number | undefined {
	const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
	return Number.isFinite(n) && n > 0 ? Math.round(n) : undefined;
}

/** Maps the resolved option values of an `audio-to-*` / `video-to-mp3` spec to encoder settings. */
export function audioPlan(target: AudioTarget, options: OptionValues): AudioPlan {
	const kbps = int(options.bitrate);
	const channels = options.channels === 'mono' ? 1 : options.channels === 'stereo' ? 2 : undefined;
	let sampleRate = options.sampleRate === 'original' ? undefined : int(options.sampleRate);
	let codec: AudioPlan['codec'];
	switch (target) {
		case 'mp3':
			codec = 'mp3';
			break;
		case 'm4a':
			codec = 'aac';
			break;
		case 'ogg':
			codec = 'opus';
			// Opus always runs at 48 kHz internally; encoders reject 44.1/22.05 kHz input.
			sampleRate = 48000;
			break;
		case 'flac':
			codec = 'flac';
			break;
		case 'wav':
			codec = options.bitDepth === '24' ? 'pcm-s24' : options.bitDepth === '32f' ? 'pcm-f32' : 'pcm-s16';
			break;
	}
	const lossy = codec === 'mp3' || codec === 'aac' || codec === 'opus';
	return {
		target,
		codec,
		...(lossy ? { bitrate: (kbps ?? (target === 'ogg' ? 128 : 192)) * 1000 } : {}),
		...(sampleRate !== undefined ? { sampleRate } : {}),
		...(channels !== undefined ? { numberOfChannels: channels } : {}),
		mime: AUDIO_MIME[target],
		extension: target
	};
}

/** MP3 (LAME) only takes the MPEG-1/2/2.5 sample rates; pick the nearest one at or below the source. */
export const MP3_SAMPLE_RATES = [48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000] as const;
export function nearestMp3SampleRate(rate: number): number {
	return MP3_SAMPLE_RATES.find((r) => r <= rate) ?? 8000;
}

export type QualityLevel = 'high' | 'medium' | 'low';
export function videoQuality(value: unknown): QualityLevel {
	return value === 'high' ? 'high' : value === 'small' ? 'low' : 'medium';
}

/**
 * Output size for a "resolution" choice, interpreted as the short side (so 1080p of a portrait 1080×1920 video stays
 * 1080×1920). Never upscales. Returns null when the original size should be kept. Dimensions are even (H.264/VP9
 * with 4:2:0 chroma need that).
 */
export function scaleToShortSide(width: number, height: number, resolution: unknown): { width: number; height: number } | null {
	const target = int(resolution);
	if (target === undefined || width <= 0 || height <= 0) return null;
	const short = Math.min(width, height);
	if (short <= target) return null;
	const k = target / short;
	return { width: even(width * k), height: even(height * k) };
}

export function even(n: number): number {
	return Math.max(2, Math.round(n / 2) * 2);
}

export interface GifPlan {
	readonly width: number;
	readonly height: number;
	readonly fps: number;
	/** Presentation timestamps (seconds) to sample, in order. */
	readonly timestamps: number[];
	/** Delay of each frame in ms (GIF stores centiseconds). */
	readonly delayMs: number;
	readonly start: number;
	readonly end: number;
}

/**
 * Frame plan for video → GIF. `trackStart`/`trackEnd` are the video track's first and last timestamps (seconds),
 * `displayWidth`/`displayHeight` its size after rotation.
 */
export function gifPlan(
	options: OptionValues,
	track: { start: number; end: number; displayWidth: number; displayHeight: number }
): GifPlan {
	const fps = clamp(Number(options.fps) || 12, 1, 50);
	const requestedWidth = clamp(Math.round(Number(options.width) || 480), 16, 4096);
	const width = Math.min(requestedWidth, track.displayWidth);
	const height = Math.max(1, Math.round((width * track.displayHeight) / track.displayWidth));
	const start = track.start + Math.max(0, Number(options.start) || 0);
	const length = Number(options.duration) > 0 ? Number(options.duration) : 10;
	const end = Math.min(track.end, start + length);
	const timestamps: number[] = [];
	if (end > start) {
		const count = Math.max(1, Math.round((end - start) * fps));
		for (let i = 0; i < count; i++) timestamps.push(start + i / fps);
	}
	return { width, height, fps, timestamps, delayMs: 1000 / fps, start, end };
}

function clamp(n: number, lo: number, hi: number): number {
	return Math.min(hi, Math.max(lo, n));
}

const CODEC_NAMES: Record<string, string> = {
	avc: 'H.264',
	hevc: 'HEVC (H.265)',
	vp8: 'VP8',
	vp9: 'VP9',
	av1: 'AV1',
	prores: 'ProRes',
	aac: 'AAC',
	mp3: 'MP3',
	opus: 'Opus',
	vorbis: 'Vorbis',
	flac: 'FLAC',
	ac3: 'AC-3 (Dolby Digital)',
	eac3: 'E-AC-3 (Dolby Digital Plus)',
	dts: 'DTS',
	truehd: 'Dolby TrueHD',
	ulaw: 'µ-law',
	alaw: 'A-law'
};

export function codecName(codec: string | null | undefined): string {
	if (!codec) return 'an unknown codec';
	if (codec.startsWith('pcm-')) return 'PCM';
	return CODEC_NAMES[codec] ?? codec.toUpperCase();
}

/** "This browser can't decode HEVC video (common in iPhone MOV files)." */
export function cantDecodeReason(kind: 'video' | 'audio', codec: string | null | undefined): string {
	if (!codec) return `This file's ${kind} uses a codec we don't recognise.`;
	if (kind === 'video' && codec === 'hevc') return "This browser can't decode HEVC video (common in iPhone MOV files). Try Safari, or Chrome/Edge on a device with HEVC support.";
	if (kind === 'video' && codec === 'prores') return "This browser can't decode ProRes video.";
	if (kind === 'audio') return `This browser can't decode the ${codecName(codec)} audio in this file.`;
	return `This browser can't decode ${codecName(codec)} video.`;
}

export function cantEncodeReason(kind: 'video' | 'audio', codec: string, hint?: string): string {
	const base = `This browser can't encode ${codecName(codec)} ${kind}.`;
	return hint ? `${base} ${hint}` : base;
}

export const NO_SOUND = 'This video has no sound.';
export const NO_AUDIO_TRACK = 'This file has no audio track.';
export const NO_VIDEO_TRACK = 'This file has no video track.';
export const DAMAGED = 'This file looks damaged or incomplete.';

/** m:ss for progress labels. */
export function formatTime(seconds: number): string {
	const s = Math.max(0, Math.floor(seconds));
	return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function progressLabel(processed: number, total: number): string {
	return total > 0 ? `${formatTime(processed)} of ${formatTime(total)}` : formatTime(processed);
}

export type WebmCodecChoice = 'auto' | 'vp9' | 'vp8';

/**
 * WebM video codec. "auto" prefers VP9 (smaller files), except in Firefox at 720p and above, where VP9 encoding is
 * about 3× slower than real time and overshoots the bitrate; VP8 is ~4× faster there. An explicit choice is honoured
 * when the browser can encode it; otherwise null (the caller explains why). Falls back between the two in auto.
 */
export function pickWebmCodec(
	choice: unknown,
	env: { readonly firefox: boolean; readonly shortSide: number; readonly vp9: boolean; readonly vp8: boolean }
): 'vp9' | 'vp8' | null {
	const c: WebmCodecChoice = choice === 'vp9' || choice === 'vp8' ? choice : 'auto';
	if (c !== 'auto') return env[c] ? c : null;
	const preferVp8 = env.firefox && env.shortSide >= 720;
	const order: Array<'vp9' | 'vp8'> = preferVp8 ? ['vp8', 'vp9'] : ['vp9', 'vp8'];
	return order.find((k) => env[k]) ?? null;
}
