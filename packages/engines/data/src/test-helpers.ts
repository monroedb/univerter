/** Test helpers shared by the unit and browser tests (not shipped: only imported from *.test.ts). */
import { detectFormat, type ConvertContext, type FormatId, type InputFile, type OutputFile, ConversionError } from '@univerter/core';

export function inputFrom(name: string, bytes: Uint8Array | string, format?: FormatId): InputFile {
	const blob = new Blob([typeof bytes === 'string' ? bytes : (bytes as Uint8Array<ArrayBuffer>)]);
	const fmt = format ?? (detectFormat(name, '') as FormatId | undefined);
	if (!fmt) throw new Error(`no format for ${name}`);
	return { name, type: '', size: blob.size, format: fmt, blob };
}

export function testContext(signal: AbortSignal = new AbortController().signal) {
	const progress: number[] = [];
	const ctx: ConvertContext = {
		onProgress: (p) => progress.push(p),
		signal,
		throwIfAborted: () => {
			if (signal.aborted) throw new ConversionError('cancelled');
		}
	};
	return { ctx, progress };
}

export async function texts(outputs: OutputFile[]): Promise<Record<string, string>> {
	const out: Record<string, string> = {};
	for (const o of outputs) out[o.path] = await o.blob.text();
	return out;
}
