/**
 * Document converter specs other than PDF → Markdown/Text.
 */
import { defineConverter, PAGE_RANGE_PATTERN, type AnyConverterSpec, type OptionField } from '@univerter/core';

const MB = 1024 * 1024;

const flavor: OptionField = {
	kind: 'select',
	id: 'flavor',
	label: 'Markdown flavour',
	default: 'gfm',
	choices: [
		{ value: 'gfm', label: 'GitHub (GFM)' },
		{ value: 'commonmark', label: 'CommonMark' }
	]
};
const pages: OptionField = {
	kind: 'text',
	id: 'pages',
	label: 'Pages',
	default: '',
	placeholder: 'All pages, or e.g. 1-5, 8',
	pattern: PAGE_RANGE_PATTERN
};
const dpi: OptionField = {
	kind: 'select',
	id: 'dpi',
	label: 'Resolution',
	default: '150',
	choices: [
		{ value: '72', label: '72 dpi', hint: 'Screen' },
		{ value: '150', label: '150 dpi' },
		{ value: '300', label: '300 dpi', hint: 'Print' }
	]
};

export const docxToMd = defineConverter({
	id: 'docx-to-md',
	label: 'Word to Markdown',
	description: 'Headings, lists, tables and links from .docx files.',
	category: 'documents',
	from: ['docx'],
	to: 'md',
	multiOutput: true,
	keywords: ['word', 'docx to markdown'],
	options: {
		fields: [flavor, { kind: 'boolean', id: 'images', label: 'Include images', default: false, help: 'Saves pictures into an images/ folder (downloads as a zip).' }]
	},
	estimatePeakMemory: (bytes) => bytes * 8 + 32 * MB,
	engine: () => import('./engine.ts').then((m) => m.createDocsEngine('docx-to-md'))
});

export const htmlToMd = defineConverter({
	id: 'html-to-md',
	label: 'HTML to Markdown',
	description: 'Readable Markdown from web pages and HTML exports.',
	category: 'documents',
	from: ['html'],
	to: 'md',
	keywords: ['web page to markdown'],
	options: { fields: [flavor] },
	// Parsed DOM tree plus turndown's working copy.
	estimatePeakMemory: (bytes) => bytes * 12 + 32 * MB,
	engine: () => import('./engine.ts').then((m) => m.createDocsEngine('html-to-md'))
});

export const mdToHtml = defineConverter({
	id: 'md-to-html',
	label: 'Markdown to HTML',
	description: 'A clean HTML page from Markdown.',
	category: 'documents',
	from: ['md'],
	to: 'html',
	options: {
		fields: [
			flavor,
			{ kind: 'boolean', id: 'standalone', label: 'Full page with styles', default: true, help: 'Off gives just the HTML fragment.' }
		]
	},
	estimatePeakMemory: (bytes) => bytes * 6 + 16 * MB,
	engine: () => import('./engine.ts').then((m) => m.createDocsEngine('md-to-html'))
});

export const mdToPdf = defineConverter({
	id: 'md-to-pdf',
	label: 'Markdown to PDF',
	description: 'A print-quality PDF from Markdown.',
	category: 'documents',
	from: ['md'],
	to: 'pdf',
	keywords: ['print', 'export pdf'],
	options: {
		fields: [
			{
				kind: 'select',
				id: 'paper',
				label: 'Paper size',
				default: 'a4',
				choices: [
					{ value: 'a4', label: 'A4' },
					{ value: 'letter', label: 'US Letter' }
				]
			},
			{
				kind: 'select',
				id: 'typeface',
				label: 'Typeface',
				default: 'serif',
				choices: [
					{ value: 'serif', label: 'Serif' },
					{ value: 'sans', label: 'Sans-serif' }
				]
			}
		]
	},
	// Token tree + pdfmake's layout of every page; embedded data: images count several times (base64 + decoded).
	estimatePeakMemory: (bytes) => bytes * 20 + 64 * MB,
	engine: () => import('./engine.ts').then((m) => m.createDocsEngine('md-to-pdf'))
});

function pdfToImage(to: 'png' | 'jpg') {
	return defineConverter({
		id: `pdf-to-${to}`,
		label: `PDF to ${to.toUpperCase()}`,
		description: `Each page as a ${to.toUpperCase()} image.`,
		category: 'documents',
		from: ['pdf'],
		to,
		multiOutput: true,
		keywords: ['pdf to image', 'pages to images'],
		options: {
			fields:
				to === 'jpg'
					? [dpi, pages, { kind: 'number', id: 'quality', label: 'Quality', default: 85, min: 1, max: 100, unit: '%', control: 'slider' }]
					: [dpi, pages]
		},
		// The parsed PDF plus one page canvas at a time (a Letter page at 300 dpi is ~34 MB of pixels, capped at 160 MB).
		estimatePeakMemory: (bytes, options) => {
			const dpi = Number(options['dpi']) || 150;
			const canvas = Math.min(160 * MB, 8.5 * dpi * 11 * dpi * 4);
			return bytes * 3 + 2 * canvas + 48 * MB;
		},
		available: async () =>
			typeof OffscreenCanvas !== 'undefined'
				? { kind: 'native' }
				: { kind: 'unsupported', reason: 'This browser cannot draw PDF pages off-screen. Try a recent Chrome, Edge, Firefox or Safari.' },
		engine: () => import('./engine.ts').then((m) => m.createDocsEngine(`pdf-to-${to}`))
	});
}

export const pdfToPng = pdfToImage('png');
export const pdfToJpg = pdfToImage('jpg');

export const specs: readonly AnyConverterSpec[] = [docxToMd, htmlToMd, mdToHtml, mdToPdf, pdfToPng, pdfToJpg];
