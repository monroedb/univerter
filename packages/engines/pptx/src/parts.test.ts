/** Small pieces: OMML linearisation, auto-numbering, reading order, symbol fonts, metafile text, the XML reader. */
import { describe, expect, it } from 'vitest';
import { unifyQuotes } from '@univerter/engine-pdf-md/shared';
import { autoMarker, lineOf, paraBlocks, readingOrder, runsOn } from './build.ts';
import { garbageShare } from './convert.ts';
import { mapRunText } from './chars.ts';
import { decodeDib } from './metafile.ts';
import { linearMath } from './omml.ts';
import { resolvePart } from './package.ts';
import { parseXml } from './xml.ts';

const M = 'xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"';
const math = (inner: string) => linearMath(parseXml(`<m:oMath ${M}>${inner}</m:oMath>`)!);
const r = (t: string) => `<m:r><m:t>${t}</m:t></m:r>`;

describe('OMML → linear text', () => {
	it('scripts, spaced operators, math italic letters as plain letters', () => {
		expect(math(`<m:sSup><m:e>${r('𝜎')}</m:e><m:sup>${r('2')}</m:sup></m:sSup>${r('=0.04')}`)).toEqual({ md: 'σ<sup>2</sup> = 0.04', txt: 'σ^2 = 0.04' });
		expect(math(`<m:sSub><m:e>${r('R')}</m:e><m:sub>${r('t-1')}</m:sub></m:sSub>`)).toEqual({ md: 'R<sub>t-1</sub>', txt: 'R_(t-1)' });
	});
	it('fractions are bracketed only when compound', () => {
		expect(math(`<m:f><m:num>${r('a')}</m:num><m:den>${r('b')}</m:den></m:f>`).txt).toBe('a / b');
		expect(math(`<m:f><m:num>${r('a+b')}</m:num><m:den>${r('2')}</m:den></m:f>`).txt).toBe('(a+b) / 2');
	});
	it('radicals, delimiters, n-ary operators, functions, matrices', () => {
		expect(math(`<m:rad><m:deg>${r('3')}</m:deg><m:e>${r('x+1')}</m:e></m:rad>`).md).toBe('<sup>3</sup>√(x + 1)');
		expect(math(`<m:d><m:dPr><m:begChr m:val="["/><m:endChr m:val="]"/></m:dPr><m:e>${r('x')}</m:e></m:d>`).txt).toBe('[x]');
		expect(math(`<m:nary><m:naryPr><m:chr m:val="∑"/></m:naryPr><m:sub>${r('i')}</m:sub><m:sup/><m:e>${r('x')}</m:e></m:nary>`).md).toBe('∑<sub>i</sub> x');
		expect(math(`<m:func><m:fName>${r('ln')}</m:fName><m:e>${r('x')}</m:e></m:func>`).txt).toBe('ln x');
		expect(math(`<m:m><m:mr><m:e>${r('1')}</m:e><m:e>${r('2')}</m:e></m:mr><m:mr><m:e>${r('3')}</m:e><m:e>${r('4')}</m:e></m:mr></m:m>`).txt).toBe('[1, 2; 3, 4]');
	});
	it('Markdown characters in math are escaped', () => expect(math(r('a*b_c')).md).toBe('a\\*b\\_c'));
});

describe('lists and order', () => {
	it('auto-number markers', () => {
		expect(autoMarker('arabicPeriod', 3)).toBe('3.');
		expect(autoMarker('arabicParenR', 2)).toBe('2)');
		expect(autoMarker('alphaLcParenBoth', 28)).toBe('(ab)');
		expect(autoMarker('romanUcPeriod', 14)).toBe('XIV.');
	});
	it('XY cuts: bands top to bottom, columns left to right, the widest gap first', () => {
		const b = (x0: number, y0: number, x1: number, y1: number, z: number) => ({ box: { x0, y0, x1, y1 }, z });
		const title = b(0, 0, 900, 50, 0);
		const right = b(500, 100, 900, 400, 1);
		const left = b(0, 100, 400, 400, 2);
		expect(readingOrder([right, title, left])).toEqual([title, left, right]);
		// a column of two boxes next to one tall box: the column first
		const a = b(0, 100, 200, 150, 0);
		const c = b(0, 150, 200, 200, 1);
		const tall = b(400, 100, 700, 150, 2);
		expect(readingOrder([a, tall, c])).toEqual([a, c, tall]);
	});
});

describe('symbol fonts', () => {
	it('PUA codes through the sym font, ASCII through a Symbol Latin font, unknown glyphs dropped', () => {
		expect(mapRunText('', 'Calibri', 'Symbol')).toBe('σ');
		expect(mapRunText('b', 'Symbol')).toBe('β');
		expect(mapRunText('x', 'Euclid Symbol')).toBe('x');
		expect(mapRunText('', 'Calibri', 'Wingdings')).toBe('✓');
		expect(mapRunText('ab', 'Calibri', 'Wingdings 3')).toBe('ab');
		expect(mapRunText('', 'Calibri')).toBe('');
	});
});

describe('containers', () => {
	it('relationship targets resolve against their part', () => {
		expect(resolvePart('ppt/slides/slide1.xml', '../media/image1.png')).toBe('ppt/media/image1.png');
		expect(resolvePart('ppt/presentation.xml', 'slides/slide2.xml')).toBe('ppt/slides/slide2.xml');
		expect(resolvePart('ppt/slides/slide1.xml', '/ppt/media/a.png')).toBe('ppt/media/a.png');
	});
	it('XML keeps order and spaces, decodes entities', () => {
		const x = parseXml('<a:p><a:r><a:t> a &amp; &#963; </a:t></a:r><a:br/><a:r><a:t>b</a:t></a:r></a:p>')!;
		expect(x.c.map((c) => c.n)).toEqual(['a:r', 'a:br', 'a:r']);
		expect(x.c[0]!.c[0]!.c[0]!.t).toBe(' a & σ ');
	});
	it('a bottom-up 24-bit DIB decodes top-down', () => {
		const dib = new Uint8Array(40 + 8);
		const dv = new DataView(dib.buffer);
		dv.setUint32(0, 40, true);
		dv.setInt32(4, 2, true);
		dv.setInt32(8, 1, true);
		dv.setUint16(12, 1, true);
		dv.setUint16(14, 24, true);
		dib.set([0, 0, 255, 255, 0, 0], 40); // red, blue (BGR)
		expect([...decodeDib(dib)!.dib!.rgba]).toEqual([255, 0, 0, 255, 0, 0, 255, 255]);
	});
});

describe('round 3 rules', () => {
	it('runsOn: an open bracket, a word a sentence cannot end on, a lower-case next line; never into a bullet or a URL', () => {
		expect(runsOn('the bakery open early (Monday', 'Through Friday) each week.', false)).toBe(true);
		expect(runsOn('the result of this policy is', 'Unemployment', false)).toBe(true);
		expect(runsOn('prices rise over', 'time and again', false)).toBe(true);
		expect(runsOn('This sentence ends.', 'and this starts', false)).toBe(false);
		expect(runsOn('For option A', 'Option A is cheaper', false)).toBe(false);
		expect(runsOn('length of a side', 'x_1 the length', false)).toBe(false);
		expect(runsOn('tips are shared in the', 'next week', true)).toBe(false);
		expect(runsOn('read more about it in the', 'https://example.com/x', false)).toBe(false);
		expect(runsOn('Example', 'suppose that', false)).toBe(false);
	});
	it('garbageShare: cells that are mostly symbols, or not words or numbers', () => {
		expect(garbageShare(['Year', '0.15', '-0.045', '$1,000', '(4%)', 'S&P/TSX'])).toBe(0);
		expect(garbageShare(['PIR\\*— ERY]x', '[R)—', 'Year'])).toBeCloseTo(2 / 3);
	});
	it('lineOf: pieces that end up alike are one span again, so quote marks keep their context', () => {
		const st = { b: false, i: false, u: false, sz: 18, baseline: 0, font: 'Calibri' };
		const run = (text: string, o: Partial<typeof st> = {}) => ({ kind: 'text' as const, text, style: { ...st, ...o } });
		const quoted = lineOf([run('Tickets known as "passes"—which open the gate.')], 1, 'space')!;
		expect(quoted.spans).toHaveLength(1);
		expect(quoted.spans.map((sp) => unifyQuotes(sp.text, true)).join('')).toBe('Tickets known as “passes”—which open the gate.');
		// punctuation keeps its emphasis unless a letter or digit touches it from the other side
		const cases: Array<[ReturnType<typeof run>[], Array<[string, boolean]>]> = [
			[[run('Terminology:', { b: true }), run(' coupon')], [['Terminology:', true], [' coupon', false]]],
			[[run('Step:', { b: true }), run('2 more')], [['Step', true], [':2 more', false]]],
			[[run('Why?', { b: true })], [['Why?', true]]],
			[[run('x '), run('"Quoted"', { b: true }), run(' y')], [['x ', false], ['"Quoted"', true], [' y', false]]]
		];
		for (const [runs, want] of cases) expect(lineOf(runs, 1, 'space')!.spans.map((sp) => [sp.text, sp.font.bold])).toEqual(want);
		// emphasis still stops at the word: plain, italic, plain
		const mixed = lineOf([run('Fixed cost—', { i: true }), run('a cost that stays the same.')], 1, 'space')!;
		expect(mixed.spans.map((sp) => [sp.text, sp.font.italic])).toEqual([['Fixed cost', true], ['—a cost that stays the same.', false]]);
	});
	it('runsOn: after a calculation a lower-case start alone does not continue it; an open bracket still does', () => {
		expect(runsOn('so the total = 4 + 6 = 10 boxes', 'check the other shelf next', false)).toBe(false);
		expect(runsOn('the cost = 5 dollars (or about', 'six euros) each', false)).toBe(true);
	});
	it('a sentence broken over three padded lines is joined in full', () => {
		const st = { b: false, i: false, u: false, sz: 18, baseline: 0, font: 'Calibri' };
		const para = (text: string) => ({ runs: [{ kind: 'text' as const, text, style: st }], lvl: 0, bullet: { kind: 'none' as const } });
		const blocks = paraBlocks([para(' Owners will end up paying higher '), para('  fees , or move away ( or sell '), para('  their homes ) ')], 1);
		expect(blocks).toHaveLength(1);
		const text = blocks.flatMap((b) => ('lines' in b ? b.lines.flatMap((l) => l.spans.map((sp) => sp.text)) : [])).join('');
		expect(text.replace(/\s+/g, ' ').trim()).toBe('Owners will end up paying higher fees , or move away ( or sell their homes )');
	});
});
