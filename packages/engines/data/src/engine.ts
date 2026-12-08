/**
 * Data engine: CSV ⇄ JSON ⇄ YAML ⇄ XML, and XLSX → CSV/JSON. Runs in a Web Worker (no DOM needed).
 *
 * CSV input is streamed (see csv.ts) and, for JSON/YAML/XML output, written out row batch by row batch, so a large CSV
 * never exists as one parsed array. Other inputs are parsed whole (JSON/YAML/XML have no practical streaming
 * parser in the browser), then written.
 */
import { ConversionError, replaceExtension, sanitizeFileName, splitName, type ConvertContext, type Engine, type InputFile, type OptionValues, type OutputFile } from '@univerter/core';
import { ColumnStats, headerFields, readCsvRows, rowTyper, writeCsv, type CsvRow } from './csv.ts';
import { BlobWriter } from './blob-writer.ts';
import { indentUnit, parseJson, parseXml, parseYaml, writeJson, writeXml, writeYaml, xmlBuilder, xmlItems, xmlName, yamlRow } from './formats.ts';
import { readText } from './text.ts';
import { toTable } from './values.ts';

export type DataTarget = 'json' | 'csv' | 'yaml' | 'xml';

const MIME: Record<DataTarget, string> = {
	json: 'application/json',
	csv: 'text/csv',
	yaml: 'application/yaml',
	xml: 'application/xml'
};

const opt = <T extends string | boolean>(options: OptionValues, key: string, fallback: T): T => {
	const v = options[key];
	return (typeof v === typeof fallback ? v : fallback) as T;
};

export function createDataEngine(target: DataTarget): Engine {
	return {
		async convert(input, options, ctx) {
			ctx.throwIfAborted();
			if (input.size === 0) throw new ConversionError('empty-input');
			try {
				if (input.format === 'csv' && target !== 'csv') return await csvStreaming(input, target, options, ctx);
				if (input.format === 'xlsx') return await fromWorkbook(input, target, options, ctx);
				const value = await parseInput(input, ctx);
				ctx.onProgress(0.6, 'Writing');
				ctx.throwIfAborted();
				const text = serialize(value, target, options);
				ctx.onProgress(1);
				return [output(replaceExtension(input.name, target), target, [text])];
			} catch (e) {
				throw mapError(e);
			}
		}
	};
}

function output(path: string, target: DataTarget, parts: BlobPart[], primary?: boolean): OutputFile {
	const blob = new Blob(parts, { type: MIME[target] });
	return primary === undefined ? { path, type: MIME[target], blob } : { path, type: MIME[target], blob, primary };
}

function mapError(e: unknown): unknown {
	// V8 throws RangeError "Invalid string length" when an output string would exceed ~512 MB.
	if (e instanceof RangeError && /string length|array length|allocation/i.test(e.message)) {
		return new ConversionError('out-of-memory', 'The result is too large to create on this device.', { detail: e.message });
	}
	return e;
}

async function parseInput(input: InputFile, ctx: ConvertContext): Promise<unknown> {
	ctx.onProgress(0.05, 'Reading');
	if (input.format === 'csv') {
		// CSV → CSV is not a route; kept for completeness (e.g. re-delimiting) via the table writer.
		const rows: string[][] = [];
		await readCsvRows(input.blob, { signal: ctx.signal, onRows: (r) => rows.push(...r) });
		return rows;
	}
	const { text } = await readText(input.blob);
	ctx.onProgress(0.3, 'Parsing');
	ctx.throwIfAborted();
	switch (input.format) {
		case 'json':
			return parseJson(text);
		case 'yaml':
			return parseYaml(text);
		case 'xml':
			return parseXml(text);
		default:
			throw new ConversionError('unsupported-input', undefined, { detail: `data engine cannot read ${input.format}` });
	}
}

function serialize(value: unknown, target: DataTarget, options: OptionValues): string {
	switch (target) {
		case 'json':
			return writeJson(value, opt(options, 'indent', '2'));
		case 'yaml':
			return writeYaml(value);
		case 'xml':
			return writeXml(value, { root: opt(options, 'root', 'root'), item: opt(options, 'item', 'item') });
		case 'csv':
			return writeCsv(toTable(value), opt(options, 'delimiter', ','));
	}
}

// ---------------------------------------------------------------------------------------------------------------
// CSV → JSON / YAML / XML, streamed

async function csvStreaming(input: InputFile, target: DataTarget, options: OptionValues, ctx: ConvertContext): Promise<OutputFile[]> {
	const header = opt(options, 'header', true);
	const out = new BlobWriter();
	let count = 0;
	let write: (rows: CsvRow[]) => string;
	let close: () => string;

	if (target === 'json') {
		const unit = indentUnit(opt(options, 'indent', '2'));
		out.write('[');
		write = (rows) => {
			let s = '';
			for (const row of rows) {
				const body = JSON.stringify(row, null, unit);
				s += (count++ ? ',' : '') + (unit ? `\n${unit}${body.replaceAll('\n', `\n${unit}`)}` : body);
			}
			return s;
		};
		close = () => (count && unit ? '\n]\n' : ']\n');
	} else if (target === 'yaml') {
		write = (rows) => {
			count += rows.length;
			let s = '';
			for (const row of rows) s += yamlRow(row);
			return s;
		};
		close = () => (count ? '' : '[]\n');
	} else {
		const root = xmlName(opt(options, 'root', 'root') || 'root');
		const item = opt(options, 'item', 'item') || 'item';
		const builder = xmlBuilder();
		out.write(`<?xml version="1.0" encoding="UTF-8"?>\n<${root}>\n`);
		write = (rows) => {
			count += rows.length;
			return xmlItems(builder, rows, item);
		};
		close = () => `</${root}>\n`;
	}

	await forEachTypedCsvRow(input.blob, header, ctx, (rows) => out.write(write(rows)));
	out.write(close());
	ctx.onProgress(1);
	return [{ path: replaceExtension(input.name, target), type: MIME[target], blob: out.finish(MIME[target]) }];
}

/** Files up to this size are parsed once and kept in memory; larger ones are streamed twice (scan types, then write). */
const IN_MEMORY_CSV = 16 * 1024 * 1024;
const BATCH = 2000;

/**
 * Two passes over the CSV: the first works out each column's type (see `ColumnStats`), the second types and emits
 * rows in batches. Memory stays bounded by one batch plus the output for large files.
 */
async function forEachTypedCsvRow(blob: Blob, header: boolean, ctx: ConvertContext, emit: (rows: CsvRow[]) => void): Promise<void> {
	const stats = new ColumnStats();
	let fields: string[] | null = null;
	const kept: string[][] | null = blob.size <= IN_MEMORY_CSV ? [] : null;
	const takeHeader = (rows: string[][]): string[][] => {
		if (header && fields === null) {
			fields = headerFields(rows[0] ?? []);
			return rows.slice(1);
		}
		return rows;
	};
	await readCsvRows(blob, {
		signal: ctx.signal,
		onProgress: (f) => ctx.onProgress(f * (kept ? 0.6 : 0.4), 'Reading rows'),
		onRows: (raw) => {
			const rows = takeHeader(raw);
			stats.add(rows);
			if (kept) for (const r of rows) kept.push(r);
		}
	});
	const typeRow = rowTyper(fields, stats.types());
	if (kept) {
		for (let i = 0; i < kept.length; i += BATCH) {
			ctx.throwIfAborted();
			emit(kept.slice(i, i + BATCH).map(typeRow));
			ctx.onProgress(0.6 + 0.37 * Math.min(1, (i + BATCH) / kept.length), 'Writing');
		}
		return;
	}
	let skipHeader = header;
	await readCsvRows(blob, {
		signal: ctx.signal,
		onProgress: (f) => ctx.onProgress(0.4 + f * 0.57, 'Writing'),
		onRows: (raw) => {
			const rows = skipHeader ? raw.slice(1) : raw;
			skipHeader = false;
			if (rows.length) emit(rows.map(typeRow));
		}
	});
}

// ---------------------------------------------------------------------------------------------------------------
// XLSX → CSV / JSON (YAML / XML too, via the same values)

async function fromWorkbook(input: InputFile, target: DataTarget, options: OptionValues, ctx: ConvertContext): Promise<OutputFile[]> {
	ctx.onProgress(0.05, 'Reading workbook');
	// SheetJS is the largest library here: loaded only for Excel input.
	const { readWorkbook, rowsToObjects, sheetNames, sheetRows } = await import('./xlsx.ts');
	const bytes = new Uint8Array(await input.blob.arrayBuffer());
	ctx.throwIfAborted();
	const wb = readWorkbook(bytes);
	ctx.onProgress(0.4, 'Reading sheets');
	ctx.throwIfAborted();
	const which: 'first' | 'all' = options['sheets'] === 'all' ? 'all' : 'first';
	const names = sheetNames(wb, which);
	if (names.length === 0) throw new ConversionError('empty-input', 'This workbook has no sheets.');
	const header = opt(options, 'header', true);

	if (target === 'csv') {
		const delimiter = opt(options, 'delimiter', ',');
		const base = splitName(replaceExtension(input.name, '')).base;
		const outputs: OutputFile[] = [];
		names.forEach((name, i) => {
			ctx.throwIfAborted();
			const rows = sheetRows(wb, name, ctx.signal);
			const text = writeCsv({ header: null, rows }, delimiter);
			const path = names.length === 1 ? replaceExtension(input.name, 'csv') : sanitizeFileName(`${base}-${name}.csv`);
			outputs.push(output(path, 'csv', [text], names.length > 1 ? i === 0 : undefined));
			ctx.onProgress(0.4 + (0.6 * (i + 1)) / names.length, `Sheet ${i + 1} of ${names.length}`);
		});
		return outputs;
	}

	const sheetValue = (name: string) => {
		const rows = sheetRows(wb, name, ctx.signal);
		return header ? rowsToObjects(rows) : rows;
	};
	const value = which === 'all' ? Object.fromEntries(names.map((n) => [n, sheetValue(n)])) : sheetValue(names[0]!);
	ctx.onProgress(0.8, 'Writing');
	ctx.throwIfAborted();
	const text = serialize(value, target, options);
	ctx.onProgress(1);
	return [output(replaceExtension(input.name, target), target, [text])];
}
