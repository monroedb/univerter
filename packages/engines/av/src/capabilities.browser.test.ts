/**
 * Records what this browser's WebCodecs can decode and encode (the raw facts behind docs/av-support-matrix.md) and
 * which route our encoder selection takes for each audio output. Prints one `[av-caps]` JSON line; never fails on a
 * missing codec, only on a route that contradicts the facts.
 */
/// <reference types="vite/client" />
import { expect, it } from 'vitest';
import { ALL_FORMATS, BlobSource, Input } from 'mediabunny';
import { audioEncodeRoute } from './encoders.ts';

// Real decoder configs (with codec-specific `description`, which FLAC/Vorbis/AAC need) read from the fixtures.
const fixtureUrls = import.meta.glob('../../../../fixtures/{audio,video}/public/*', { query: '?url', import: 'default', eager: true }) as Record<string, string>;
async function fixtureConfigs(): Promise<{ video: Record<string, VideoDecoderConfig>; audio: Record<string, AudioDecoderConfig> }> {
	const video: Record<string, VideoDecoderConfig> = {};
	const audio: Record<string, AudioDecoderConfig> = {};
	for (const [path, url] of Object.entries(fixtureUrls)) {
		if (/damaged|\.md$/.test(path)) continue;
		const input = new Input({ source: new BlobSource(await (await fetch(url)).blob()), formats: ALL_FORMATS });
		try {
			const v = await input.getPrimaryVideoTrack();
			const a = await input.getPrimaryAudioTrack();
			if (v) {
				const c = await v.getCodec();
				const cfg = await v.getDecoderConfig();
				if (c && cfg && !video[c === 'avc' ? 'h264' : c]) video[c === 'avc' ? 'h264' : c] = cfg;
			}
			if (a) {
				const c = await a.getCodec();
				const cfg = await a.getDecoderConfig();
				if (c && cfg && !audio[c]) audio[c] = cfg;
			}
		} finally {
			input.dispose();
		}
	}
	return { video, audio };
}

const VIDEO_DECODE: Record<string, VideoDecoderConfig> = {
	h264: { codec: 'avc1.64001f', codedWidth: 1280, codedHeight: 720 },
	hevc: { codec: 'hvc1.1.6.L93.B0', codedWidth: 1280, codedHeight: 720 },
	vp8: { codec: 'vp8', codedWidth: 1280, codedHeight: 720 },
	vp9: { codec: 'vp09.00.31.08', codedWidth: 1280, codedHeight: 720 },
	av1: { codec: 'av01.0.05M.08', codedWidth: 1280, codedHeight: 720 }
};
const VIDEO_ENCODE: Record<string, VideoEncoderConfig> = {
	'h264 720p': { codec: 'avc1.64001f', width: 1280, height: 720, bitrate: 2_000_000 },
	'h264 1080p': { codec: 'avc1.640028', width: 1920, height: 1080, bitrate: 5_000_000 },
	'vp9 1080p': { codec: 'vp09.00.40.08', width: 1920, height: 1080, bitrate: 4_000_000 },
	'vp8 1080p': { codec: 'vp8', width: 1920, height: 1080, bitrate: 4_000_000 }
};
const AUDIO_DECODE: Record<string, AudioDecoderConfig> = {
	mp3: { codec: 'mp3', sampleRate: 44100, numberOfChannels: 2 },
	aac: { codec: 'mp4a.40.2', sampleRate: 44100, numberOfChannels: 2 },
	opus: { codec: 'opus', sampleRate: 48000, numberOfChannels: 2 },
	vorbis: { codec: 'vorbis', sampleRate: 44100, numberOfChannels: 2 },
	flac: { codec: 'flac', sampleRate: 44100, numberOfChannels: 2 }
};

async function supported<C>(Ctor: { isConfigSupported(c: C): Promise<{ supported?: boolean }> } | undefined, c: C): Promise<boolean> {
	if (!Ctor) return false;
	try {
		return (await Ctor.isConfigSupported(c)).supported === true;
	} catch {
		return false;
	}
}

it('records WebCodecs capabilities', async () => {
	const g = globalThis as Record<string, unknown>;
	const VD = g.VideoDecoder as typeof VideoDecoder | undefined;
	const VE = g.VideoEncoder as typeof VideoEncoder | undefined;
	const AD = g.AudioDecoder as typeof AudioDecoder | undefined;
	const AE = g.AudioEncoder as typeof AudioEncoder | undefined;
	const caps: Record<string, unknown> = { ua: navigator.userAgent, webcodecs: { VideoDecoder: !!VD, VideoEncoder: !!VE, AudioDecoder: !!AD, AudioEncoder: !!AE } };
	const out: Record<string, Record<string, boolean | string | null>> = { videoDecode: {}, videoEncode: {}, audioDecode: {}, audioEncode: {}, audioRoute: {} };
	const real = await fixtureConfigs();
	for (const [k, c] of Object.entries({ ...VIDEO_DECODE, ...real.video })) out.videoDecode![k] = await supported(VD, c);
	for (const [k, c] of Object.entries(VIDEO_ENCODE)) out.videoEncode![k] = await supported(VE, c);
	for (const [k, c] of Object.entries({ ...AUDIO_DECODE, ...real.audio })) out.audioDecode![k] = await supported(AD, c);
	for (const [k, codec] of Object.entries({ aac: 'mp4a.40.2', opus: 'opus', flac: 'flac', mp3: 'mp3', vorbis: 'vorbis' })) {
		out.audioEncode![k] = await supported(AE, { codec, sampleRate: 48000, numberOfChannels: 2, bitrate: 128_000 });
	}
	for (const codec of ['mp3', 'aac', 'opus', 'flac', 'pcm-s16']) {
		out.audioRoute![codec] = await audioEncodeRoute(codec, { sampleRate: 48000, numberOfChannels: 2, bitrate: 128_000 });
	}
	Object.assign(caps, out);
	console.log(`[av-caps] ${JSON.stringify(caps)}`);
	// The route must agree with the facts: native when the browser has it, WASM (or nothing, for Opus) otherwise.
	expect(out.audioRoute!.mp3).toBe(out.audioEncode!.mp3 ? 'native' : 'wasm');
	expect(out.audioRoute!.opus).toBe(out.audioEncode!.opus ? 'native' : null);
	expect(out.audioRoute!['pcm-s16']).toBe('native');
});
