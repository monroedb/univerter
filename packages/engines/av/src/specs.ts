/**
 * Audio and video converter specs.
 * Engine strategy (docs/DECISIONS.md D4): WebCodecs + Mediabunny first; no stock ffmpeg.wasm (GPL); MP3 via an
 * LGPL-compatible encoder; GIF via gifenc. Every converter reports support up front (`available` for the browser,
 * `Engine.probe` for the specific file) so the UI can say "needs the fallback engine (~X MB)" instead of failing.
 */
import { defineConverter, type AnyConverterSpec, type FormatId, type OptionField, type Support } from '@univerter/core';

type AudioTarget = 'mp3' | 'wav' | 'ogg' | 'flac' | 'm4a';
type VideoTarget = 'mp4' | 'webm';
const MB = 1024 * 1024;

const AUDIO: readonly FormatId[] = ['mp3', 'wav', 'ogg', 'flac', 'm4a'];
const VIDEO: readonly FormatId[] = ['mp4', 'webm', 'mov'];

// Cheap environment checks (no file access). Per-file codec checks happen in `Engine.probe`.
const missingWebCodecs = 'WebCodecs is missing. Try a recent Chrome, Edge, Firefox or Safari.';
const audioAvailable = (needsEncoder: boolean) => async (): Promise<Support> => {
	if (typeof AudioDecoder === 'undefined') return { kind: 'unsupported', reason: `This browser can't decode audio for conversion (${missingWebCodecs})` };
	if (needsEncoder && typeof AudioEncoder === 'undefined') return { kind: 'unsupported', reason: `This browser can't encode audio (${missingWebCodecs})` };
	if (typeof WebAssembly === 'undefined') return { kind: 'unsupported', reason: "This browser can't run the bundled audio encoder (WebAssembly is disabled)." };
	return { kind: 'native' };
};
const hasVideoCodecs = async (): Promise<Support> =>
	typeof VideoEncoder === 'undefined' || typeof VideoDecoder === 'undefined'
		? { kind: 'unsupported', reason: `This browser can't encode video yet (${missingWebCodecs})` }
		: { kind: 'native' };
const canMakeGif = async (): Promise<Support> =>
	typeof VideoDecoder === 'undefined' || typeof OffscreenCanvas === 'undefined'
		? { kind: 'unsupported', reason: `This browser can't decode video frames (${missingWebCodecs})` }
		: { kind: 'native' };

const bitrate: OptionField = {
	kind: 'select',
	id: 'bitrate',
	label: 'Bitrate',
	default: '192',
	choices: [
		{ value: '96', label: '96 kbps', hint: 'Speech' },
		{ value: '128', label: '128 kbps' },
		{ value: '192', label: '192 kbps', hint: 'Music' },
		{ value: '256', label: '256 kbps' },
		{ value: '320', label: '320 kbps', hint: 'Best' }
	]
};
const sampleRate: OptionField = {
	kind: 'select',
	id: 'sampleRate',
	label: 'Sample rate',
	default: 'original',
	advanced: true,
	choices: [
		{ value: 'original', label: 'Keep original' },
		{ value: '22050', label: '22.05 kHz' },
		{ value: '44100', label: '44.1 kHz' },
		{ value: '48000', label: '48 kHz' }
	]
};
const channels: OptionField = {
	kind: 'select',
	id: 'channels',
	label: 'Channels',
	default: 'original',
	advanced: true,
	choices: [
		{ value: 'original', label: 'Keep original' },
		{ value: 'mono', label: 'Mono' },
		{ value: 'stereo', label: 'Stereo' }
	]
};

const AUDIO_LABELS: Record<AudioTarget, string> = { mp3: 'MP3', wav: 'WAV', ogg: 'OGG (Opus)', flac: 'FLAC', m4a: 'M4A (AAC)' };
const AUDIO_OPTIONS: Record<AudioTarget, OptionField[]> = {
	mp3: [bitrate, sampleRate, channels],
	// Opus always runs at 48 kHz, so no sample-rate choice.
	ogg: [{ ...bitrate, default: '128' } as OptionField, channels],
	m4a: [bitrate, sampleRate, channels],
	wav: [
		{
			kind: 'select',
			id: 'bitDepth',
			label: 'Bit depth',
			default: '16',
			choices: [
				{ value: '16', label: '16-bit' },
				{ value: '24', label: '24-bit' },
				{ value: '32f', label: '32-bit float' }
			]
		},
		sampleRate,
		channels
	],
	flac: [sampleRate, channels]
};

function audioSpec(to: AudioTarget, description: string) {
	return defineConverter({
		id: `audio-to-${to}`,
		label: `Convert to ${AUDIO_LABELS[to]}`,
		description,
		category: 'audio',
		from: AUDIO.filter((f) => f !== to),
		to,
		options: { fields: AUDIO_OPTIONS[to] },
		// Opus needs the browser's encoder; MP3 always, and FLAC/AAC when the browser lacks them, use bundled WASM.
		available: audioAvailable(to === 'ogg'),
		// Decoding streams (a few hundred ms of PCM at a time); the peak is the output, held as Blob parts. WAV/FLAC
		// from a compressed source can be ~10x / ~6x the input; lossy outputs are about the input size or smaller.
		estimatePeakMemory: (bytes) => (to === 'wav' ? bytes * 11 : to === 'flac' ? bytes * 6 : bytes * 1.5) + 64 * MB,
		engine: () => import('./engine.ts').then((m) => m.createAudioEngine(to))
	});
}

const resolution: OptionField = {
	kind: 'select',
	id: 'resolution',
	label: 'Resolution',
	default: 'original',
	choices: [
		{ value: 'original', label: 'Keep original' },
		{ value: '2160', label: '4K (2160p)' },
		{ value: '1080', label: '1080p' },
		{ value: '720', label: '720p' },
		{ value: '480', label: '480p' },
		{ value: '360', label: '360p' }
	]
};
const videoQuality: OptionField = {
	kind: 'select',
	id: 'quality',
	label: 'Quality',
	default: 'balanced',
	choices: [
		{ value: 'high', label: 'High', hint: 'Larger file' },
		{ value: 'balanced', label: 'Balanced' },
		{ value: 'small', label: 'Small file' }
	]
};
const keepAudio: OptionField = { kind: 'boolean', id: 'audio', label: 'Keep audio', default: true };

const webmCodec: OptionField = {
	kind: 'select',
	id: 'codec',
	label: 'Codec',
	default: 'auto',
	advanced: true,
	choices: [
		{ value: 'auto', label: 'Auto (recommended)', hint: 'VP9, or VP8 for HD video in Firefox, where VP9 is very slow' },
		{ value: 'vp9', label: 'VP9', hint: 'Smaller files' },
		{ value: 'vp8', label: 'VP8', hint: 'Faster to encode, larger files' }
	]
};

function videoSpec(to: VideoTarget, description: string, featured = false) {
	return defineConverter({
		id: `video-to-${to}`,
		label: `Convert to ${to === 'mp4' ? 'MP4' : 'WebM'}`,
		description,
		category: 'video',
		from: VIDEO.filter((f) => f !== to),
		to,
		...(featured ? { featured: true } : {}),
		options: { fields: to === 'webm' ? [resolution, videoQuality, webmCodec, keepAudio] : [resolution, videoQuality, keepAudio] },
		available: hasVideoCodecs,
		// Streams decode → encode → mux; peak is the output (Blob parts, ~input size) plus the frames in flight in the
		// decoder/encoder queues (~150 MB at 1080p, ~4x that at 4K) and the 8 MB read cache.
		estimatePeakMemory: (bytes, options) => bytes * 1.2 + (options?.resolution === '2160' ? 640 : 256) * MB,
		engine: () => import('./engine.ts').then((m) => m.createVideoEngine(to))
	});
}

export const audioSpecs = [
	audioSpec('mp3', 'The most compatible audio format.'),
	audioSpec('wav', 'Uncompressed audio for editing.'),
	audioSpec('ogg', 'Small, high-quality Opus audio.'),
	audioSpec('flac', 'Lossless compressed audio.'),
	audioSpec('m4a', 'AAC audio for Apple devices.')
];

export const videoToMp4 = videoSpec('mp4', 'Plays everywhere. Converts iPhone MOV videos too.', true);
export const videoToWebm = videoSpec('webm', 'Open web video (VP9 or VP8).');

export const videoToGif = defineConverter({
	id: 'video-to-gif',
	label: 'Video to GIF',
	description: 'Turn a short clip into an animated GIF.',
	category: 'video',
	from: VIDEO,
	to: 'gif',
	keywords: ['animated gif', 'clip to gif'],
	options: {
		fields: [
			{ kind: 'number', id: 'fps', label: 'Frames per second', default: 12, min: 2, max: 30, control: 'slider' },
			{ kind: 'number', id: 'width', label: 'Width', default: 480, min: 64, max: 1280, step: 16, unit: 'px', control: 'slider' },
			{ kind: 'number', id: 'start', label: 'Start at', default: 0, min: 0, max: 36000, step: 0.1, unit: 's', control: 'input', advanced: true },
			{ kind: 'number', id: 'duration', label: 'Length', default: 10, min: 0.5, max: 60, step: 0.5, unit: 's', control: 'input' }
		]
	},
	available: canMakeGif,
	// Reads only the sampled range; holds one decoded frame plus the GIF (~0.6 byte per pixel per frame).
	estimatePeakMemory: (_bytes, options) => {
		const w = Number(options?.width) || 480;
		const frames = (Number(options?.fps) || 12) * (Number(options?.duration) || 10);
		return frames * w * w * 0.5625 * 0.6 + 96 * MB;
	},
	engine: () => import('./engine.ts').then((m) => m.createGifEngine())
});

export const videoToMp3 = defineConverter({
	id: 'video-to-mp3',
	label: 'Extract audio (MP3)',
	description: 'Save the soundtrack of a video as MP3.',
	category: 'video',
	from: VIDEO,
	to: 'mp3',
	keywords: ['extract audio', 'video to audio', 'rip audio'],
	options: { fields: [bitrate, sampleRate, channels] },
	available: audioAvailable(false),
	// Reads only the audio packets; the MP3 is small (~1 MB per minute at 128 kbps).
	estimatePeakMemory: (bytes) => bytes * 0.25 + 96 * MB,
	engine: () => import('./engine.ts').then((m) => m.createAudioEngine('mp3', true))
});

export const specs: readonly AnyConverterSpec[] = [...audioSpecs, videoToMp4, videoToWebm, videoToGif, videoToMp3];
