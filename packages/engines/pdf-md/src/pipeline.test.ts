import { describe, expect, it } from 'vitest';
import { joinLines } from './markdown.ts';
import { convertPages } from './pipeline.ts';
import { mapItemText } from './text.ts';
import { fontInfoFromName } from './extract.ts';
import { item, page } from './test-helpers.ts';
import type { RenderOptions } from './types.ts';

const MD: RenderOptions = { target: 'md', flavor: 'gfm', pageBreaks: 'none' };
const md = (pages: Parameters<typeof convertPages>[0], o: Partial<RenderOptions> = {}) => convertPages(pages, { ...MD, ...o }).text;

describe('symbol fonts', () => {
	it('maps Symbol / OpenSymbol private-use glyphs to real Unicode and leaves no PUA', () => {
		const sym = fontInfoFromName('NAAAAA+OpenSymbol');
		expect(mapItemText('', sym)).toBe('σ');
		expect(mapItemText('', sym)).toBe('=');
		expect(mapItemText('', sym)).toBe('×');
		expect(mapItemText('', sym)).toBe('−');
		expect(mapItemText('', fontInfoFromName('SymbolMT'))).toBe('∑');
		expect(mapItemText('', sym)).toBe('•'); // OpenSymbol bullet
		expect(mapItemText('', fontInfoFromName('Wingdings-Regular'))).toBe('•');
		expect(mapItemText('xy', fontInfoFromName('Calibri'))).toBe('xy');
	});
	it('normalises ligatures and math italic letters', () => {
		expect(mapItemText('ﬁnance', fontInfoFromName('Times'))).toBe('finance');
		expect(mapItemText('𝐹𝑉', fontInfoFromName('CambriaMath'))).toBe('FV');
	});
});

describe('paragraphs', () => {
	it('merges soft-wrapped lines and joins hyphenated breaks but keeps real compounds', () => {
		expect(joinLines(['an exam-', 'ple of text'])).toBe('an example of text');
		expect(joinLines(['a well-', 'known problem'])).toBe('a well-known problem');
		expect(joinLines(['the high-', 'est value'])).toBe('the highest value');
		const out = md([page(1, [item('This paragraph wraps over', 72, 100), item('two lines of text.', 72, 114)])]);
		expect(out).toBe('This paragraph wraps over two lines of text.\n');
	});
	it('splits paragraphs at a vertical gap', () => {
		const out = md([page(1, [item('First paragraph.', 72, 100), item('Second paragraph.', 72, 130)])]);
		expect(out).toBe('First paragraph.\n\nSecond paragraph.\n');
	});
	it('escapes Markdown syntax in text', () => {
		const out = md([page(1, [item('a*b_c', 72, 100), item('# not a heading', 72, 140)])]);
		expect(out).toContain('a\\*b\\_c');
		expect(out).toContain('\\# not a heading');
	});
});

describe('superscripts', () => {
	it('emits <sup> for a smaller raised run that starts where the previous one ends', () => {
		const out = md([page(1, [item('FV = 1000(1.04)', 72, 100, { size: 18, w: 120 }), item('2', 192.5, 94.3, { size: 12, w: 6 }), item(' = 1081.60', 199, 100, { size: 18, w: 80 })])]);
		expect(out).toBe('FV = 1000(1.04)<sup>2</sup> = 1081.60\n');
	});
	it('does not treat a fraction numerator after "=" as a superscript', () => {
		const out = md([page(1, [item('Avg =', 72, 100, { size: 18, w: 50 }), item('S', 125, 94, { size: 12, w: 8 })])]);
		expect(out).not.toContain('<sup>');
	});
});

describe('lists', () => {
	it('detects bullet glyphs, nesting from indentation, and keeps typed numbering as text', () => {
		const out = md([
			page(1, [
				item('•', 72, 100, { w: 5 }),
				item('Top level', 86, 100),
				item('–', 100, 116, { w: 6 }),
				item('Nested item', 114, 116),
				item('•', 72, 132, { w: 5 }),
				item('1- Avoid bankruptcy', 86, 132),
				item('2) Minimise costs', 72, 160)
			])
		]);
		expect(out).toBe('- Top level\n  - Nested item\n- 1- Avoid bankruptcy\n- 2\\) Minimise costs\n');
		expect(out).not.toMatch(/^- - /m);
	});
	it('numbers ordered lists whose markers are separate runs', () => {
		const out = md([page(1, [item('1.', 72, 100, { w: 8 }), item('Agree the scope', 86, 100), item('2.', 72, 116, { w: 8 }), item('Draft the plan', 86, 116)])]);
		expect(out).toBe('1. Agree the scope\n2. Draft the plan\n');
	});
});

describe('reading order', () => {
	it('reads short row-aligned fragments row by row (a table, not two columns)', () => {
		const out = md([page(1, [item('Sunny', 72, 100), item('0.6', 320, 100), item('Cloudy', 72, 120), item('0.3', 320, 120)])]);
		expect(out.indexOf('Sunny')).toBeLessThan(out.indexOf('0.6'));
		expect(out.indexOf('0.6')).toBeLessThan(out.indexOf('Cloudy'));
	});
	it('reads two columns left then right even when the right column comes first in the stream', () => {
		const right = [item('Right one: prose in a column is longer', 320, 100, { size: 9 }), item('than the cells of a table would be.', 320, 140, { size: 9 })];
		const left = [item('Left one: the first column comes first', 72, 100, { size: 9 }), item('Left two: and it continues down here.', 72, 140, { size: 9 })];
		const out = md([page(1, [item('Title of the page', 72, 60, { size: 20 }), ...right, ...left])]);
		expect(out.indexOf('Left one')).toBeLessThan(out.indexOf('Right one'));
		expect(out.indexOf('Left two')).toBeLessThan(out.indexOf('Right one'));
	});
});

describe('headers, footers and page numbers', () => {
	it('drops text repeated at the same place on every page and page numbers', () => {
		const pages = [1, 2, 3].map((n) => page(n, [item('Quarterly Review', 72, 40, { size: 9 }), item(`Body text on page ${n}.`, 72, 300), item(`Page ${n} of 3`, 280, 760, { size: 9 })]));
		const out = md(pages);
		expect(out).not.toContain('Quarterly Review');
		expect(out).not.toMatch(/Page \d of 3/);
		expect(out).toContain('Body text on page 2.');
	});
	it('adds page-break rules when asked', () => {
		const out = md([page(1, [item('One.', 72, 300)]), page(2, [item('Two.', 72, 300)])], { pageBreaks: 'hr' });
		expect(out).toBe('One.\n\n---\n\nTwo.\n');
	});
	it('notes pages without a text layer (a picture), and skips blank pages', () => {
		expect(md([{ ...page(1, []), images: [{ x0: 0, y0: 0, x1: 612, y1: 792 }] }])).toBe('*[Page 1 has no text. Turn on OCR to read it.]*\n');
		expect(md([page(1, [item('One.', 72, 300)]), page(2, [])])).toBe('One.\n');
	});
});

describe('slide decks', () => {
	const slide = (n: number, title: string, size: number, body: string[]) =>
		page(n, [item(title, 94, 120, { size }), ...body.map((b, i) => item(b, 94, 170 + i * 36, { size: 20 })), item(String(n), 870, 527, { size: 10.5 })], { width: 960, height: 540 });
	it('emits the deck title as # once, every slide title as ##, and strips slide numbers', () => {
		const pages = [
			page(1, [item('Week 1 – Basics', 200, 250, { size: 40 }), item('Handout', 200, 300, { size: 24 })], { width: 960, height: 540 }),
			slide(2, 'What is Baking?', 48, ['Three stages of a loaf.']),
			slide(3, 'Oven Heat', 28, ['Heat moves through the loaf.', 'Some more body text.']),
			slide(4, 'The Proofing Principle', 48, ['Dough should double before baking.'])
		];
		const out = md(pages);
		expect(out.match(/^# /gm)?.length).toBe(1);
		expect(out).toContain('# Week 1 – Basics');
		expect(out).toContain('## What is Baking?');
		expect(out).toContain('## Oven Heat');
		expect(out).toContain('## The Proofing Principle');
		expect(out).not.toMatch(/^\d+$/m);
		expect(out).not.toMatch(/^###/m);
	});
});

describe('plain text', () => {
	it('renders the same structure without Markdown syntax', () => {
		const out = convertPages([page(1, [item('Heading Text', 72, 60, { size: 22 }), item('•', 72, 100, { w: 5 }), item('a*b item', 86, 100), item('x', 150, 94, { size: 8, w: 4 })])], { ...MD, target: 'txt' }).text;
		expect(out).toContain('Heading Text\n');
		expect(out).toContain('- a*b item');
		expect(out).not.toContain('#');
	});
});

describe('iteration 2: spacing and list consistency', () => {
	it('tidies typed spaces before punctuation and inside brackets, but not in numbers', async () => {
		const { tidySpacing } = await import('./markdown.ts');
		expect(tidySpacing('What is Baking ?')).toBe('What is Baking?');
		expect(tidySpacing('Three Stages of a Loaf :')).toBe('Three Stages of a Loaf:');
		expect(tidySpacing('the second rise ( Bowl and Tea Towel )')).toBe('the second rise (Bowl and Tea Towel)');
		expect(tidySpacing('dough( bread flour) ,water')).toBe('dough( bread flour), water');
		// numbers and ratios keep their spaces: ".25", "3 : 1", "x = .0675"
		expect(tidySpacing('E(Y) = .25(.13) + .5(.07) = .0675')).toBe('E(Y) = .25(.13) + .5(.07) = .0675');
		expect(tidySpacing('a ratio of 3 : 1')).toBe('a ratio of 3 : 1');
	});
	it('treats sibling lines with the same typed numbering as one list, even when the number is its own run', () => {
		const p = page(1, [
			item('Three baking Principles :', 94, 100, { size: 20 }),
			item('1- The Proofing Principle : How long should dough rest?', 86, 140, { size: 20 }),
			item('2-', 86, 180, { size: 20, w: 16 }),
			item(' ', 102, 180, { size: 20, w: 4 }),
			item('The Shaping Principle : How will the baker shape the loaf?', 107, 180, { size: 18 }),
			item('3- Oven Temperature Control : How hot should the oven be?', 86, 220, { size: 18 })
		]);
		const out = md([p]);
		const listed = out.split('\n').filter((l) => /^- [123]- /.test(l));
		expect(listed).toHaveLength(3);
		expect(out).not.toMatch(/^2- /m);
	});
});
