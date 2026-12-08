/**
 * Audio encoder selection: native WebCodecs first, then a bundled WASM encoder, each loaded lazily as its own chunk.
 *
 * - MP3: `@mediabunny/mp3-encoder` (MPL-2.0 wrapper around LAME 3.100, LGPL-2.0+). No browser encodes MP3 natively.
 * - FLAC: `@mediabunny/flac-encoder` (MPL-2.0 wrapper around libFLAC, BSD-3-Clause), when WebCodecs can't.
 * - AAC: `@mediabunny/aac-encoder` (MPL-2.0 wrapper around FFmpeg's native AAC encoder, LGPL-2.1+, built without any
 *   GPL/nonfree parts), when WebCodecs can't (e.g. Firefox, Linux Chromium).
 * - Opus: native only (every WebCodecs browser has it).
 * - PCM (WAV): Mediabunny's own encoder (pure TypeScript), always available.
 *
 * Each extension is used unmodified; its encoder runs in its own nested worker. Mediabunny prefers a registered
 * custom encoder over the native one for every config it supports, so we register only after the native check fails.
 */
export type AudioEncodeVia = 'native' | 'wasm';

const WEBCODECS_AUDIO: Record<string, string> = { mp3: 'mp3', aac: 'mp4a.40.2', opus: 'opus', flac: 'flac', vorbis: 'vorbis' };
const WASM_ENCODER = new Set(['mp3', 'aac', 'flac']);
const registered = new Map<string, Promise<void>>();

export interface AudioEncodeConfig {
	readonly sampleRate: number;
	readonly numberOfChannels: number;
	readonly bitrate?: number;
}

export async function nativeAudioEncode(codec: string, config: AudioEncodeConfig): Promise<boolean> {
	const str = WEBCODECS_AUDIO[codec];
	if (!str || typeof AudioEncoder === 'undefined') return false;
	try {
		const res = await AudioEncoder.isConfigSupported({
			codec: str,
			sampleRate: config.sampleRate,
			numberOfChannels: config.numberOfChannels,
			...(config.bitrate ? { bitrate: config.bitrate } : {})
		});
		return res.supported === true;
	} catch {
		return false;
	}
}

/** Sample rates and channel counts each WASM encoder accepts (mirrors their `supports()`). */
export function wasmAudioEncodeSupports(codec: string, config: AudioEncodeConfig): boolean {
	const ch = config.numberOfChannels;
	const sr = config.sampleRate;
	if (codec === 'mp3') return (ch === 1 || ch === 2) && [8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000].includes(sr);
	if (codec === 'aac') return ch >= 1 && ch <= 8 && !!config.bitrate && [7350, 8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000, 64000, 88200, 96000].includes(sr);
	if (codec === 'flac') return ch >= 1 && ch <= 8 && [8000, 16000, 22050, 24000, 32000, 44100, 48000, 88200, 96000, 176400, 192000].includes(sr);
	return false;
}

export function hasWasmEncoder(codec: string): boolean {
	return WASM_ENCODER.has(codec);
}

/** Loads and registers the WASM encoder for `codec` (once per worker). */
export function registerWasmEncoder(codec: string): Promise<void> {
	let p = registered.get(codec);
	if (!p) {
		p = (async () => {
			if (codec === 'mp3') (await import('@mediabunny/mp3-encoder')).registerMp3Encoder();
			else if (codec === 'aac') (await import('@mediabunny/aac-encoder')).registerAacEncoder();
			else if (codec === 'flac') (await import('@mediabunny/flac-encoder')).registerFlacEncoder();
			else throw new Error(`No WASM encoder for ${codec}`);
		})();
		registered.set(codec, p);
		p.catch(() => registered.delete(codec));
	}
	return p;
}

/**
 * Decides how `codec` will be encoded with `config` without loading anything: native, a WASM encoder, or not at all.
 * PCM is always encodable (Mediabunny's own code).
 */
export async function audioEncodeRoute(codec: string, config: AudioEncodeConfig): Promise<AudioEncodeVia | null> {
	if (codec.startsWith('pcm-')) return 'native';
	if (registered.has(codec) && wasmAudioEncodeSupports(codec, config)) return 'wasm';
	if (await nativeAudioEncode(codec, config)) return 'native';
	if (hasWasmEncoder(codec) && wasmAudioEncodeSupports(codec, config)) return 'wasm';
	return null;
}
