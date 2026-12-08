/**
 * Text decoding with encoding detection: UTF-8 (with or without BOM), UTF-16 LE/BE (BOM, or BOM-less detected from
 * the zero-byte pattern), and Windows-1252 as the fallback for bytes that are not valid UTF-8 (old Excel CSV exports).
 */

export type TextEncodingName = 'utf-8' | 'utf-16le' | 'utf-16be' | 'windows-1252';

const SNIFF_BYTES = 64 * 1024;

/** Detect the encoding of a file from its first bytes (`complete` when `head` is the whole file). */
export function detectEncoding(head: Uint8Array, complete = false): TextEncodingName {
	const [a, b, c] = head;
	if (a === 0xef && b === 0xbb && c === 0xbf) return 'utf-8';
	if (a === 0xff && b === 0xfe) return 'utf-16le';
	if (a === 0xfe && b === 0xff) return 'utf-16be';
	// BOM-less UTF-16: ASCII-range text has a zero in every other byte.
	const n = Math.min(head.length, 4096) & ~1;
	if (n >= 4) {
		let evenZero = 0;
		let oddZero = 0;
		for (let i = 0; i < n; i += 2) {
			if (head[i] === 0) evenZero++;
			if (head[i + 1] === 0) oddZero++;
		}
		const pairs = n / 2;
		if (oddZero > pairs * 0.4 && evenZero < pairs * 0.05) return 'utf-16le';
		if (evenZero > pairs * 0.4 && oddZero < pairs * 0.05) return 'utf-16be';
	}
	return isValidUtf8Prefix(head, complete) ? 'utf-8' : 'windows-1252';
}

/** True when the bytes are valid UTF-8, allowing a truncated multi-byte sequence at the very end. */
function isValidUtf8Prefix(bytes: Uint8Array, complete: boolean): boolean {
	let end = bytes.length;
	// Drop up to 3 trailing bytes that could be an incomplete sequence cut off by the sniff window.
	for (let k = 1; k <= 3 && end - k >= 0 && !complete; k++) {
		const byte = bytes[end - k]!;
		if ((byte & 0xc0) === 0xc0) {
			end -= k;
			break;
		}
		if ((byte & 0x80) === 0) break;
	}
	try {
		new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, end));
		return true;
	} catch {
		return false;
	}
}

/** Decode a whole file to a string (BOM removed). */
export async function readText(blob: Blob): Promise<{ text: string; encoding: TextEncodingName }> {
	const bytes = new Uint8Array(await blob.arrayBuffer());
	const encoding = detectEncoding(bytes.subarray(0, SNIFF_BYTES), bytes.length <= SNIFF_BYTES);
	return { text: new TextDecoder(encoding).decode(bytes), encoding };
}

/** Decode a file as a stream of strings. Multi-byte characters split across chunks are handled by the decoder. */
export async function textStream(
	blob: Blob,
	onBytes?: (bytesRead: number) => void
): Promise<{ stream: ReadableStream<string>; encoding: TextEncodingName }> {
	const head = new Uint8Array(await blob.slice(0, SNIFF_BYTES).arrayBuffer());
	const encoding = detectEncoding(head, blob.size <= SNIFF_BYTES);
	let read = 0;
	const counter = new TransformStream<Uint8Array, Uint8Array>({
		transform(chunk, controller) {
			read += chunk.byteLength;
			onBytes?.(read);
			controller.enqueue(chunk);
		}
	});
	const stream = blob
		.stream()
		.pipeThrough(counter)
		.pipeThrough(new TextDecoderStream(encoding) as unknown as TransformStream<Uint8Array, string>);
	return { stream, encoding };
}
