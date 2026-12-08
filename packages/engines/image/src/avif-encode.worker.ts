/**
 * AVIF encoding in its own (nested) worker. libavif runs synchronously inside WASM and can take many seconds, so
 * the only way to cancel promptly is to terminate the thread doing it; keeping it separate means the engine's
 * worker stays responsive and a cancel kills only this helper.
 */
import encode from '@jsquash/avif/encode.js';

interface Job {
	readonly id: number;
	readonly data: Uint8ClampedArray;
	readonly width: number;
	readonly height: number;
	readonly quality: number;
	readonly speed: number;
}

self.onmessage = async (e: MessageEvent<Job>) => {
	const { id, data, width, height, quality, speed } = e.data;
	try {
		const out = await encode({ data, width, height, colorSpace: 'srgb' } as ImageData, { quality, speed, subsample: quality >= 90 ? 3 : 1 });
		(self as unknown as Worker).postMessage({ id, ok: true, out }, [out]);
	} catch (err) {
		(self as unknown as Worker).postMessage({ id, ok: false, message: err instanceof Error ? err.message : String(err) });
	}
};
