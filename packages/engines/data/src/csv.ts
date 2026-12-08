/**
 * Streaming CSV reading and CSV writing.
 *
 * Reading streams the file through `TextDecoderStream` (so multi-byte characters split across chunks are safe, and
 * UTF-8/UTF-16 BOMs are handled) into PapaParse's chunked parser, so a 100 MB CSV is never held as one string and
 * rows are handed on in batches. PapaParse detects the delimiter (comma, semicolon, tab, pipe) and handles quoted
 * fields with delimiters and newlines inside them.
 */
import { ConversionError } from '@univerter/core';
import Papa from 'papaparse';
import { textStream } from './text.ts';
import { cellText, type Table } from './values.ts';

export type CsvRow = Record<string, unknown> | unknown[];

export interface CsvReadOptions {
	readonly signal: AbortSignal;
	/** Called with a fraction 0–1 of bytes read. */
	readonly onProgress?: (fraction: number) => void;
	/** Called synchronously with each batch of raw rows (arrays of strings, the header row included). */
	readonly onRows: (rows: string[][]) => void;
}

export interface CsvReadResult {
	readonly delimiter: string;
	readonly rowCount: number;
}

type Listener = (arg?: unknown) => void;

/** The minimal Node-stream look-alike PapaParse's ReadableStreamStreamer drives (`on`, `removeListener`, `pause`, `resume`). */
class PapaInput {
	readonly readable = true;
	readonly #listeners = new Map<string, Set<Listener>>();
	read(): void {}
	pause(): void {}
	resume(): void {}
	on(event: string, fn: Listener): this {
		let set = this.#listeners.get(event);
		if (!set) this.#listeners.set(event, (set = new Set()));
		set.add(fn);
		return this;
	}
	removeListener(event: string, fn: Listener): this {
		this.#listeners.get(event)?.delete(fn);
		return this;
	}
	emit(event: string, arg?: unknown): void {
		for (const fn of [...(this.#listeners.get(event) ?? [])]) fn(arg);
	}
}

/** Stream a CSV file as raw string rows. Throws `empty-input` when there are no rows at all. */
export async function readCsvRows(blob: Blob, opts: CsvReadOptions): Promise<CsvReadResult> {
	if (blob.size === 0) throw new ConversionError('empty-input');
	const { stream } = await textStream(blob, (n) => opts.onProgress?.(n / blob.size));
	const input = new PapaInput();
	let delimiter = ',';
	let rowCount = 0;
	let failure: unknown;

	(Papa.parse as (input: unknown, config: Papa.ParseConfig<unknown>) => void)(input, {
		header: false,
		dynamicTyping: false,
		skipEmptyLines: 'greedy',
		chunk(results: Papa.ParseResult<string[]>, parser: Papa.Parser) {
			try {
				if (opts.signal.aborted) {
					parser.abort();
					return;
				}
				delimiter = results.meta.delimiter || delimiter;
				rowCount += results.data.length;
				if (results.data.length) opts.onRows(results.data);
			} catch (e) {
				failure = e;
				parser.abort();
			}
		},
		error(e: Error) {
			failure = e;
		}
	} as unknown as Papa.ParseConfig<unknown>);

	const reader = stream.getReader();
	try {
		for (;;) {
			if (opts.signal.aborted) throw new ConversionError('cancelled');
			if (failure) break;
			const { value, done } = await reader.read();
			if (done) break;
			if (value) input.emit('data', value);
		}
	} finally {
		reader.releaseLock();
	}
	if (!failure && !opts.signal.aborted) input.emit('end');
	if (opts.signal.aborted) throw new ConversionError('cancelled');
	if (failure) throw failure;
	if (rowCount === 0) throw new ConversionError('empty-input');
	return { delimiter, rowCount };
}

/** Header cells → unique, non-empty keys ("" → "column_3", a second "name" → "name_2"). */
export function headerFields(row: readonly string[]): string[] {
	const seen = new Map<string, number>();
	return row.map((h, i) => {
		const base = h.trim() || `column_${i + 1}`;
		const n = (seen.get(base) ?? 0) + 1;
		seen.set(base, n);
		return n === 1 ? base : `${base}_${n}`;
	});
}

export type ColumnType = 'number' | 'boolean' | 'string';

const NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
const BOOLEAN = /^(?:true|false)$/i;

/**
 * Column-level typing. A column becomes numbers only if **every** non-empty cell is a plain number with no leading
 * zeros and no precision loss, so an ID column with "00123" stays text in every row (never a mix of 123 and "00456").
 * Same for true/false columns. Empty cells in a number/boolean column become null; in a text column, "".
 */
export class ColumnStats {
	readonly #number: boolean[] = [];
	readonly #boolean: boolean[] = [];
	readonly #seen: boolean[] = [];

	add(rows: readonly (readonly string[])[]): void {
		for (const row of rows) {
			for (let i = 0; i < row.length; i++) {
				const c = row[i]!;
				if (c === '') continue;
				if (this.#seen[i] === undefined) {
					this.#seen[i] = true;
					this.#number[i] = true;
					this.#boolean[i] = true;
				}
				if (this.#number[i] && !isLosslessNumber(c)) this.#number[i] = false;
				if (this.#boolean[i] && !BOOLEAN.test(c)) this.#boolean[i] = false;
			}
		}
	}

	types(): ColumnType[] {
		return this.#seen.map((_, i) => (this.#number[i] ? 'number' : this.#boolean[i] ? 'boolean' : 'string'));
	}
}

function isLosslessNumber(s: string): boolean {
	if (s.length > 40 || !NUMBER.test(s)) return false;
	const n = Number(s);
	if (!Number.isFinite(n)) return false;
	// Big integers (e.g. 18-digit account numbers) would lose digits as JSON numbers: keep them as text.
	return !/^-?\d+$/.test(s) || Number.isSafeInteger(n);
}

export function typeCell(c: string, type: ColumnType | undefined): unknown {
	if (type === 'number') return c === '' ? null : Number(c);
	if (type === 'boolean') return c === '' ? null : c.toLowerCase() === 'true';
	return c;
}

/** Turns raw rows into typed rows: objects keyed by `fields`, or arrays when `fields` is null. */
export function rowTyper(fields: readonly string[] | null, types: readonly ColumnType[]): (row: readonly string[]) => CsvRow {
	if (!fields) return (row) => row.map((c, i) => typeCell(c, types[i]));
	return (row) => {
		const out: Record<string, unknown> = {};
		for (let i = 0; i < fields.length; i++) out[fields[i]!] = typeCell(row[i] ?? '', types[i]);
		if (row.length > fields.length) out['_extra'] = row.slice(fields.length).map((c, j) => typeCell(c, types[fields.length + j]));
		return out;
	};
}

/** Write a table as CSV (RFC 4180 quoting, CRLF line ends so Excel is happy, UTF-8). */
export function writeCsv(table: Table, delimiter: string): string {
	const rows: string[][] = [];
	if (table.header) rows.push(table.header);
	for (const r of table.rows) rows.push(r.map(cellText));
	return rows.length ? Papa.unparse(rows, { delimiter, newline: '\r\n', quotes: false }) + '\r\n' : '';
}
