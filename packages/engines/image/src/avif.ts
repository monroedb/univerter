/**
 * Runs libavif (jsquash) in a nested helper worker so a cancel can `terminate()` it mid-encode. The helper is
 * kept warm between files and replaced after a cancel or crash. Where nested workers don't exist, encodes inline
 * (cancel then takes effect when the encode returns).
 */
import { ConversionError } from '@univerter/core';
import { isMemoryError, toConversionError } from './errors.ts';

let helper: Worker | undefined;
let nextId = 1;

function spawn(): Worker | undefined {
	if (typeof Worker !== 'function') return undefined;
	try {
		helper ??= new Worker(new URL('./avif-encode.worker.ts', import.meta.url), { type: 'module', name: 'univerter-avif-encoder' });
		return helper;
	} catch {
		return undefined;
	}
}

function kill(w: Worker) {
	w.terminate();
	if (helper === w) helper = undefined;
}

export async function encodeAvif(img: ImageData, quality: number, speed: number, signal: AbortSignal): Promise<ArrayBuffer> {
	if (signal.aborted) throw new ConversionError('cancelled');
	const w = spawn();
	if (!w) {
		const { default: encode } = await import('@jsquash/avif/encode.js');
		return encode(img, { quality, speed, subsample: quality >= 90 ? 3 : 1 });
	}
	const id = nextId++;
	return new Promise<ArrayBuffer>((resolve, reject) => {
		const done = () => {
			signal.removeEventListener('abort', onAbort);
			w.removeEventListener('message', onMessage);
			w.removeEventListener('error', onError);
		};
		const onAbort = () => {
			done();
			kill(w);
			reject(new ConversionError('cancelled'));
		};
		const onMessage = (e: MessageEvent<{ id: number; ok: boolean; out?: ArrayBuffer; message?: string }>) => {
			if (e.data.id !== id) return;
			done();
			if (e.data.ok && e.data.out) resolve(e.data.out);
			else {
				const msg = e.data.message ?? 'AVIF encoding failed';
				if (isMemoryError(msg)) kill(w); // a WASM heap that ran out is unusable afterwards
				reject(toConversionError(new Error(msg), 'internal', "Couldn't encode the AVIF file."));
			}
		};
		const onError = (e: ErrorEvent) => {
			done();
			kill(w);
			const msg = e.message || 'AVIF encoder crashed';
			reject(isMemoryError(msg) ? new ConversionError('out-of-memory', undefined, { detail: msg }) : new ConversionError('engine-load-failed', undefined, { detail: msg }));
		};
		signal.addEventListener('abort', onAbort, { once: true });
		w.addEventListener('message', onMessage);
		w.addEventListener('error', onError);
		// Transfer the pixels: the caller doesn't need them afterwards.
		w.postMessage({ id, data: img.data, width: img.width, height: img.height, quality, speed }, [img.data.buffer]);
	});
}
