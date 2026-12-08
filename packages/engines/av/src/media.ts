/**
 * Shared Mediabunny plumbing: opening inputs, mapping failures to readable `ConversionError`s, and the "prepare"
 * step used by both `probe` and `convert` (so the probe's verdict and the conversion's re-check are the same code).
 *
 * Everything streams: `BlobSource` reads the file in small ranges (8 MiB cache), Mediabunny's Conversion decodes,
 * re-encodes and muxes a few frames at a time, and the muxer's writes land in a `BlobSink` (Blob parts, not one
 * growing buffer).
 */
import { ConversionError, type InputFile, type Support } from '@univerter/core';
import {
	ADTS,
	BlobSource,
	Conversion,
	ConversionCanceledError,
	FLAC,
	FlacOutputFormat,
	Input,
	MATROSKA,
	MP3,
	MP4,
	Mp3OutputFormat,
	Mp4OutputFormat,
	OGG,
	OggOutputFormat,
	Output,
	QTFF,
	Quality,
	StreamTarget,
	UnsupportedInputFormatError,
	WAVE,
	WavOutputFormat,
	WEBM,
	WebMOutputFormat,
	canEncodeVideo,
	type ConversionAudioOptions,
	type ConversionVideoOptions,
	type InputAudioTrack,
	type InputTrack,
	type InputVideoTrack,
	type OutputFormat
} from 'mediabunny';
import { BlobSink } from './blob-sink.ts';
import { audioEncodeRoute, registerWasmEncoder, type AudioEncodeVia } from './encoders.ts';
import {
	DAMAGED,
	NO_AUDIO_TRACK,
	NO_SOUND,
	NO_VIDEO_TRACK,
	cantDecodeReason,
	cantEncodeReason,
	codecName,
	nearestMp3SampleRate,
	pickWebmCodec,
	scaleToShortSide,
	videoQuality,
	type AudioPlan,
	type VideoTarget
} from './plan.ts';

/** A per-file "can't do it" verdict: becomes `{ kind: 'unsupported' }` in probe, a thrown ConversionError in convert. */
export class Verdict extends Error {
	constructor(
		readonly code: 'unsupported-browser' | 'unsupported-input' | 'corrupt-input' | 'empty-input' | 'invalid-options',
		readonly reason: string,
		readonly detail?: string
	) {
		super(reason);
	}
	toConversionError(): ConversionError {
		return new ConversionError(this.code, this.reason, this.detail === undefined ? undefined : { detail: this.detail });
	}
}

/** The containers our specs accept (ADTS covers raw .aac files named .m4a). Fewer than ALL_FORMATS: no HLS/TS code. */
const FORMATS = [MP4, QTFF, WEBM, MATROSKA, OGG, WAVE, FLAC, MP3, ADTS];

export async function openInput(file: InputFile): Promise<Input> {
	if (file.size === 0 || file.blob.size === 0) throw new Verdict('empty-input', 'This file is empty.');
	const input = new Input({ source: new BlobSource(file.blob), formats: FORMATS });
	try {
		await input.getFormat();
		await input.getTracks();
	} catch (e) {
		input.dispose();
		throw new Verdict('corrupt-input', DAMAGED, describe(e));
	}
	return input;
}

/** Reads track metadata, turning parse failures of damaged files into `corrupt-input`. */
export async function meta<T>(read: () => Promise<T>): Promise<T> {
	try {
		return await read();
	} catch (e) {
		throw new Verdict('corrupt-input', DAMAGED, describe(e));
	}
}

function describe(e: unknown): string {
	return e instanceof Error ? `${e.name}: ${e.message}` : String(e);
}

/** Maps anything thrown while converting to a readable ConversionError. */
export function toConversionError(e: unknown, signal: AbortSignal): unknown {
	if (e instanceof ConversionError) return e;
	if (e instanceof Verdict) return e.toConversionError();
	if (signal.aborted || e instanceof ConversionCanceledError) return new ConversionError('cancelled');
	const name = typeof e === 'object' && e !== null ? String((e as { name?: unknown }).name ?? '') : '';
	const msg = e instanceof Error ? e.message : String(e);
	if (name === 'AbortError') return new ConversionError('cancelled');
	if (e instanceof RangeError && /allocat|memory|array length|buffer/i.test(msg)) return oom(msg);
	if (name === 'QuotaExceededError' || /out of memory|cannot enlarge memory|allocation failed/i.test(msg)) return oom(msg);
	if (e instanceof UnsupportedInputFormatError) return new ConversionError('corrupt-input', DAMAGED, { detail: msg });
	if (name === 'EncodingError' && /decod/i.test(msg)) return new ConversionError('corrupt-input', DAMAGED, { detail: `${name}: ${msg}` });
	if (/unexpected end|end of (file|stream|data)|out of bounds|truncat|corrupt|malformed|invalid (data|box|header|packet)|decoding error|no packets were added/i.test(msg)) {
		return new ConversionError('corrupt-input', DAMAGED, { detail: `${name}: ${msg}` });
	}
	return e;
}

function oom(detail: string): ConversionError {
	return new ConversionError('out-of-memory', 'This file is too large to convert on this device (it ran out of memory).', { detail });
}

// Bitrate-based rather than Mediabunny's default quantizer mode: Firefox accepts `bitrateMode: 'quantizer'` but ignores
// the per-frame quantizer, so every quality came out the same size there. A bitrate (scaled by Mediabunny to the
// codec and resolution) is honoured by every browser and gives predictable file sizes.
const QUALITY: Record<'high' | 'medium' | 'low', Quality> = {
	high: new Quality({ quality: 'high', preferBitrate: true }),
	medium: new Quality({ quality: 'medium', preferBitrate: true }),
	low: new Quality({ quality: 'low', preferBitrate: true })
};

export type Job =
	| { readonly kind: 'audio'; readonly plan: AudioPlan; readonly fromVideo: boolean }
	| {
			readonly kind: 'video';
			readonly target: VideoTarget;
			readonly resolution: unknown;
			readonly quality: unknown;
			readonly keepAudio: boolean;
			/** WebM only: 'auto' | 'vp9' | 'vp8'. */
			readonly webmCodec?: unknown;
	  };

/** Firefox's VP9 encoder is much slower than other browsers' (see pickWebmCodec). Workers have navigator too. */
const isFirefox = (): boolean => /\bFirefox\//.test(globalThis.navigator?.userAgent ?? '');

export interface Prepared {
	readonly input: Input;
	readonly conversion: Conversion;
	readonly sink: BlobSink;
	readonly mime: string;
	readonly extension: string;
	/** Human summary of the engines used, e.g. "H.264 (WebCodecs) + AAC (WASM)". */
	readonly note: string;
}

/**
 * Opens the file, decides codecs and encoders, registers any WASM encoder needed, and initialises (but doesn't run)
 * a Mediabunny Conversion. Throws a `Verdict` when this browser or file can't do it. Cheap: reads only metadata.
 */
export async function prepare(file: InputFile, job: Job): Promise<Prepared> {
	const input = await openInput(file);
	try {
		return job.kind === 'audio' ? await prepareAudio(input, job.plan, job.fromVideo) : await prepareVideo(input, job);
	} catch (e) {
		input.dispose();
		throw e;
	}
}

function newOutput(format: OutputFormat): { output: Output; sink: BlobSink } {
	const sink = new BlobSink();
	const output = new Output({ format, target: new StreamTarget(sink.writable(), { chunked: true, chunkSize: 4 * 1024 * 1024 }) });
	return { output, sink };
}

function audioFormat(plan: AudioPlan): OutputFormat {
	switch (plan.target) {
		case 'mp3':
			return new Mp3OutputFormat();
		case 'wav':
			return new WavOutputFormat();
		case 'ogg':
			return new OggOutputFormat();
		case 'flac':
			return new FlacOutputFormat();
		case 'm4a':
			// Audio files are small: put the index first so players can start immediately.
			return new Mp4OutputFormat({ fastStart: 'in-memory' });
	}
}

interface AudioChoice {
	readonly options: ConversionAudioOptions;
	readonly via: AudioEncodeVia;
}

/**
 * Picks sample rate/channels the chosen encoder accepts, preferring what the user asked for, then the source's,
 * then 48/44.1 kHz. Returns a Verdict reason when nothing works.
 */
async function chooseAudio(
	track: InputAudioTrack,
	codec: string,
	want: { sampleRate?: number; numberOfChannels?: number; bitrate?: number },
	hint?: string
): Promise<AudioChoice> {
	const srcRate = await meta(() => track.getSampleRate());
	const srcChannels = await meta(() => track.getNumberOfChannels());
	const lossy = codec === 'mp3' || codec === 'aac' || codec === 'opus';
	const channels = want.numberOfChannels ?? Math.max(1, Math.min(srcChannels, lossy ? 2 : 8));
	const rates =
		want.sampleRate !== undefined
			? [want.sampleRate]
			: [...new Set([codec === 'mp3' ? nearestMp3SampleRate(srcRate) : srcRate, 48000, 44100])];
	for (const sampleRate of rates) {
		const cfg = { sampleRate, numberOfChannels: channels, ...(want.bitrate ? { bitrate: want.bitrate } : {}) };
		const via = await audioEncodeRoute(codec, cfg);
		if (via) {
			if (via === 'wasm') {
				try {
					await registerWasmEncoder(codec);
				} catch (e) {
					throw new ConversionError('engine-load-failed', undefined, { detail: describe(e) });
				}
			}
			return {
				via,
				options: {
					codec: codec as ConversionAudioOptions['codec'],
					numberOfChannels: channels,
					sampleRate,
					...(want.bitrate ? { bitrate: want.bitrate } : {}),
					forceTranscode: true
				}
			};
		}
	}
	const detail = `${codecName(codec)} at ${rates.join('/')} Hz, ${channels} channel(s)`;
	throw new Verdict('unsupported-browser', cantEncodeReason('audio', codec, hint ?? (want.sampleRate ? 'Try keeping the original sample rate.' : undefined)), detail);
}

async function prepareAudio(input: Input, plan: AudioPlan, fromVideo: boolean): Promise<Prepared> {
	const track = await meta(() => input.getPrimaryAudioTrack());
	if (!track) throw new Verdict('unsupported-input', fromVideo ? NO_SOUND : NO_AUDIO_TRACK);
	const srcCodec = await meta(() => track.getCodec());
	const choice = await chooseAudio(track, plan.codec, plan);
	const { output, sink } = newOutput(audioFormat(plan));
	const conversion = await Conversion.init({
		input,
		output,
		tracks: 'primary',
		video: { discard: true },
		audio: choice.options,
		showWarnings: false
	});
	checkDiscards(conversion, [{ track, codec: srcCodec, target: plan.codec }]);
	return {
		input,
		conversion,
		sink,
		mime: plan.mime,
		extension: plan.extension,
		note: `${codecName(plan.codec)} (${viaLabel(plan.codec, choice.via)})`
	};
}

function viaLabel(codec: string, via: AudioEncodeVia): string {
	if (codec.startsWith('pcm-')) return 'built-in';
	return via === 'native' ? 'browser encoder' : 'bundled encoder';
}

async function prepareVideo(input: Input, job: Extract<Job, { kind: 'video' }>): Promise<Prepared> {
	const vtrack = await meta(() => input.getPrimaryVideoTrack());
	if (!vtrack) throw new Verdict('unsupported-input', NO_VIDEO_TRACK);
	const vCodec = await meta(() => vtrack.getCodec());
	const displayWidth = await meta(() => vtrack.getDisplayWidth());
	const displayHeight = await meta(() => vtrack.getDisplayHeight());
	const size = scaleToShortSide(displayWidth, displayHeight, job.resolution);
	const outW = size?.width ?? displayWidth;
	const outH = size?.height ?? displayHeight;
	const quality = videoQuality(job.quality);

	let targetCodec: 'avc' | 'vp9' | 'vp8';
	if (job.target === 'mp4') targetCodec = 'avc';
	else {
		const cfg = { width: even(outW), height: even(outH), quality: QUALITY[quality] };
		const picked = pickWebmCodec(job.webmCodec, {
			firefox: isFirefox(),
			shortSide: Math.min(outW, outH),
			vp9: await canEncodeVideo('vp9', cfg),
			vp8: await canEncodeVideo('vp8', cfg)
		});
		if (!picked) {
			const wanted = job.webmCodec === 'vp8' ? 'vp8' : 'vp9';
			throw new Verdict('unsupported-browser', cantEncodeReason('video', wanted, job.webmCodec === 'auto' || job.webmCodec === undefined ? undefined : 'Choose "Auto" for the codec.'));
		}
		targetCodec = picked;
	}

	const video: ConversionVideoOptions = {
		codec: targetCodec,
		quality: QUALITY[quality],
		// "Small file" always re-encodes; otherwise same-codec, same-size streams are copied untouched (fast, lossless).
		forceTranscode: quality === 'low',
		...(size ? { width: size.width, height: size.height, fit: 'fill' as const } : {})
	};

	const atrack = job.keepAudio ? await meta(() => input.getPrimaryAudioTrack()) : null;
	const aCodec = atrack ? await meta(() => atrack.getCodec()) : null;
	const audioTarget = job.target === 'mp4' ? 'aac' : 'opus';
	let audio: ConversionAudioOptions = { discard: true };
	let audioVia: AudioEncodeVia | null = null;
	if (atrack) {
		const hint = 'Turn off “Keep audio” to convert just the picture.';
		if (aCodec === audioTarget) {
			// Same codec: copied as-is, no decode/encode needed.
			audio = { codec: audioTarget };
		} else {
			const choice = await chooseAudio(atrack, audioTarget, { bitrate: 128_000, ...(audioTarget === 'opus' ? { sampleRate: 48000 } : {}) }, hint);
			audio = choice.options;
			audioVia = choice.via;
		}
	}

	const format = job.target === 'mp4' ? new Mp4OutputFormat({ fastStart: false }) : new WebMOutputFormat();
	const { output, sink } = newOutput(format);
	const conversion = await Conversion.init({ input, output, tracks: 'primary', video, audio, showWarnings: false });
	const wanted: Wanted[] = [{ track: vtrack, codec: vCodec, target: targetCodec }];
	if (atrack) wanted.push({ track: atrack, codec: aCodec, target: audioTarget, hint: 'Turn off “Keep audio” to convert just the picture.' });
	checkDiscards(conversion, wanted);

	const copiedVideo = conversion.utilizedTracks.includes(vtrack) && vCodec === targetCodec && !size && quality !== 'low';
	const notes = [copiedVideo ? `${codecName(targetCodec)} (copied)` : `${codecName(targetCodec)} (browser encoder)`];
	if (atrack) notes.push(aCodec === audioTarget ? `${codecName(audioTarget)} (copied)` : `${codecName(audioTarget)} (${viaLabel(audioTarget, audioVia ?? 'native')})`);
	return {
		input,
		conversion,
		sink,
		mime: job.target === 'mp4' ? 'video/mp4' : 'video/webm',
		extension: job.target,
		note: notes.join(' + ')
	};
}

function even(n: number): number {
	return Math.max(2, Math.round(n / 2) * 2);
}

interface Wanted {
	readonly track: InputTrack;
	readonly codec: string | null;
	readonly target: string;
	readonly hint?: string;
}

/** Turns Mediabunny's discarded-track reasons for tracks we need into plain-language verdicts. */
function checkDiscards(conversion: Conversion, wanted: Wanted[]): void {
	for (const w of wanted) {
		const d = conversion.discardedTracks.find((x) => x.track === w.track);
		if (!d) continue;
		const kind = w.track.isVideoTrack() ? 'video' : 'audio';
		const suffix = kind === 'audio' && w.hint ? ` ${w.hint}` : '';
		switch (d.reason) {
			case 'undecodable_source_codec':
				throw new Verdict('unsupported-browser', cantDecodeReason(kind, w.codec) + suffix, `${kind} codec ${w.codec}`);
			case 'unknown_source_codec':
				throw new Verdict('unsupported-input', cantDecodeReason(kind, null) + suffix);
			case 'no_encodable_target_codec':
				throw new Verdict(
					'unsupported-browser',
					cantEncodeReason(kind, w.target, kind === 'video' && w.target === 'avc' ? 'Try converting to WebM instead.' : w.hint),
					`${kind} target ${w.target}`
				);
			default:
				throw new Verdict('unsupported-input', `This file's ${kind} can't be converted.`, d.reason);
		}
	}
	if (!conversion.isValid) throw new Verdict('unsupported-input', "This file can't be converted by this tool.");
}

/** probe(): same checks as convert, reported instead of thrown. */
export async function probeJob(file: InputFile, job: Job): Promise<Support> {
	try {
		const p = await prepare(file, job);
		p.input.dispose();
		return { kind: 'native', note: p.note };
	} catch (e) {
		if (e instanceof Verdict) return { kind: 'unsupported', reason: e.reason, code: e.code };
		if (e instanceof ConversionError) return { kind: 'unsupported', reason: e.message, code: e.code };
		throw e;
	}
}

export type { InputVideoTrack };
