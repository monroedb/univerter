/// <reference types="node" />
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ConversionError, detectFormat, isConversionError, Registry, resolveOptions, type FormatId } from '@univerter/core';
import { XMLParser } from 'fast-xml-parser';
import { parse as yamlParse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { ColumnStats, headerFields } from './csv.ts';
import { createDataEngine, type DataTarget } from './engine.ts';
import { lineColumn, yamlRow } from './formats.ts';
import { specs } from './specs.ts';
import { inputFrom, testContext, texts } from './test-helpers.ts';
import { detectEncoding } from './text.ts';
import { toTable, typeScalar } from './values.ts';

const FIXTURES = join(import.meta.dirname, '../../../../fixtures/data');
const pub = (name: string) => readFileSync(join(FIXTURES, 'public', name));
const expected = (name: string) => readFileSync(join(FIXTURES, 'public/expected', name), 'utf8');

function options(target: DataTarget, input: Record<string, unknown> = {}) {
	const spec = specs.find((s) => s.id === `data-to-${target}`)!;
	return resolveOptions(spec.options, input).values;
}

async function convert(name: string, target: DataTarget, opts: Record<string, unknown> = {}, bytes?: Uint8Array | string) {
	const engine = createDataEngine(target);
	const { ctx, progress } = testContext();
	const out = await engine.convert(inputFrom(name, bytes ?? pub(name)), options(target, opts), ctx);
	return { out, files: await texts(out), progress };
}

async function failure(name: string, target: DataTarget, bytes?: Uint8Array | string): Promise<ConversionError> {
	try {
		await convert(name, target, {}, bytes);
	} catch (e) {
		if (isConversionError(e)) return e as ConversionError;
		throw e;
	}
	throw new Error('expected a failure');
}

describe('specs', () => {
	it('register cleanly with lazy loaders and the expected sources', () => {
		const registry = new Registry();
		for (const s of specs) registry.register(s);
		expect(specs.map((s) => s.id)).toEqual(['data-to-json', 'data-to-csv', 'data-to-yaml', 'data-to-xml']);
		expect(specs.find((s) => s.id === 'data-to-json')!.from).toContain('xlsx');
	});
});

describe('golden outputs (fixtures/data/public/expected)', () => {
	const cases: [string, DataTarget, Record<string, unknown>, string][] = [
		['people.csv', 'json', {}, 'people.json'],
		['people.csv', 'yaml', {}, 'people.yaml'],
		['people.csv', 'xml', {}, 'people.xml'],
		['orders-semicolon-bom.csv', 'json', {}, 'orders-semicolon-bom.json'],
		['catalog.json', 'csv', {}, 'catalog.csv'],
		['catalog.json', 'xml', {}, 'catalog.xml'],
		['catalog.json', 'yaml', {}, 'catalog.yaml'],
		['library.xml', 'json', {}, 'library.json'],
		['library.xml', 'csv', {}, 'library.csv'],
		['config.yaml', 'json', {}, 'config.json'],
		['workbook.xlsx', 'json', {}, 'workbook.json'],
		['workbook.xlsx', 'json', { sheets: 'all' }, 'workbook-all.json']
	];
	for (const [src, target, opts, exp] of cases) {
		it(`${src} → ${target}${Object.keys(opts).length ? ` ${JSON.stringify(opts)}` : ''}`, async () => {
			const { out, files } = await convert(src, target, opts);
			expect(out).toHaveLength(1);
			expect(out[0]!.path).toBe(src.replace(/\.\w+$/, `.${target}`));
			expect(files[out[0]!.path]).toBe(expected(exp));
		});
	}

	it('workbook.xlsx → one CSV per sheet with "All sheets"', async () => {
		const { out, files } = await convert('workbook.xlsx', 'csv', { sheets: 'all' });
		expect(out.map((o) => o.path)).toEqual(['workbook-People.csv', 'workbook-Totals.csv', 'workbook-Lookup.csv']);
		expect(out[0]!.primary).toBe(true);
		for (const o of out) expect(files[o.path]).toBe(expected(o.path));
	});

	it('workbook.xlsx → first visible sheet only by default', async () => {
		const { out, files } = await convert('workbook.xlsx', 'csv');
		expect(out.map((o) => o.path)).toEqual(['workbook.csv']);
		expect(files['workbook.csv']).toBe(expected('workbook-People.csv'));
	});
});

describe('CSV reading', () => {
	it('keeps leading-zero IDs as text in every row and types number/boolean columns', async () => {
		const { files } = await convert('people.csv', 'json');
		const rows = JSON.parse(files['people.json']!) as Record<string, unknown>[];
		expect(rows.map((r) => r['id'])).toEqual(['00123', '00456', '1001', '1002']);
		expect(rows.map((r) => r['score'])).toEqual([91.5, 78, 100, 1.5]);
		expect(rows.map((r) => r['active'])).toEqual([true, false, true, true]);
		expect(rows[1]!['notes']).toBe('Line one\nline two');
		expect(rows[0]!['notes']).toBe('Says "hi", often');
	});

	it('detects semicolons, strips a UTF-8 BOM and keeps decimal commas as text', async () => {
		const { files } = await convert('orders-semicolon-bom.csv', 'json');
		const rows = JSON.parse(files['orders-semicolon-bom.json']!) as Record<string, unknown>[];
		expect(Object.keys(rows[0]!)).toEqual(['id', 'product', 'price', 'qty']);
		expect(rows[1]).toEqual({ id: '0008', product: 'Tee; grün', price: '2,10', qty: 10 });
	});

	it.each(['people-utf16le.csv', 'people-utf16le-nobom.csv'])('reads UTF-16 (%s), tab-separated', async (name) => {
		const { out, files } = await convert(name, 'json');
		const rows = JSON.parse(files[out[0]!.path]!) as Record<string, unknown>[];
		expect(rows).toEqual([
			{ id: '00123', name: 'Ana Souza', city: 'São Paulo' },
			{ id: '1001', name: 'Chen Wei', city: '北京' }
		]);
	});

	it('falls back to Windows-1252 for legacy files', async () => {
		const { files } = await convert('legacy-windows1252.csv', 'json');
		expect(JSON.parse(files['legacy-windows1252.json']!)).toEqual([
			{ name: 'René', city: 'Besançon' },
			{ name: 'Zoë', city: 'Köln' }
		]);
	});

	it('gives arrays with "first row is a header" off', async () => {
		const { files } = await convert('people.csv', 'json', { header: false, indent: '0' });
		const rows = JSON.parse(files['people.json']!) as unknown[][];
		expect(rows[0]).toEqual(['id', 'name', 'city', 'score', 'active', 'joined', 'notes']);
		expect(rows).toHaveLength(5);
	});

	it('names blank and duplicate headers', () => {
		expect(headerFields(['a', '', 'a', ' b '])).toEqual(['a', 'column_2', 'a_2', 'b']);
	});

	it('types columns only when every value is lossless', () => {
		const stats = new ColumnStats();
		stats.add([
			['1', '00123', 'true', '1.50', '12345678901234567890', ''],
			['2', '7', 'FALSE', '2', '1', '']
		]);
		expect(stats.types()).toEqual(['number', 'string', 'boolean', 'number', 'string', undefined].slice(0, 5));
	});

	it('handles a CSV larger than the in-memory limit (two streaming passes)', async () => {
		const lines = ['id,value,flag'];
		for (let i = 0; i < 900_000; i++) lines.push(`${String(i).padStart(6, '0')},${i * 0.5},${i % 2 === 0}`);
		lines.push('000x,1,true');
		const csv = lines.join('\n');
		expect(csv.length).toBeGreaterThan(16 * 1024 * 1024);
		const { files, progress } = await convert('big.csv', 'json', { indent: '0' }, csv);
		const rows = JSON.parse(files['big.json']!) as { id: string; value: number; flag: boolean }[];
		expect(rows).toHaveLength(900_001);
		expect(rows[3]).toEqual({ id: '000003', value: 1.5, flag: false });
		expect(progress.at(-1)).toBe(1);
		expect(progress.some((p) => p >= 0.4 && p < 1)).toBe(true); // second (writing) pass reported
	}, 60_000);

	it('rejects an empty file and a file with only blank lines', async () => {
		expect((await failure('e.csv', 'json', '')).code).toBe('empty-input');
		expect((await failure('e.csv', 'json', '\n\n\n')).code).toBe('empty-input');
	});
});

describe('typing and tables', () => {
	it('typeScalar is lossless', () => {
		expect(typeScalar('42')).toBe(42);
		expect(typeScalar('-3.5')).toBe(-3.5);
		for (const s of ['00123', '+1', '1.50', '1e3', '-0', '9007199254740993', '', ' 1', 'NaN']) expect(typeScalar(s)).toBe(s);
		expect(typeScalar('true')).toBe(true);
	});

	it('finds the records inside wrapper objects and flattens nested objects', () => {
		expect(toTable({ data: [{ a: 1, b: { c: 2 } }, { a: 3, d: [1, 2] }] })).toEqual({
			header: ['a', 'b.c', 'd'],
			rows: [
				[1, 2, undefined],
				[3, undefined, [1, 2]]
			]
		});
		expect(toTable([[1, 2], [3]])).toEqual({ header: null, rows: [[1, 2], [3]] });
		expect(toTable({ only: 'one' })).toEqual({ header: ['only'], rows: [['one']] });
	});
});

describe('round trips', () => {
	it('CSV → JSON → CSV gives the same rows', async () => {
		const json = (await convert('people.csv', 'json')).files['people.json']!;
		const back = (await convert('people.json', 'csv', {}, json)).files['people.csv']!;
		const norm = (s: string) => s.replace(/\r\n/g, '\n').replace(/"São Paulo"/, 'São Paulo').replace('1.50', '1.5').trim();
		expect(norm(back)).toBe(norm(pub('people.csv').toString('utf8')));
	});

	it('XML → JSON → XML keeps elements, attributes and text', async () => {
		const json = (await convert('library.xml', 'json')).files['library.json']!;
		const xml = (await convert('library.json', 'xml', {}, json)).files['library.xml']!;
		const parse = (s: string) => new XMLParser({ ignoreAttributes: false, parseTagValue: false, parseAttributeValue: false }).parse(s) as unknown;
		const original = parse(pub('library.xml').toString('utf8')) as Record<string, unknown>;
		delete original['?xml'];
		const again = parse(xml) as Record<string, unknown>;
		delete again['?xml'];
		expect(again).toEqual(original);
	});

	it('YAML → JSON → YAML keeps the data (anchors and merge keys resolved)', async () => {
		const json = (await convert('config.yaml', 'json')).files['config.json']!;
		const yaml = (await convert('config.json', 'yaml', {}, json)).files['config.yaml']!;
		expect(yamlParse(yaml)).toEqual(JSON.parse(json));
		expect((JSON.parse(json) as { jobs: { retries: number }[] }).jobs[0]!.retries).toBe(3);
	});

	it('the fast YAML row writer reads back exactly', () => {
		const tricky = ['', 'yes', 'No', 'on', 'null', '~', '2024-01-01', '1:20', 'a: b', 'x #y', '- dash', 'trailing ', ' lead', 'São', '"q"', "it's", '{a}', '[1]', '@x', '`', '%', 'line\nbreak', 'tab\t', 'Ω', 'a-b'];
		const rows = tricky.map((s, i) => ({ [s || 'empty']: s, n: i, b: i % 2 === 0, z: null, list: [s, i] }));
		const text = rows.map((r) => yamlRow(r)).join('') + yamlRow(['a', 1, null, 'yes']);
		expect(yamlParse(text)).toEqual([...rows, ['a', 1, null, 'yes']]);
		expect(yamlParse(text, { version: '1.1' })).toEqual([...rows, ['a', 1, null, 'yes']]);
	});
});

describe('errors', () => {
	it.each([
		['invalid.json', 4],
		['invalid.yaml', 5],
		['invalid.xml', 4]
	])('%s → a readable syntax error with line %i', async (name, line) => {
		const e = await failure(name, 'csv');
		expect(e.code).toBe('corrupt-input');
		expect(e.message).toMatch(new RegExp(`syntax error on line ${line}\\.$`));
		expect(e.detail).toMatch(new RegExp(`^Line ${line}, column \\d+: `));
	});

	it('empty JSON/YAML/XML are reported as empty', async () => {
		for (const name of ['a.json', 'a.yaml', 'a.xml']) expect((await failure(name, 'csv', '   \n')).code).toBe('empty-input');
	});

	it('a non-ZIP .xlsx and a damaged one are explained', async () => {
		expect((await failure('a.xlsx', 'json', 'a,b\n1,2\n')).code).toBe('unsupported-input');
		const broken = new Uint8Array(pub('workbook.xlsx')).slice(0, 2000);
		expect((await failure('a.xlsx', 'json', broken)).code).toBe('corrupt-input');
	});

	it('lineColumn counts from 1', () => {
		expect(lineColumn('ab\ncd', 4)).toEqual({ line: 2, column: 2 });
	});
});

describe('cancel', () => {
	it('stops before starting when already aborted', async () => {
		const ac = new AbortController();
		ac.abort();
		const { ctx } = testContext(ac.signal);
		await expect(createDataEngine('json').convert(inputFrom('people.csv', pub('people.csv')), options('json'), ctx)).rejects.toMatchObject({ code: 'cancelled' });
	});

	it('stops a streaming CSV conversion mid-way', async () => {
		const csv = 'a,b\n' + Array.from({ length: 400_000 }, (_, i) => `${i},x${i}`).join('\n');
		const ac = new AbortController();
		const { ctx } = testContext(ac.signal);
		const onProgress = ctx.onProgress;
		const watched = { ...ctx, onProgress: (p: number, l?: string) => (onProgress(p, l), p > 0.2 && ac.abort()) };
		await expect(createDataEngine('yaml').convert(inputFrom('a.csv', csv), options('yaml'), watched)).rejects.toMatchObject({ code: 'cancelled' });
	});
});

describe('encoding detection', () => {
	it('recognises BOMs and BOM-less UTF-16', () => {
		expect(detectEncoding(new Uint8Array([0xef, 0xbb, 0xbf, 0x61]))).toBe('utf-8');
		expect(detectEncoding(new Uint8Array([0xff, 0xfe, 0x61, 0]))).toBe('utf-16le');
		expect(detectEncoding(new Uint8Array([0xfe, 0xff, 0, 0x61]))).toBe('utf-16be');
		expect(detectEncoding(new Uint8Array([0, 0x61, 0, 0x62, 0, 0x63, 0, 0x0a]))).toBe('utf-16be');
		expect(detectEncoding(new Uint8Array([0x63, 0x61, 0x66, 0xe9]), true)).toBe('windows-1252');
		expect(detectEncoding(new Uint8Array([0x63, 0xe9, 0x66, 0x61]))).toBe('windows-1252');
		// A UTF-8 sequence cut off by the sniff window is still UTF-8.
		expect(detectEncoding(new Uint8Array([0x61, 0xc3]))).toBe('utf-8');
	});
});

// Your own files: drop them in fixtures/data/local/ (gitignored). Every file is converted to every target its
// format supports; the test only checks that it either converts or fails with a readable error.
describe('local fixtures (fixtures/data/local)', () => {
	const dir = join(FIXTURES, 'local');
	const files = existsSync(dir) ? readdirSync(dir).filter((f) => !f.startsWith('.')) : [];
	it.skipIf(files.length > 0)('none present (skipped)', () => {});
	for (const file of files) {
		const format = detectFormat(file, '') as FormatId | undefined;
		const targets = specs.filter((s) => format && s.from.includes(format)).map((s) => s.to as DataTarget);
		for (const target of targets) {
			it(`${file} → ${target}`, async () => {
				try {
					const { out } = await convert(file, target, { sheets: 'all' }, readFileSync(join(dir, file)));
					expect(out.length).toBeGreaterThan(0);
					for (const o of out) expect(o.blob.size).toBeGreaterThan(0);
				} catch (e) {
					expect(isConversionError(e) && (e as ConversionError).code !== 'internal').toBe(true);
				}
			}, 120_000);
		}
	}
});
