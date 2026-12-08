/**
 * Builds a large output Blob from many small strings without holding them all as JS strings: every few MB the
 * pending text is folded into a Blob, which browsers keep outside the JS heap (Chrome can page large blobs to disk).
 */
const FLUSH_CHARS = 4 * 1024 * 1024;

export class BlobWriter {
	readonly #blobs: Blob[] = [];
	#pending: string[] = [];
	#pendingChars = 0;

	write(s: string): void {
		if (!s) return;
		this.#pending.push(s);
		this.#pendingChars += s.length;
		if (this.#pendingChars >= FLUSH_CHARS) this.#flush();
	}

	#flush(): void {
		if (this.#pending.length === 0) return;
		this.#blobs.push(new Blob(this.#pending));
		this.#pending = [];
		this.#pendingChars = 0;
	}

	finish(type: string): Blob {
		this.#flush();
		return new Blob(this.#blobs, { type });
	}
}
