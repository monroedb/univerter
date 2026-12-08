/**
 * The converter contract (docs/DECISIONS.md D3/D4).
 *
 * A converter is two halves:
 * - a light, serialisable-ish `ConverterSpec` (metadata + option schema + a lazy `engine()` loader) that the UI,
 *   routes, search and "convert to…" menus are generated from, and that is cheap to import on the main thread;
 * - an `Engine` that does the work, loaded only when needed, normally inside a Web Worker.
 *
 * Nothing here knows about Svelte, the DOM or Web Workers, so a future desktop app (Tauri) can register native
 * engines behind the same `Engine` interface and reuse the UI unchanged.
 */
import type { Category, FormatId } from './formats.ts';
import type { OptionSchema, OptionValue, OptionValues } from './options.ts';

/**
 * A one-click follow-up the UI can offer on a finished row, e.g. "4 slides are pictures of text" + a "Read 4 slides
 * with OCR" button. Clicking re-converts just that file with `options` merged over its current options (a row-only
 * override; it never changes the user's saved defaults).
 */
export interface Suggestion {
	/** Stable id, e.g. "pdf-ocr-picture-text". One suggestion per id per file. */
	readonly id: string;
	/** Plain sentence shown on the row. */
	readonly message: string;
	/** Button label. */
	readonly actionLabel: string;
	/** Option overrides for the re-run. */
	readonly options: Readonly<Record<string, OptionValue>>;
}

/** A file handed to an engine. `blob` is a File/Blob: structured-cloned to workers without copying bytes. */
export interface InputFile {
	readonly name: string;
	/** MIME type as reported by the browser (may be empty or wrong; trust `format`). */
	readonly type: string;
	readonly size: number;
	/** Detected format (extension, then MIME, then magic bytes). */
	readonly format: FormatId;
	readonly blob: Blob;
	/** Path inside a dropped folder, e.g. "photos/2024/a.heic". Used to mirror folders in zips. */
	readonly relativePath?: string;
}

/**
 * One file produced by an engine. Most conversions return exactly one. Engines that produce several files return
 * several, e.g. PDF → Markdown with images: `lecture.md` (primary) + `images/figure-1.png`.
 */
export interface OutputFile {
	/** Relative POSIX path, e.g. "lecture.md" or "images/figure-1.png". No leading slash, no "..". */
	readonly path: string;
	/** MIME type of the output. */
	readonly type: string;
	readonly blob: Blob;
	/** The main output when there are several (what "Open" / preview shows). Defaults to the first file. */
	readonly primary?: boolean;
	/**
	 * Warnings about this conversion ("3 characters have no glyph", "page 4 was scaled down"), shown on the queue row.
	 * Filled by the engine host from `ctx.warn()` on the primary output; engines don't set it themselves.
	 */
	readonly notes?: readonly string[];
	/** Follow-up actions from `ctx.suggest()`, on the primary output only. */
	readonly suggestions?: readonly Suggestion[];
}

export interface ConvertContext {
	/** Report progress as a fraction 0–1, with an optional short label ("Page 3 of 40"). Cheap to call often. */
	onProgress(fraction: number, label?: string): void;
	/** Aborted when the user cancels this file. Long loops must check it (or call `throwIfAborted`). */
	readonly signal: AbortSignal;
	/** Throws a `cancelled` ConversionError if the signal is aborted. */
	throwIfAborted(): void;
	/**
	 * Report a non-fatal problem in plain words, e.g. "Page 4 was scaled down to fit in memory." Duplicates are dropped
	 * and at most 20 are kept. Optional so engines' own test contexts needn't implement it: call `ctx.warn?.(…)`.
	 */
	warn?(message: string): void;
	/** Offer a one-click follow-up for this file (see `Suggestion`). Optional, like `warn`: call `ctx.suggest?.(…)`. */
	suggest?(suggestion: Suggestion): void;
}

/**
 * Result of a capability probe. The UI shows it on the tool page and on each queue row, so nothing fails
 * silently: "Converted natively", "Needs the fallback engine (~12 MB)", or "Not supported in this browser".
 */
export type Support =
	| { readonly kind: 'native'; readonly note?: string; readonly peakMemoryBytes?: number }
	| {
			readonly kind: 'fallback';
			readonly engineId: string;
			readonly downloadBytes: number;
			readonly note?: string;
			readonly peakMemoryBytes?: number;
	  }
	| {
			readonly kind: 'unsupported';
			readonly reason: string;
			/**
			 * Why: 'unsupported-browser' (this browser can't), 'corrupt-input' / 'empty-input' (the file itself is the
			 * problem), 'unsupported-input' (this tool can't handle this kind of file). Lets the UI say "Damaged" rather
			 * than "Not supported in this browser". Omitted means 'unsupported-browser'.
			 */
			readonly code?: import('./errors.ts').ErrorCode;
	  };

/*
 * `peakMemoryBytes`: when a probe can read the real size of the work from the file header (e.g. an image's pixel
 * dimensions), it reports the estimated peak memory here. It replaces `ConverterSpec.estimatePeakMemory`, which only
 * sees the file size (a small PNG can decode to gigabytes).
 */

export interface Engine<O extends OptionValues = OptionValues> {
	/**
	 * Convert one file. Must not touch the network (assets it needs are loaded from our own origin when the engine
	 * loads). Throw `ConversionError` with a precise code for expected failures; anything else becomes `internal`.
	 */
	convert(input: InputFile, options: O, ctx: ConvertContext): Promise<OutputFile[]>;
	/**
	 * Optional per-file capability probe, run before conversion (e.g. read the container's codecs and ask
	 * `VideoEncoder.isConfigSupported`). Should be fast and must not decode the whole file.
	 */
	probe?(input: InputFile, options: O, ctx: { readonly signal: AbortSignal }): Promise<Support>;
}

export interface ConverterSpec<O extends OptionValues = OptionValues> {
	/** Stable id, kebab-case, e.g. "pdf-to-md". Persisted in user settings; never rename. */
	readonly id: string;
	/** Short title, e.g. "PDF to Markdown". */
	readonly label: string;
	/** One plain sentence for cards and search. */
	readonly description: string;
	readonly category: Category;
	/** Accepted input formats. */
	readonly from: readonly FormatId[];
	/** Output format of the primary output. */
	readonly to: FormatId;
	/** Options rendered by the UI and passed (resolved) to `engine.convert`. */
	readonly options: OptionSchema;
	/** Lazy loader. Must use a dynamic `import()` so engine code never lands in the app shell. */
	readonly engine: () => Promise<Engine<O>>;
	/** Where the engine runs. Default 'worker'. Use 'main' only for engines that need DOM-only APIs. */
	readonly runsOn?: 'worker' | 'main';
	/**
	 * Cheap environment check on the main thread (feature detection only, no file access), e.g.
	 * `typeof VideoEncoder !== 'undefined'`. Omitted means always available.
	 */
	readonly available?: () => Promise<Support>;
	/**
	 * Rough peak memory in bytes for an input of `inputBytes` (e.g. decoded image = w × h × 4). Lets the UI warn
	 * before a file is likely too large for the device instead of crashing.
	 */
	readonly estimatePeakMemory?: (inputBytes: number, options: O, from?: FormatId) => number;
	/** Extra search terms ("heif", "iphone photo", "markdown export"). */
	readonly keywords?: readonly string[];
	/** Shown first in its category. */
	readonly featured?: boolean;
	/** True when outputs can be several files (the UI then offers a folder/zip per input). */
	readonly multiOutput?: boolean;
	/**
	 * Hidden converters get no `/convert/` route and are left out of `all()`, category pages and search, but still
	 * work through `get()`, `convertersFor()` and `targetsFor()`. Used for dev-only test converters.
	 */
	readonly hidden?: boolean;
}

/** Identity helper that keeps option types precise: `defineConverter<PdfMdOptions>({...})`. */
export function defineConverter<O extends OptionValues = OptionValues>(spec: ConverterSpec<O>): ConverterSpec<O> {
	return spec;
}

/** A spec with its option type erased, as stored in the registry. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyConverterSpec = ConverterSpec<any>;
