/// <reference path="./gifenc.d.ts" />
/**
 * Video → GIF: WebCodecs decodes (via Mediabunny's CanvasSink, which applies rotation and scales on the GPU), gifenc
 * (MIT) quantises each frame to its own 256-colour palette and LZW-encodes it. Frames are sampled at the requested fps
 * from `start` for `duration` seconds; encoded bytes are flushed to Blob parts after every frame.
 */
import { ConversionError, replaceExtension, type ConvertContext, type InputFile, type OptionValues, type OutputFile, type Support } from '@univerter/core';
import { CanvasSink, type Input, type InputVideoTrack } from 'mediabunny';
import { GIFEncoder, applyPalette, quantize } from 'gifenc';
import { Verdict, meta, openInput, toConversionError } from './media.ts';
import { NO_VIDEO_TRACK, cantDecodeReason, gifPlan, progressLabel, type GifPlan } from './plan.ts';

interface GifPrepared {
	readonly input: Input;
	readonly track: InputVideoTrack;
	readonly plan: GifPlan;
}

async function prepareGif(file: InputFile, options: OptionValues): Promise<GifPrepared> {
	const input = await openInput(file);
	try {
		const track = await meta(() => input.getPrimaryVideoTrack());
		if (!track) throw new Verdict('unsupported-input', NO_VIDEO_TRACK);
		const codec = await meta(() => track.getCodec());
		if (!(await track.canDecode())) throw new Verdict('unsupported-browser', cantDecodeReason('video', codec), `video codec ${codec}`);
		const start = await meta(() => track.getFirstTimestamp());
		const end = await meta(() => track.computeDuration());
		const displayWidth = await meta(() => track.getDisplayWidth());
		const displayHeight = await meta(() => track.getDisplayHeight());
		const plan = gifPlan(options, { start, end, displayWidth, displayHeight });
		if (plan.timestamps.length === 0) {
			throw new Verdict('invalid-options', `The start time is past the end of this video (it is ${Math.max(0, end - start).toFixed(1)} s long).`);
		}
		return { input, track, plan };
	} catch (e) {
		input.dispose();
		throw e;
	}
}

export async function probeGif(file: InputFile, options: OptionValues): Promise<Support> {
	try {
		const p = await prepareGif(file, options);
		p.input.dispose();
		return { kind: 'native', note: 'Decoded by the browser, encoded with gifenc' };
	} catch (e) {
		if (e instanceof Verdict) return { kind: 'unsupported', reason: e.reason, code: e.code };
		throw e;
	}
}

export async function convertGif(file: InputFile, options: OptionValues, ctx: ConvertContext): Promise<OutputFile[]> {
	ctx.throwIfAborted();
	let prepared: GifPrepared | undefined;
	try {
		prepared = await prepareGif(file, options);
		const { track, plan } = prepared;
		const sink = new CanvasSink(track, { width: plan.width, height: plan.height, fit: 'fill', poolSize: 2 });
		const gif = GIFEncoder({ initialCapacity: plan.width * plan.height });
		const parts: Blob[] = [];
		const flush = () => {
			const view = gif.stream.bytesView();
			if (view.byteLength) parts.push(new Blob([view.slice()]));
			gif.stream.reset();
		};
		const total = plan.timestamps.length;
		const span = plan.end - plan.start;
		let i = 0;
		let last: Uint8ClampedArray | undefined;
		for await (const wrapped of sink.canvasesAtTimestamps(plan.timestamps)) {
			ctx.throwIfAborted();
			let rgba: Uint8ClampedArray | undefined;
			if (wrapped) {
				const c = wrapped.canvas as OffscreenCanvas | HTMLCanvasElement;
				const g = c.getContext('2d') as OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null;
				if (!g) throw new Error('2D canvas unavailable');
				rgba = g.getImageData(0, 0, plan.width, plan.height).data;
				last = rgba;
			} else {
				rgba = last; // No frame yet at this time (e.g. stream starts late): repeat the previous one.
			}
			if (rgba) {
				const palette = quantize(rgba, 256, { format: 'rgb565' });
				const index = applyPalette(rgba, palette, 'rgb565');
				// Centisecond delays rounded cumulatively, so 12 fps doesn't drift to 12.5 fps.
				const delay = (Math.round(((i + 1) * 100) / plan.fps) - Math.round((i * 100) / plan.fps)) * 10;
				gif.writeFrame(index, plan.width, plan.height, { palette, delay });
				flush();
			}
			i++;
			ctx.onProgress(i / total, progressLabel((i / total) * span, span));
		}
		if (parts.length === 0) throw new ConversionError('corrupt-input', 'No frames could be read from this video.');
		gif.finish();
		flush();
		return [{ path: replaceExtension(file.name, 'gif'), type: 'image/gif', blob: new Blob(parts, { type: 'image/gif' }), primary: true }];
	} catch (e) {
		throw toConversionError(e, ctx.signal);
	} finally {
		prepared?.input.dispose();
	}
}
