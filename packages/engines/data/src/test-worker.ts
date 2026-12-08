/// <reference lib="webworker" />
/**
 * Test-only worker: runs the data engine inside a real Web Worker, the way the app's pool does (browser tests only).
 */
import { ConversionError, toSerializedError, type FormatId, type OptionValues } from '@univerter/core';
import { createDataEngine, type DataTarget } from './engine.ts';

interface Job {
	readonly id: number;
	readonly target: DataTarget;
	readonly name: string;
	readonly format: FormatId;
	readonly blob: Blob;
	readonly options: OptionValues;
}

const controllers = new Map<number, AbortController>();

self.onmessage = async (ev: MessageEvent<Job | { cancel: number }>) => {
	const msg = ev.data;
	if ('cancel' in msg) {
		controllers.get(msg.cancel)?.abort();
		return;
	}
	const ac = new AbortController();
	controllers.set(msg.id, ac);
	try {
		const outputs = await createDataEngine(msg.target).convert(
			{ name: msg.name, type: '', size: msg.blob.size, format: msg.format, blob: msg.blob },
			msg.options,
			{
				onProgress: (p) => self.postMessage({ id: msg.id, progress: p }),
				signal: ac.signal,
				throwIfAborted: () => {
					if (ac.signal.aborted) throw new ConversionError('cancelled');
				}
			}
		);
		self.postMessage({ id: msg.id, outputs });
	} catch (e) {
		self.postMessage({ id: msg.id, error: toSerializedError(e, ac.signal.aborted) });
	} finally {
		controllers.delete(msg.id);
	}
};
