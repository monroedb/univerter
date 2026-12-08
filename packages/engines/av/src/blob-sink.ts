/**
 * Collects the positional writes of a Mediabunny `StreamTarget` into Blob parts instead of one growing ArrayBuffer.
 *
 * Muxers write mostly sequentially, then seek back to patch small headers (MP4 `mdat` size, Matroska segment size).
 * Keeping the output as a list of Blob parts means no single huge contiguous allocation (BufferTarget doubles its
 * buffer, peaking at ~2-3x the output and failing past ~2 GB), and lets the browser page large blobs to disk.
 * Patches rebuild only the parts they touch, using `Blob.slice` (cheap, no copy).
 */
export interface PositionalWrite {
	readonly data: Uint8Array;
	readonly position: number;
}

interface Part {
	start: number;
	end: number;
	blob: Blob;
}

export class BlobSink {
	private parts: Part[] = [];
	private size = 0;

	/** Bytes written so far (the logical file size). */
	get byteLength(): number {
		return this.size;
	}

	write({ data, position }: PositionalWrite): void {
		if (data.byteLength === 0) return;
		// Copy: the muxer may reuse its buffer after the write resolves.
		const blob = new Blob([data.slice()]);
		const end = position + data.byteLength;
		if (position === this.size) {
			this.parts.push({ start: position, end, blob });
			this.size = end;
			return;
		}
		if (position > this.size) {
			// A gap (never seen in practice): zero-fill so offsets stay right.
			this.parts.push({ start: this.size, end: position, blob: new Blob([new Uint8Array(position - this.size)]) });
			this.parts.push({ start: position, end, blob });
			this.size = end;
			return;
		}
		// Overwrite inside existing data (possibly extending past the end).
		const next: Part[] = [];
		for (const p of this.parts) {
			if (p.end <= position || p.start >= end) {
				next.push(p);
				continue;
			}
			if (p.start < position) next.push({ start: p.start, end: position, blob: p.blob.slice(0, position - p.start) });
			if (p.end > end) next.push({ start: end, end: p.end, blob: p.blob.slice(end - p.start) });
		}
		next.push({ start: position, end, blob });
		next.sort((a, b) => a.start - b.start);
		this.parts = next;
		this.size = Math.max(this.size, end);
	}

	/** A WritableStream for `new StreamTarget(sink.writable(), { chunked: true })`. */
	writable(): WritableStream<PositionalWrite & { type: 'write' }> {
		return new WritableStream({ write: (chunk) => this.write(chunk) });
	}

	toBlob(type: string): Blob {
		const blob = new Blob(
			this.parts.map((p) => p.blob),
			{ type }
		);
		this.parts = [];
		return blob;
	}
}
