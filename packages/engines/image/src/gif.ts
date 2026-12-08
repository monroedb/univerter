/**
 * GIF → PNG frames. WebCodecs `ImageDecoder` (Chromium, Firefox 133+, Safari 26) gives fully composited frames
 * with the browser's own GIF decoder; elsewhere gifuct-js (MIT) parses the file and gif-composite.ts composites
 * the frames, honouring every disposal method. Frames are encoded with the browser's PNG encoder.
 */
import { ConversionError, replaceExtension, type ConvertContext, type InputFile, type OptionValues, type OutputFile } from '@univerter/core';
import { toConversionError } from './errors.ts';
import { compositeGif, type GifFramePatch } from './gif-composite.ts';
import { readInput } from './raster.ts';
import { frameName, MAX_PIXELS } from './size.ts';

export interface GifTestHooks {
	/** Use the gifuct-js fallback even when ImageDecoder exists. */
	readonly forceFallback?: boolean;
}

const DAMAGED = "This GIF looks damaged and can't be read.";

async function encodePng(canvas: OffscreenCanvas): Promise<Blob> {
	const blob = await canvas.convertToBlob({ type: 'image/png' });
	if (blob.type === 'image/png') return blob;
	const ctx = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
	const { default: encode } = await import('@jsquash/png/encode.js');
	return new Blob([await encode(ctx.getImageData(0, 0, canvas.width, canvas.height))], { type: 'image/png' });
}

export async function convertGif(input: InputFile, options: OptionValues, ctx: ConvertContext, hooks: GifTestHooks = {}): Promise<OutputFile[]> {
	const firstOnly = options.frames === 'first';
	ctx.onProgress(0, 'Reading');
	const { bytes, info } = await readInput(input);
	if (info.format !== 'gif') throw new ConversionError('corrupt-input', "This file isn't a valid GIF: it may be damaged or have the wrong extension.");
	if (info.width && info.height && info.width * info.height > MAX_PIXELS) throw new ConversionError('too-large');
	const base = replaceExtension(input.name, '');
	const outputs: OutputFile[] = [];

	const emit = async (canvas: OffscreenCanvas, index: number, total: number) => {
		ctx.throwIfAborted();
		const blob = await encodePng(canvas);
		const path = firstOnly ? replaceExtension(input.name, 'png') : frameName(base, index, total);
		outputs.push({ path, type: 'image/png', blob, ...(index === 0 ? { primary: true } : {}) });
		ctx.onProgress(0.05 + (0.95 * (index + 1)) / total, `Frame ${index + 1} of ${total}`);
	};

	const useDecoder = !hooks.forceFallback && typeof ImageDecoder === 'function' && (await ImageDecoder.isTypeSupported('image/gif').catch(() => false));
	if (useDecoder) await viaImageDecoder(bytes, firstOnly, ctx, emit);
	else await viaGifuct(bytes, firstOnly, ctx, emit);
	if (outputs.length === 0) throw new ConversionError('corrupt-input', 'This GIF has no frames.');
	return outputs;
}

type Emit = (canvas: OffscreenCanvas, index: number, total: number) => Promise<void>;

async function viaImageDecoder(bytes: Uint8Array, firstOnly: boolean, ctx: ConvertContext, emit: Emit) {
	let decoder: ImageDecoder | undefined;
	let canvas: OffscreenCanvas | undefined;
	try {
		decoder = new ImageDecoder({ data: bytes, type: 'image/gif' });
		ctx.onProgress(0.02, 'decode');
		await decoder.tracks.ready;
		await decoder.completed;
		const track = decoder.tracks.selectedTrack;
		const total = firstOnly ? 1 : Math.max(1, track?.frameCount ?? 1);
		for (let i = 0; i < total; i++) {
			ctx.throwIfAborted();
			const { image } = await decoder.decode({ frameIndex: i, completeFramesOnly: true });
			try {
				canvas ??= new OffscreenCanvas(image.displayWidth, image.displayHeight);
				const c = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
				c.clearRect(0, 0, canvas.width, canvas.height);
				c.drawImage(image, 0, 0);
			} finally {
				image.close();
			}
			await emit(canvas, i, total);
		}
	} catch (e) {
		throw toConversionError(e, 'corrupt-input', DAMAGED);
	} finally {
		decoder?.close();
		if (canvas) canvas.width = canvas.height = 0;
	}
}

async function viaGifuct(bytes: Uint8Array, firstOnly: boolean, ctx: ConvertContext, emit: Emit) {
	const { parseGIF, decompressFrame } = await import('gifuct-js');
	let parsed: ReturnType<typeof parseGIF>;
	try {
		parsed = parseGIF(bytes.slice().buffer);
	} catch (e) {
		throw toConversionError(e, 'corrupt-input', DAMAGED);
	}
	const { width, height } = parsed.lsd;
	if (!width || !height) throw new ConversionError('corrupt-input', DAMAGED);
	const imageFrames = parsed.frames.filter((f): f is Extract<typeof f, { image: unknown }> => 'image' in f);
	const total = firstOnly ? Math.min(1, imageFrames.length) : imageFrames.length;
	function* patches(): Generator<GifFramePatch> {
		for (let i = 0; i < total; i++) {
			const d = decompressFrame(imageFrames[i]!, parsed.gct, false);
			if (!d) continue;
			yield {
				left: d.dims.left,
				top: d.dims.top,
				width: d.dims.width,
				height: d.dims.height,
				pixels: d.pixels,
				colorTable: d.colorTable ?? [],
				transparentIndex: d.transparentIndex,
				disposal: d.disposalType ?? 0
			};
		}
	}
	const canvas = new OffscreenCanvas(width, height);
	const c = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
	let i = 0;
	try {
		for (const rgba of compositeGif(width, height, patches())) {
			c.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0);
			await emit(canvas, i++, total);
		}
	} catch (e) {
		throw toConversionError(e, 'corrupt-input', DAMAGED);
	} finally {
		canvas.width = canvas.height = 0;
	}
}
