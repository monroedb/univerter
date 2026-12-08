#!/usr/bin/env node
/**
 * Builds the binary documents fixtures (the Markdown and HTML ones are hand-written):
 *   node fixtures/docs/public/src/build.mjs
 * - badge.png: a 48×24 two-colour PNG (written with zlib, no image library), also embedded in sample.md as a data URI
 * - report.docx: written with `docx` (MIT, dev dependency of @univerter/engine-docs): headings, bold/italic,
 *   a hyperlink, nested bullet + numbered lists, a table, and badge.png as an inline picture
 */
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, '..');
const require = createRequire(join(here, '../../../../packages/engines/docs/package.json'));
const docx = await import(require.resolve('docx'));

// --- PNG -----------------------------------------------------------------------------------------------------------
function crc32(buf) {
	let c, crc = 0xffffffff;
	for (let n = 0; n < buf.length; n++) {
		c = (crc ^ buf[n]) & 0xff;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		crc = (crc >>> 8) ^ c;
	}
	return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
	const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
	const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
	const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
	return Buffer.concat([len, td, crc]);
}
function png(w, h, pixel) {
	const raw = Buffer.alloc((w * 3 + 1) * h);
	for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set(pixel(x, y), y * (w * 3 + 1) + 1 + x * 3);
	const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
	return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const badge = png(48, 24, (x, y) => (x < 24 ? [11, 110, 104] : y < 12 ? [251, 227, 138] : [255, 185, 138]));
writeFileSync(join(out, 'badge.png'), badge);

// --- DOCX ----------------------------------------------------------------------------------------------------------
const { Document, Packer, Paragraph, TextRun, HeadingLevel, ExternalHyperlink, Table, TableRow, TableCell, ImageRun, LevelFormat, AlignmentType, WidthType } = docx;
const p = (children, opts = {}) => new Paragraph({ children: typeof children === 'string' ? [new TextRun(children)] : children, ...opts });
const cell = (text, bold = false) => new TableCell({ children: [p([new TextRun({ text, bold })])], width: { size: 33, type: WidthType.PERCENTAGE } });
const doc = new Document({
	creator: 'Univerter fixtures',
	title: 'Quarterly report',
	numbering: {
		config: [{ reference: 'steps', levels: [{ level: 0, format: LevelFormat.DECIMAL, text: '%1.', alignment: AlignmentType.START }, { level: 1, format: LevelFormat.LOWER_LETTER, text: '%2)', alignment: AlignmentType.START }] }]
	},
	sections: [{
		children: [
			p('Quarterly report', { heading: HeadingLevel.HEADING_1 }),
			p([new TextRun('This report has '), new TextRun({ text: 'bold', bold: true }), new TextRun(', '), new TextRun({ text: 'italic', italics: true }), new TextRun(' and '), new TextRun({ text: 'bold italic', bold: true, italics: true }), new TextRun(' text, plus a '), new ExternalHyperlink({ link: 'https://example.com/report', children: [new TextRun({ text: 'link to the source', style: 'Hyperlink' })] }), new TextRun('.')]),
			p('Highlights', { heading: HeadingLevel.HEADING_2 }),
			p('Revenue grew in every region', { bullet: { level: 0 } }),
			p('Europe led the growth', { bullet: { level: 1 } }),
			p('Costs stayed flat', { bullet: { level: 0 } }),
			p('Next steps', { heading: HeadingLevel.HEADING_2 }),
			p('Hire two engineers', { numbering: { reference: 'steps', level: 0 } }),
			p('Backend', { numbering: { reference: 'steps', level: 1 } }),
			p('Ship the new release', { numbering: { reference: 'steps', level: 0 } }),
			p('Figures', { heading: HeadingLevel.HEADING_3 }),
			new Table({
				rows: [
					new TableRow({ children: [cell('Region', true), cell('Q1', true), cell('Q2', true)] }),
					new TableRow({ children: [cell('Europe'), cell('1,200'), cell('1,450')] }),
					new TableRow({ children: [cell('Americas'), cell('980'), cell('1,010')] })
				]
			}),
			p('Our badge:'),
			p([new ImageRun({ type: 'png', data: badge, transformation: { width: 48, height: 24 }, altText: { title: 'Badge', description: 'Univerter badge', name: 'badge' } })]),
			p('The end.')
		]
	}]
});
writeFileSync(join(out, 'report.docx'), await Packer.toBuffer(doc));
console.log('docs fixtures written; badge.png data URI:\n' + 'data:image/png;base64,' + badge.toString('base64'));
