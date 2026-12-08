/**
 * PowerPoint engine, Node: the made-up decks against their exact expected files (every option variant), errors,
 * and the invariants the scorer cannot see (no private-use characters, σ² never "σ2", OCR never changes real text).
 * `UPDATE_EXPECTED=1` rewrites the expected files (then check them by eye). Your own decks are used only
 * when present (fixtures/pptx/local/, gitignored).
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { nodeOcr } from '../../pdf-md/src/ocr-node.ts';
import { convertPptx, type ConvertPptxOptions } from './convert.ts';
import { nodeDecoder } from './decode-node.ts';
import { PASSWORD_MESSAGE, PPT_MESSAGE } from './messages.ts';
import { pptToMd, pptxToMd, pptxToTxt } from './specs.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const PUB = join(ROOT, 'fixtures/pptx/public');
const LOCAL = join(ROOT, 'fixtures/pptx/local');
const bytes = (p: string) => new Uint8Array(readFileSync(p));

async function convert(name: string, o: Partial<ConvertPptxOptions> = {}) {
	const warnings: string[] = [];
	const suggestions: string[] = [];
	const labels: string[] = [];
	const r = await convertPptx(bytes(join(PUB, name)), {
		target: 'md',
		ocr: 'off',
		ocrEngine: nodeOcr,
		decodeImage: nodeDecoder,
		onWarn: (m) => warnings.push(m),
		onSuggest: (s) => suggestions.push(`${s.message} [${s.actionLabel}]`),
		onProgress: (_f, l) => void (l && labels.at(-1) !== l && labels.push(l)),
		...o
	});
	return { ...r, warnings, suggestions, labels };
}

/** Compare with the expected file (written when missing or with UPDATE_EXPECTED=1). */
function expectFile(text: string, file: string) {
	const p = join(PUB, file);
	if (process.env.UPDATE_EXPECTED || !existsSync(p)) writeFileSync(p, text);
	expect(text).toBe(readFileSync(p, 'utf8'));
}

const CASES: Array<[string, string, Partial<ConvertPptxOptions>]> = [
	['titles-lists.pptx', 'titles-lists.expected.md', {}],
	['titles-lists.pptx', 'titles-lists.expected.txt', { target: 'txt' }],
	['table-merged.pptx', 'table-merged.expected.md', {}],
	['table-merged.pptx', 'table-merged.commonmark.md', { flavor: 'commonmark' }],
	['images.pptx', 'images.expected.md', {}],
	['images.pptx', 'images.images.md', { images: true }],
	['notes.pptx', 'notes.expected.md', {}],
	['notes.pptx', 'notes.no-notes.md', { notes: false }],
	['notes.pptx', 'notes.expected.txt', { target: 'txt' }],
	['symbols.pptx', 'symbols.expected.md', {}],
	['symbols.pptx', 'symbols.expected.txt', { target: 'txt' }],
	['equations.pptx', 'equations.expected.md', {}],
	['equations.pptx', 'equations.images.md', { images: true }],
	['equations.pptx', 'equations.expected.txt', { target: 'txt' }],
	['emphasis-structure.pptx', 'emphasis-structure.expected.md', {}],
	['emphasis-structure.pptx', 'emphasis-structure.expected.txt', { target: 'txt' }],
	['picture-text.pptx', 'picture-text.off.md', { ocr: 'off' }],
	['picture-text.pptx', 'picture-text.expected.md', { ocr: 'ask' }],
	['picture-text.pptx', 'picture-text.ocr.md', { ocr: 'always' }],
	['french.pptx', 'french.expected.md', {}],
	['chart-hidden-footer.pptx', 'chart-hidden-footer.expected.md', {}],
	['side-by-side.pptx', 'side-by-side.expected.md', {}]
];

describe('made-up decks: exact output', () => {
	for (const [deck, file, o] of CASES) it(`${deck} → ${file}`, async () => expectFile((await convert(deck, o)).text, file));
});

describe('conventions', () => {
	it('D14: # once for the deck title, ## per slide title, ### only for a real subtitle', async () => {
		const t = (await convert('titles-lists.pptx')).text;
		expect(t.match(/^# /gm)).toHaveLength(1);
		expect(t.match(/^## /gm)).toHaveLength(4);
		expect(t.match(/^### /gm)).toEqual(['### ']);
		// the title slide's subtitle is not a heading
		expect(t).toMatch(/^# Garden Planning Basics\n\n\*\*Textbook: Chapters 1, 2\*\*\n\nWeek 1\n\nMade-up talk\n/);
	});

	it('bullet levels, auto-numbering (restart and startAt), typed bullets, hard line breaks', async () => {
		const t = (await convert('titles-lists.pptx')).text;
		expect(t).toContain('- Bonds pay coupons\n  - Fixed coupon bonds\n    - Paid twice a year');
		expect(t).toContain('1. Find the cash flows\n2. Pick a discount rate\n   - a) Use the market rate');
		expect(t).toContain('4. Check the answer');
		expect(t).toContain('- A typed dash reads as a bullet');
		expect(t).toContain('- First line\\\n  second line after a break');
	});

	it('σ² is never "σ2"; Symbol and Wingdings map to real characters; no private-use characters', async () => {
		for (const target of ['md', 'txt'] as const) {
			const t = (await convert('symbols.pptx', { target })).text;
			expect(t).not.toMatch(/σ2/);
			expect(t).not.toMatch(/[-]/u);
			expect(t).toContain(target === 'md' ? 'σ<sup>2</sup> = 0.04' : 'σ^2 = 0.04');
			expect(t).toContain('β');
			expect(t).toContain('✓');
		}
	});

	it('an OLE equation preview (WMF) is read as text through the PDF engine', async () => {
		const r = await convert('symbols.pptx');
		expect(r.report.metafileText).toBe(1);
		expect(r.text.trimEnd().split('\n').at(-1)).toBe('σ<sup>2</sup> = 0.04');
	});

	it('OLE equations: Equation Editor WMF and MathType EMF read as text; an unreadable one is *[Equation]*, never silence', async () => {
		const r = await convert('equations.pptx');
		expect(r.text).toContain('σ<sup>2</sup> = 0.04');
		expect(r.text).toContain('σ<sup>2</sup> = a / b + _x<sub>i</sub>_');
		expect(r.text).toContain('## An Equation Without Readable Text\n\n*[Equation]*');
		expect(r.report.equations).toEqual({ text: 6, image: 0, placeholder: 2, mtef: 2 });
		expect(r.report.ole).toEqual({ 'Equation.3': 4, 'Equation.DSMT4': 4 });
		expect(r.report.metafiles).toEqual({ wmf: 6, emf: 2 });
	});

	it('MTEF from "Equation Native" (v3 in regular sectors, v5 in the mini stream) gives the exact structure', async () => {
		const t = (await convert('equations.pptx')).text;
		expect(t).toContain('## Read from Equation Native (MTEF 3)\n\nσ<sup>2</sup> = (a+b) / c + x<sub>i</sub> + √y');
		expect(t).toContain('## Read from Equation Native (MTEF 5)\n\nP<sub>0</sub> = 1 / r');
	});

	it('confidence: unparseable MTEF and a preview that scatters its glyphs give *[Equation]*, never fragments', async () => {
		const t = (await convert('equations.pptx')).text;
		expect(t).toContain('## Unparseable MTEF, Scattered Preview\n\n*[Equation]*');
		expect(t).not.toMatch(/^x ?= ?y$/m);
	});

	it('metafile text is decoded in its font\'s code page (Greek: windows-1253), never as Latin-1', async () => {
		const t = (await convert('equations.pptx')).text;
		expect(t).toContain('## Greek Code Page Previews\n\n%ΔQ\n\nσ = 0.2');
		expect(t).not.toMatch(/[ÄóÓ]/);
	});

	it('emphasis covers words only; whole-paragraph shifts are not scripts; scripts never nest', async () => {
		const t = (await convert('emphasis-structure.pptx')).text;
		expect(t).toContain('- Recall that A = P/(1 + g)<sup>n</sup>');
		expect(t).toContain('- 2.7 = 3 → next step');
		expect(t).toContain('- A<sub>0</sub>(1+_k_) _or in every case_');
		expect(t).toContain('- **Terminology:** coupon, face value');
		expect(t).toContain('## Emphasis on Words Only:');
		expect(t).toContain('\nA whole paragraph shifted down is not a subscript\n');
		expect(t).toContain('- Sharpe ratio: (R<sub>i</sub>−R<sub>f</sub>) / σ<sub>i</sub>');
		expect(t).not.toMatch(/<sub>[^<]*<sub>/);
	});

	it('structure: a typed series keeps one depth; a short total row joins its table; the deck title is its first line', async () => {
		const t = (await convert('emphasis-structure.pptx')).text;
		expect(t).toMatch(/^# Week 3 – Soil\n\n\*\*Textbook: Chapters 6, 7\*\*\n/);
		expect(t).toContain('- 1\\) Match the rate to the period\n  - Annual periods need an annual rate\n  - Monthly periods need a monthly rate\n- 2\\) Convert an APR before using it');
		expect(t).toContain('| % of time | 76.9% | 23.1% | 100% |\n| Cumulative % | 76.9% | 100% |  |');
	});

	it('Include images: an unreadable equation is drawn from its preview as SVG (images/equation-N.svg)', async () => {
		const r = await convert('equations.pptx', { images: true });
		expect(r.report.equations).toEqual({ text: 6, image: 2, placeholder: 0, mtef: 2 });
		expect(r.images.map((i) => [i.path, i.type])).toEqual([
			['images/equation-1.svg', 'image/svg+xml'],
			['images/equation-2.svg', 'image/svg+xml']
		]);
		const svg = new TextDecoder().decode(r.images[0]!.bytes);
		expect(svg).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="600" height="200"/);
		expect(svg).toContain('<polyline points="50,100 550,100" fill="none" stroke="#202020"');
		expect(r.text).toContain('![Equation 1](images/equation-1.svg)');
	});

	it('hidden slides are left out with a note; footer, date and slide number are dropped', async () => {
		const r = await convert('chart-hidden-footer.pptx');
		expect(r.hidden).toBe(1);
		expect(r.text).not.toMatch(/A Hidden Slide|Never in the output/);
		expect(r.warnings).toEqual(['1 hidden slide was left out, as PowerPoint does when it saves a PDF.']);
		expect(r.text).not.toMatch(/COMM 000|12\/7\/2026|‹#›/);
		expect(r.text).toContain('*[Chart: Annual Returns, 2020–2025]*');
	});

	it('rows typed with tab stops (tabs or runs of spaces) become a table from two rows; a lone one keeps its pieces apart; a blank bullet character is no bullet; a blank bullet character is no bullet', async () => {
		const t = (await convert('table-merged.pptx')).text;
		expect(t).toContain('|  | Spread | Score |\n| --- | --- | --- |\n| Item C | 25% | 1.40 |');
		expect(t).toContain('|  | Store C | Store T |\n| --- | --- | --- |\n| Average yield | 8.4% | 15.2% |\n| Variance σ<sup>2</sup> | .003118 | .006254 |');
		expect(t).toContain('- Left Right');
		// a line starting with a list marker is never a table row, even when two of them share their tab stops
		expect(t).toContain('- 1- The cost of the first sample is 1. Why?\n- 2- The cost of the spare sample is 0. Why?');
		const b = (await convert('side-by-side.pptx')).text;
		expect(b).toContain('A paragraph, not a bullet\n\n- A typed dash is still a bullet\n  - Level two keeps its bullet');
		// typed numbering under no visible bullet is a list item that keeps its number, as the PDF path reads it
		expect(b).toContain('- 1\\) Typed numbering is a list item\n- 2\\) Like the PDF path reads it\n- a) Letters too\n- 3\\. Also under an explicit buNone\n\n1.5 million is a number, not a list');
	});

	it('layout and master shapes are never content', async () => {
		for (const f of ['titles-lists.pptx', 'notes.pptx', 'side-by-side.pptx']) expect((await convert(f)).text).not.toContain('LOGO TEXT');
	});

	it('side-by-side boxes read box by box, whatever their z-order', async () => {
		const t = (await convert('side-by-side.pptx')).text;
		expect(t.indexOf('Interest is a promised payment')).toBeLessThan(t.indexOf('**Equity**'));
		expect(t).not.toContain('|');
	});

	it('D17: French keeps its space before ? ! : ; (declared or voted), English loses it', async () => {
		const t = (await convert('french.pptx')).text;
		expect(t).toContain('# Qu’est-ce que la finance ?');
		expect(t).toContain('baissent !');
		expect(t).toContain('keeps no space: like this?');
		expect(t).toContain('vont ensemble ?');
		expect(t).toContain('in the long run?');
	});

	it('speaker notes: a marked block under the slide, or left out', async () => {
		const on = (await convert('notes.pptx')).text;
		expect(on).toContain('> **Notes**\n>\n> - Ask the class for an example');
		expect(on.match(/> \*\*Notes\*\*/g)).toHaveLength(2);
		const off = (await convert('notes.pptx', { notes: false })).text;
		expect(off).not.toContain('Notes**');
		expect(off).not.toContain('Welcome everyone');
	});
});

describe('round 3: emphasis markers, broken lines, drawings, typed exponents', () => {
	it('rendered with marked, no deck leaves a literal *, ** or _ in the text', async () => {
		const { marked } = await import('marked');
		for (const deck of ['titles-lists', 'table-merged', 'images', 'notes', 'symbols', 'equations', 'emphasis-structure', 'french', 'chart-hidden-footer', 'side-by-side']) {
			const md = (await convert(`${deck}.pptx`, { images: true })).text.replace(/\\[*_]/g, '');
			const text = (marked.parse(md, { gfm: true }) as string).replace(/<code>[\s\S]*?<\/code>/g, '').replace(/<[^>]+>/g, '');
			expect(text.match(/[*_].{0,20}/g) ?? [], deck).toEqual([]);
		}
	});

	it('emphasis: punctuation inside the markers unless a letter follows, a lone emphasised dash joins its bold neighbours, signs stay with numbers', async () => {
		const t = (await convert('emphasis-structure.pptx')).text;
		expect(t).toContain('- **Cost includes delays—unplanned stops. Delays come in two types:**');
		expect(t).toContain('- _Fixed cost_—a cost that stays the same at any output, also called _overhead_.');
		expect(t).toContain('- A total of **37.5%** over four years.');
	});

	it('a sentence broken across lines is joined; labels, own bullets and finished lines are not', async () => {
		const r = await convert('emphasis-structure.pptx');
		expect(r.text).toContain('So why does the bakery open early (Monday Through Friday) each week.');
		expect(r.text).toContain('A usual outcome of this plan is overtime!');
		expect(r.text).toContain('Any shortcut skips the checks and is not a Lasting solution');
		expect(r.text).toContain('\nExample\n\nSuppose the price rises\n');
		expect(r.text).toContain('- First bullet without a full stop\n- Second bullet with its own bullet');
		expect(r.report.joins.map((j) => j.after)).toEqual(['Through Friday) each week.', 'overtime!', 'Lasting solution']);
		const txt = (await convert('emphasis-structure.pptx', { target: 'txt' })).text;
		expect(txt).toContain('A usual outcome of this plan is overtime!');
	});

	it('a drawing of lines: *[Figure]* and one line of its labels (ticks dropped); a formula under it stays', async () => {
		const r = await convert('emphasis-structure.pptx');
		expect(r.text).toContain('## A Timeline Drawn with Lines\n\n*[Figure]*\n\nValue today · Fruit + wood\n\nValue today = (Fruit + wood) / (1 + r)\n\nThe value of a tree');
		expect(r.report.diagrams).toEqual([
			{ slide: 7, kind: 'lines', labels: ['Value today', 'Fruit + wood'], dropped: 2 },
			// a chart drawn with "+" text boxes: its group's axis titles and note are its labels, though they sit outside the points
			{ slide: 10, kind: 'chart', labels: ['Cups sold', 'slope = 2', 'Hours of sun'], dropped: 0 }
		]);
	});

	it('a typed exponent on a line with "=": (1 + r)<sup>t</sup>, ^t in plain text; nothing else', async () => {
		const r = await convert('emphasis-structure.pptx');
		expect(r.text).toContain('Then A = P(1 + g)<sup>n</sup> for each loan');
		expect(r.text).toContain('Without an equals sign (1 + g)n stays as typed');
		expect(r.text).toContain('With a space, A = P(1 + g) n stays too');
		expect(r.report.exponents.map((e) => e.slide)).toEqual([2, 8]);
		expect((await convert('emphasis-structure.pptx', { target: 'txt' })).text).toContain('A = P(1 + g)^n for');
	});
});

describe('images (D20)', () => {
	it('images on: files in images/, PNG / JPEG as they are, an EMF bitmap as PNG, credits by their picture', async () => {
		const r = await convert('images.pptx', { images: true });
		expect(r.images.map((i) => [i.path, i.type])).toEqual([
			['images/figure-1.png', 'image/png'],
			['images/figure-2.png', 'image/png'],
			['images/figure-3.png', 'image/png']
		]);
		expect(r.images[0]!.bytes).toEqual(bytes(join(ROOT, 'fixtures/images/public/photo.png')));
		expect([...r.images[2]!.bytes.slice(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
		// the JPEG is cropped 10 % on each side on the slide: exported as what the slide shows (640 → 512 px wide)
		const png = r.images[1]!.bytes;
		const dv = new DataView(png.buffer, png.byteOffset);
		expect([dv.getUint32(16), dv.getUint32(20)]).toEqual([512, 480]);
		expect(r.text).toContain('![Figure 1](images/figure-1.png)\n\nImage: [https://example.com/photo](https://example.com/photo)');
		expect(r.text).toContain('This Photo](https://example.com/photo) by Unknown Author');
	});

	it('images off: placeholders, credit lines left out, citations kept', async () => {
		const r = await convert('images.pptx');
		expect(r.images).toEqual([]);
		expect(r.text).not.toMatch(/Image:|This Photo/);
		expect(r.text).toContain('Source: Made-up Statistics Office, 2026');
		expect(r.text.match(/\*\[Figure\]\*/g)).toHaveLength(4);
	});

	it('plain text never has images or credits', async () => {
		const r = await convert('images.pptx', { target: 'txt', images: true });
		expect(r.images).toEqual([]);
		expect(r.text).not.toContain('Image:');
	});
});

describe('picture-of-text slides (D15)', () => {
	it('Off: no detection, no suggestion', async () => {
		const r = await convert('picture-text.pptx', { ocr: 'off' });
		expect(r.suggestions).toEqual([]);
		expect(r.report.detected).toEqual([]);
	});

	it('Ask: one-click "Read 2 slides with OCR" (a picture of text, a table screenshot); the photo is never counted', async () => {
		const r = await convert('picture-text.pptx', { ocr: 'ask' });
		expect(r.suggestions).toEqual(['2 slides are pictures of text. [Read 2 slides with OCR]']);
		expect(r.text.match(/\*\[Figure: picture of text, not read\]\*/g)).toHaveLength(2);
		expect(r.text.match(/\*\[Figure\]\*/g)).toHaveLength(1);
	});

	it('Always: the picture is read; real text is unchanged (D18 rule 1); the photo stays a figure', async () => {
		const off = (await convert('picture-text.pptx', { ocr: 'off' })).text;
		const on = await convert('picture-text.pptx', { ocr: 'always' });
		expect(on.report.read).toHaveLength(2);
		expect(on.text).toContain('- Only market risk remains when the portfolio is large.');
		// a table screenshot read cleanly stays a table
		expect(on.text).toContain('| Year | Return | Deviation |\n| --- | --- | --- |\n| 1 | 0.15 | 0.045 |');
		expect(on.report.read.find((x) => x.table)).toMatchObject({ table: true, garbage: 0 });
		expect(on.report.read.find((x) => x.table)!.conf).toBeGreaterThanOrEqual(75);
		let at = 0;
		for (const line of off.split('\n').filter((l) => l.trim() && !/^\*\[Figure/.test(l))) {
			const k = on.text.indexOf(line, at);
			expect(k, line).toBeGreaterThanOrEqual(at);
			at = k + line.length;
		}
		expect(on.text).toContain('## A Photo Is Never Read\n\n*[Figure]*');
	});

	it('a table OCR reads with low confidence is *[Table image]* (its picture with images on), never a garbled table', async () => {
		// the same OCR, with every word's confidence lowered: as tesseract reports a table it cannot read
		const doubtful = async (lang: string) => {
			const e = await nodeOcr(lang);
			return { terminate: () => e.terminate(), recognize: async (img: Uint8Array, mode?: 'page' | 'script' | 'line') => {
				const r = await e.recognize(img, mode);
				for (const l of r.lines) for (const w of l.words) w.conf *= 0.7;
				return { ...r, conf: r.conf * 0.7 };
			} };
		};
		const r = await convert('picture-text.pptx', { ocr: 'always', ocrEngine: doubtful });
		expect(r.text).toContain('## A Table Screenshot\n\n*[Table image]*');
		expect(r.report.read.find((x) => x.table)).toMatchObject({ table: true, low: true });
		const img = await convert('picture-text.pptx', { ocr: 'always', ocrEngine: doubtful, images: true });
		expect(img.text).toMatch(/## A Table Screenshot\n\n!\[Figure \d\]\(images\/figure-\d\.png\)/);
	});

	it('OCR that cannot start: a warning, the pictures stay pictures', async () => {
		const r = await convert('picture-text.pptx', { ocr: 'always', ocrEngine: async () => Promise.reject(new Error('offline')) });
		expect(r.warnings[0]).toMatch(/^OCR could not start/);
		expect(r.text).toContain('*[Figure: picture of text, not read]*');
	});

	it('OCR start-up steps and recognition heartbeats are progress, so the stall watchdog never takes slow OCR for a hang (D25)', async () => {
		let activity: ((f: number) => void) | undefined;
		const chatty = async (lang: string, onStep?: (step: string) => void) => {
			onStep?.('language data 40%');
			const e = await nodeOcr(lang);
			return {
				terminate: () => e.terminate(),
				onActivity: (fn: ((f: number) => void) | undefined) => void (activity = fn),
				recognize: async (img: Uint8Array, mode?: 'page' | 'script' | 'line') => {
					activity?.(0.5);
					return e.recognize(img, mode);
				}
			};
		};
		const labels: string[] = [];
		await convert('picture-text.pptx', { ocr: 'always', ocrEngine: chatty, onProgress: (_f, label) => void labels.push(label ?? '') });
		expect(labels).toContain('Loading OCR (language data 40%)');
		// each recognition repeats the current label: more "Reading picture" reports than pictures
		const reading = labels.filter((l) => /^Reading picture \d+ of \d+ \(OCR\)$/.test(l));
		expect(reading.length).toBeGreaterThan(new Set(reading).size);
		expect(activity, 'the heartbeat is removed when OCR is done').toBeUndefined();
	});
});

describe('errors, progress, cancel', () => {
	const fails = async (data: Uint8Array) => {
		try {
			await convertPptx(data, { target: 'md' });
		} catch (e) {
			return e as { code: string; message: string };
		}
		throw new Error('did not fail');
	};

	it('a damaged zip is corrupt input', async () => expect((await fails(bytes(join(PUB, 'damaged.pptx')))).code).toBe('corrupt-input'));
	it('a password-protected .pptx says so', async () => {
		const e = await fails(bytes(join(PUB, 'password.pptx')));
		expect(e.code).toBe('password-protected');
		expect(e.message).toBe(PASSWORD_MESSAGE);
	});
	it('a .ppt renamed to .pptx gets the "save as .pptx" message', async () => {
		const e = await fails(bytes(join(PUB, 'old-format.ppt')));
		expect(e.code).toBe('unsupported-input');
		expect(e.message).toBe(PPT_MESSAGE);
	});
	it('an empty file, a Word document', async () => {
		expect((await fails(new Uint8Array(0))).code).toBe('empty-input');
		const e = await fails(bytes(join(ROOT, 'fixtures/docs/public/report.docx')));
		expect(e).toMatchObject({ code: 'unsupported-input', message: 'This is a Word document, not a PowerPoint presentation.' });
	});
	it('.ppt: a hidden converter whose check says what to do', async () => {
		expect(pptToMd.hidden).toBe(true);
		expect(await pptToMd.available!()).toEqual({ kind: 'unsupported', reason: PPT_MESSAGE, code: 'unsupported-input' });
	});
	it('progress per slide, and cancel', async () => {
		const r = await convert('titles-lists.pptx');
		expect(r.labels.slice(0, 5)).toEqual(['Slide 1 of 5', 'Slide 2 of 5', 'Slide 3 of 5', 'Slide 4 of 5', 'Slide 5 of 5']);
		const ac = new AbortController();
		ac.abort();
		await expect(convert('titles-lists.pptx', { signal: ac.signal })).rejects.toMatchObject({ code: 'cancelled' });
	});
	it('memory estimate grows with the file and with OCR', () => {
		const md = pptxToMd.estimatePeakMemory!(10e6, { ocr: 'ask' } as never);
		expect(md).toBeGreaterThan(10e6);
		expect(pptxToTxt.estimatePeakMemory!(10e6, { ocr: 'always' } as never)).toBeGreaterThan(md);
	});
});

// Your own decks: every .pptx in fixtures/pptx/local/ (gitignored); skipped when there are none.
const localDecks = existsSync(LOCAL) ? readdirSync(LOCAL).filter((f) => f.toLowerCase().endsWith('.pptx')).sort().map((f) => join(LOCAL, f)) : [];

describe.runIf(localDecks.length > 0)('your own decks in fixtures/pptx/local/ (skipped when there are none)', () => {
	it('convert in every mode with no private-use characters, no "σ2", one # and a ## per titled slide', async () => {
		for (const f of localDecks)
			for (const o of [{}, { target: 'txt' as const }, { images: true }]) {
				const r = await convertPptx(bytes(f), { target: 'md', decodeImage: nodeDecoder, ...o });
				// booleans and short matches, so a failure never prints the deck's text
				expect(/[\ue000-\uf8ff]/u.test(r.text), `${f} PUA`).toBe(false);
				if ('target' in o) continue;
				// Markdown: a superscript is always <sup> (plain text writes subscripts inline: σ₂ is "σ2" there)
				expect(r.text.match(/σ2/gu) ?? [], `${f} σ2`).toEqual([]);
				expect(r.text.match(/^# /gm), f).toHaveLength(1);
				expect((r.text.match(/^## /gm) ?? []).length, f).toBeGreaterThan(r.slides / 2);
			}
	});
});
