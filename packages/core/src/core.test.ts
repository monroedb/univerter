import { describe, expect, it } from 'vitest';
import { defineConverter, type Engine } from './converter.ts';
import { ConversionError, toSerializedError } from './errors.ts';
import { detectFormat, formatFromMagic } from './formats.ts';
import { assessMemory, formatBytes } from './memory.ts';
import { NameAllocator, planOutputs, replaceExtension, sanitizeFileName } from './naming.ts';
import { defaultOptions, isFieldVisible, parsePageRange, resolveOptions, type OptionSchema } from './options.ts';
import { Registry, RegistryError } from './registry.ts';

const bytes = (...parts: Array<string | number[]>) =>
	new Uint8Array(parts.flatMap((p) => (typeof p === 'string' ? [...p].map((c) => c.charCodeAt(0)) : p)));

describe('formats', () => {
	it('detects by extension first, then MIME, then magic bytes', () => {
		expect(detectFormat('Report.PDF', '')).toBe('pdf');
		expect(detectFormat('IMG_0001.HEIC', 'application/octet-stream')).toBe('heic');
		expect(detectFormat('notes.markdown', '')).toBe('md');
		expect(detectFormat('data', 'text/csv; charset=utf-8')).toBe('csv');
		expect(detectFormat('pasted', '', bytes([0x89], 'PNG\r\n')) ).toBe('png');
		expect(detectFormat('.env', '')).toBeUndefined();
	});
	it('reads ftyp brands', () => {
		expect(formatFromMagic(bytes([0, 0, 0, 0x18], 'ftypheic'))).toBe('heic');
		expect(formatFromMagic(bytes([0, 0, 0, 0x18], 'ftypavif'))).toBe('avif');
		expect(formatFromMagic(bytes([0, 0, 0, 0x18], 'ftypqt  '))).toBe('mov');
		expect(formatFromMagic(bytes([0, 0, 0, 0x18], 'ftypisom'))).toBe('mp4');
		expect(formatFromMagic(bytes('RIFF', [0, 0, 0, 0], 'WAVE'))).toBe('wav');
		expect(formatFromMagic(bytes('<?xml version="1.0"?><svg xmlns="x">'))).toBe('svg');
	});
});

describe('options', () => {
	const schema: OptionSchema = {
		fields: [
			{ kind: 'select', id: 'format', label: 'Format', default: 'jpg', choices: [{ value: 'jpg', label: 'JPG' }, { value: 'png', label: 'PNG' }] },
			{ kind: 'number', id: 'quality', label: 'Quality', default: 80, min: 1, max: 100, step: 5, visibleWhen: { field: 'format', equals: 'jpg' } },
			{ kind: 'number', id: 'width', label: 'Width', default: 0, min: 1, max: 10000, optional: true },
			{ kind: 'boolean', id: 'strip', label: 'Strip EXIF', default: true },
			{ kind: 'text', id: 'pages', label: 'Pages', default: '', pattern: '\\d+(-\\d+)?' }
		]
	};
	it('fills defaults, clamps, snaps and drops unknown keys', () => {
		const { values, issues } = resolveOptions(schema, { quality: 143, width: '', strip: 'false', bogus: 1, format: 'gif', pages: '2-x' });
		expect(values).toEqual({ format: 'jpg', quality: 100, width: 0, strip: false, pages: '' });
		expect(issues.map((i) => i.field).sort()).toEqual(['format', 'pages', 'quality']);
		expect(resolveOptions(schema, { quality: 42 }).values.quality).toBe(41);
	});
	it('evaluates visibility', () => {
		const v = defaultOptions(schema);
		expect(isFieldVisible(schema.fields[1]!, v)).toBe(true);
		expect(isFieldVisible(schema.fields[1]!, { ...v, format: 'png' })).toBe(false);
	});
	it('parses page ranges', () => {
		expect(parsePageRange('', 3)).toEqual([1, 2, 3]);
		expect(parsePageRange('2-3, 5, 9-', 10)).toEqual([2, 3, 5, 9, 10]);
		expect(parsePageRange('0-2, 50', 4)).toEqual([1, 2]);
	});
});

describe('naming', () => {
	it('keeps base names and swaps extensions', () => {
		expect(replaceExtension('report.final.pdf', 'md')).toBe('report.final.md');
		expect(replaceExtension('folder/sub/photo.HEIC', 'jpg')).toBe('photo.jpg');
		expect(sanitizeFileName('a<b>:c?.txt ')).toBe('a_b__c_.txt');
		expect(sanitizeFileName('CON.txt')).toBe('_CON.txt');
	});
	it('resolves collisions case-insensitively', () => {
		const n = new NameAllocator();
		expect([n.allocate('report.md'), n.allocate('Report.md'), n.allocate('report.md')]).toEqual(['report.md', 'Report (1).md', 'report (2).md']);
		expect([n.allocateFolder('my.notes'), n.allocateFolder('my.notes')]).toEqual(['my.notes', 'my.notes (1)']);
	});
	it('plans single and multi-file outputs', () => {
		const blob = new Blob(['x']);
		const n = new NameAllocator();
		expect(planOutputs('a.pdf', [{ path: 'a.md', type: 'text/markdown', blob }], n).map((p) => p.path)).toEqual(['a.md']);
		const multi = planOutputs('a.pdf', [{ path: 'a.md', type: 'text/markdown', blob }, { path: 'images/f1.png', type: 'image/png', blob }], n);
		expect(multi.map((p) => p.path)).toEqual(['a/a.md', 'a/images/f1.png']);
		expect(planOutputs('../../etc.pdf', [{ path: '../x.md', type: '', blob }], n, 'photos/../2024').map((p) => p.path)).toEqual(['photos/2024/x.md']);
	});
});

describe('registry', () => {
	const engine = async (): Promise<Engine> => ({ convert: async () => [] });
	const spec = (id: string, from: string[], to: string) =>
		defineConverter({ id, label: id, description: id, category: 'images', from: from as never, to: to as never, options: { fields: [] }, engine });
	it('generates one route per source format and finds converters', () => {
		const r = new Registry([spec('image-to-png', ['jpg', 'webp', 'png'], 'png'), spec('pdf-to-md', ['pdf'], 'md')]);
		expect(r.routes().map((x) => x.slug)).toEqual(['jpg-to-png', 'webp-to-png', 'pdf-to-markdown']);
		expect(r.route('pdf-to-markdown')?.title).toBe('PDF to Markdown');
		expect(r.targetsFor('jpg')).toEqual(['png']);
		expect(r.find('pdf', 'md')?.id).toBe('pdf-to-md');
	});
	it('keeps hidden converters out of routes and listings but usable', () => {
		const r = new Registry([spec('image-to-png', ['jpg'], 'png'), { ...spec('dev-copy', ['jpg', 'pdf'], 'txt'), hidden: true }]);
		expect(r.routes().map((x) => x.slug)).toEqual(['jpg-to-png']);
		expect(r.all().map((s) => s.id)).toEqual(['image-to-png']);
		expect(r.get('dev-copy')?.id).toBe('dev-copy');
		expect(r.targetsFor('jpg')).toEqual(['png', 'txt']);
	});
	it('rejects duplicates, bad ids, unknown formats and route clashes', () => {
		const r = new Registry([spec('a-to-b', ['jpg'], 'png')]);
		expect(() => r.register(spec('a-to-b', ['webp'], 'png'))).toThrow(RegistryError);
		expect(() => r.register(spec('Bad_Id', ['webp'], 'png'))).toThrow(/kebab/);
		expect(() => r.register(spec('x', ['nope'], 'png'))).toThrow(/unknown format/);
		expect(() => r.register(spec('other', ['jpg'], 'png'))).toThrow(/already belongs/);
	});
});

describe('errors and memory', () => {
	it('maps thrown values to readable codes', () => {
		expect(toSerializedError(new ConversionError('password-protected')).message).toBe('This file is password-protected.');
		expect(toSerializedError(new DOMException('x', 'AbortError')).code).toBe('cancelled');
		expect(toSerializedError(new RangeError('Array buffer allocation failed')).code).toBe('out-of-memory');
		expect(toSerializedError(undefined)).toEqual({ code: 'internal', message: 'Something went wrong while converting this file.' });
		expect(toSerializedError(new Error('boom')).detail).toBe('boom');
	});
	it('assesses memory and formats sizes', () => {
		const GB = 1024 ** 3;
		expect(assessMemory(1 * GB, 8 * GB)).toBe('ok');
		expect(assessMemory(5 * GB, 8 * GB)).toBe('warn');
		expect(assessMemory(9 * GB, 8 * GB)).toBe('likely-fail');
		expect(assessMemory(4 * GB, 16 * GB, true)).toBe('likely-fail');
		expect([formatBytes(999), formatBytes(1500), formatBytes(23_400_000)]).toEqual(['999 B', '1.5 KB', '23.4 MB']);
	});
});
