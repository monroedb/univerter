/**
 * HEIC/HEIF decoding with libheif (libheif-js, LGPL-3.0).
 *
 * LGPL packaging: we never bundle or modify libheif. Vite's `?url` import emits the upstream
 * `libheif-wasm/libheif-bundle.mjs` (libheif + libde265 compiled to WASM, embedded in one ES module) as a separate,
 * unmodified, same-origin file, and we load it with a dynamic `import()` only when a HEIC actually needs decoding.
 * Replacing that one file with a rebuilt libheif swaps the library. Its licence text ships next to it
 * (engine-assets.json → /engines/image/libheif/LICENSE).
 */
import { ConversionError } from '@univerter/core';
import libheifUrl from 'libheif-js/libheif-wasm/libheif-bundle.mjs?url';
import { hideSequenceTrack } from './containers.ts';
import { toConversionError } from './errors.ts';

interface HeifImage {
	get_width(): number;
	get_height(): number;
	is_primary(): boolean;
	display(target: { data: Uint8ClampedArray<ArrayBuffer>; width: number; height: number }, cb: (r: unknown) => void): void;
	free(): void;
}
interface LibHeif {
	HeifDecoder: new () => { decoder: number | null; decode(data: Uint8Array): HeifImage[] };
	heif_context_free(ctx: number): void;
}

let lib: Promise<LibHeif> | undefined;

function loadLibheif(): Promise<LibHeif> {
	lib ??= (async () => {
		const mod = (await import(/* @vite-ignore */ libheifUrl)) as { default: (opts?: object) => LibHeif | Promise<LibHeif> };
		const m = await mod.default();
		return m;
	})().catch((e) => {
		lib = undefined;
		throw new ConversionError('engine-load-failed', undefined, { detail: `libheif: ${String((e as Error)?.message ?? e)}` });
	});
	return lib;
}

/** Decode the primary image of a HEIF file to RGBA. libheif applies irot/imir/clap, so pixels come out upright. */
export async function decodeHeic(bytes: Uint8Array, signal: AbortSignal): Promise<ImageData> {
	const heif = await loadLibheif();
	if (signal.aborted) throw new ConversionError('cancelled');
	const decoder = new heif.HeifDecoder();
	let images: HeifImage[] = [];
	try {
		try {
			images = decoder.decode(bytes);
			// A still image + sequence track libheif can't parse: retry with the track hidden.
			if (images.length === 0) {
				const still = hideSequenceTrack(bytes);
				if (still) images = decoder.decode(still);
			}
		} catch (e) {
			throw toConversionError(e, 'corrupt-input', "This HEIC file looks damaged and can't be read.");
		}
		if (images.length === 0) {
			throw new ConversionError('corrupt-input', "This HEIC file has no readable image. It may be damaged, or an image sequence (burst or animation), which isn't supported.");
		}
		const img = images.find((i) => i.is_primary()) ?? images[0]!;
		const width = img.get_width();
		const height = img.get_height();
		let data: Uint8ClampedArray<ArrayBuffer>;
		try {
			data = new Uint8ClampedArray(width * height * 4);
		} catch (e) {
			throw toConversionError(e, 'out-of-memory');
		}
		const target = { data, width, height };
		const ok = await new Promise<unknown>((resolve) => img.display(target, resolve));
		if (!ok) throw new ConversionError('corrupt-input', "This HEIC file looks damaged: its image data couldn't be decoded.");
		return new ImageData(data, width, height);
	} catch (e) {
		throw toConversionError(e, 'corrupt-input', "This HEIC file looks damaged and can't be read.");
	} finally {
		for (const i of images) {
			try {
				i.free();
			} catch {
				/* ignore */
			}
		}
		if (decoder.decoder) heif.heif_context_free(decoder.decoder);
	}
}
