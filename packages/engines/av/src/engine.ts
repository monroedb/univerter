/**
 * Audio/video engines. WebCodecs + Mediabunny (MPL-2.0, unmodified) for demux/decode/encode/mux; WASM encoders
 * for MP3 (LAME, LGPL), and for FLAC/AAC where WebCodecs lacks them; gifenc (MIT) for GIF. No ffmpeg, no
 * MediaRecorder. See docs/av-support-matrix.md for which engine runs where.
 */
import { ConversionError, replaceExtension, type ConvertContext, type Engine, type InputFile, type OptionValues, type OutputFile } from '@univerter/core';
import { convertGif, probeGif } from './gif.ts';
import { prepare, probeJob, toConversionError, type Job } from './media.ts';
import { audioPlan, progressLabel, type AudioTarget, type VideoTarget } from './plan.ts';

async function run(file: InputFile, job: Job, ctx: ConvertContext): Promise<OutputFile[]> {
	ctx.throwIfAborted();
	let prepared: Awaited<ReturnType<typeof prepare>> | undefined;
	const onAbort = () => void prepared?.conversion.cancel();
	ctx.signal.addEventListener('abort', onAbort);
	try {
		prepared = await prepare(file, job); // re-checks support; throws unsupported-browser with the probe's reason
		ctx.throwIfAborted();
		const { conversion, sink } = prepared;
		conversion.onProgress = (fraction, processed) => {
			const total = fraction > 0.001 ? processed / fraction : 0;
			ctx.onProgress(Math.min(1, fraction), progressLabel(processed, total));
		};
		await conversion.execute();
		ctx.throwIfAborted();
		if (sink.byteLength === 0) throw new ConversionError('internal', undefined, { detail: 'empty output' });
		const blob = sink.toBlob(prepared.mime);
		return [{ path: replaceExtension(file.name, prepared.extension), type: prepared.mime, blob, primary: true }];
	} catch (e) {
		throw toConversionError(e, ctx.signal);
	} finally {
		ctx.signal.removeEventListener('abort', onAbort);
		prepared?.input.dispose();
	}
}

const audioJob = (target: AudioTarget, options: OptionValues, fromVideo: boolean): Job => ({
	kind: 'audio',
	plan: audioPlan(target, options),
	fromVideo
});

/** `audio-to-*` and (with `fromVideo`) `video-to-mp3`. */
export const createAudioEngine = (target: AudioTarget, fromVideo = false): Engine => ({
	convert: (input, options, ctx) => run(input, audioJob(target, options, fromVideo || isVideo(input)), ctx),
	probe: (input, options) => probeJob(input, audioJob(target, options, fromVideo || isVideo(input)))
});

function isVideo(input: InputFile): boolean {
	return input.format === 'mp4' || input.format === 'webm' || input.format === 'mov';
}

const videoJob = (target: VideoTarget, options: OptionValues): Job => ({
	kind: 'video',
	target,
	resolution: options.resolution,
	quality: options.quality,
	keepAudio: options.audio !== false,
	webmCodec: options.codec
});

export const createVideoEngine = (target: VideoTarget): Engine => ({
	convert: (input, options, ctx) => run(input, videoJob(target, options), ctx),
	probe: (input, options) => probeJob(input, videoJob(target, options))
});

export const createGifEngine = (): Engine => ({
	convert: (input, options, ctx) => convertGif(input, options, ctx),
	probe: (input, options) => probeGif(input, options)
});
