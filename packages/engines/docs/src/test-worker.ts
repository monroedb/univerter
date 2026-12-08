/// <reference lib="webworker" />
/**
 * Test-only worker: runs the documents engine inside a real Web Worker, like the app's pool (browser tests only).
 */
import { ConversionError, toSerializedError, type FormatId, type OptionValues } from '@univerter/core';
import { configureDocsAssets, type DocsAssets } from './assets.ts';
import { createDocsEngine, type DocsConversion } from './engine.ts';

interface Job {
	readonly id: number;
	readonly kind: DocsConversion;
	readonly name: string;
	readonly format: FormatId;
	readonly blob: Blob;
	readonly options: OptionValues;
	readonly assets?: Partial<DocsAssets>;
}

const controllers = new Map<number, AbortController>();

self.onmessage = async (ev: MessageEvent<Job | { cancel: number }>) => {
	const msg = ev.data;
	if ('cancel' in msg) {
		controllers.get(msg.cancel)?.abort();
		return;
	}
	if (msg.assets) configureDocsAssets(msg.assets);
	const ac = new AbortController();
	controllers.set(msg.id, ac);
	try {
		const outputs = await createDocsEngine(msg.kind).convert(
			{ name: msg.name, type: '', size: msg.blob.size, format: msg.format, blob: msg.blob },
			msg.options,
			{
				onProgress: (p, label) => self.postMessage({ id: msg.id, progress: p, label }),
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
