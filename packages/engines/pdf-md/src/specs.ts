/**
 * PDF → Markdown / Text converter specs.
 * Specs are light metadata: the engine is a dynamic import, so pdf.js never lands in the app shell.
 */
import { defineConverter, PAGE_RANGE_PATTERN, type AnyConverterSpec, type OptionField } from '@univerter/core';

const MB = 1024 * 1024;

export const OCR_LANGUAGES = [
	{ value: 'eng', label: 'English' },
	{ value: 'fra', label: 'French' },
	{ value: 'deu', label: 'German' },
	{ value: 'spa', label: 'Spanish' },
	{ value: 'ita', label: 'Italian' },
	{ value: 'por', label: 'Portuguese' },
	{ value: 'nld', label: 'Dutch' }
] as const;

const pageRange: OptionField = {
	kind: 'text',
	id: 'pages',
	label: 'Pages',
	default: '',
	placeholder: 'All pages, or e.g. 1-5, 8',
	pattern: PAGE_RANGE_PATTERN,
	help: 'Leave empty to convert every page.'
};
/**
 * OCR (D15): Off / Ask (default) / Always. Only picture-of-text slides and scanned pages are ever read, never photos
 * or charts. "Ask" converts without OCR and, when such slides exist, offers a one-click re-run with `ocr: 'always'`.
 */
const ocr: OptionField = {
	kind: 'select',
	id: 'ocr',
	label: 'OCR',
	default: 'ask',
	choices: [
		{ value: 'off', label: 'Off' },
		{ value: 'ask', label: 'Ask' },
		{ value: 'always', label: 'Always for picture-of-text slides' }
	],
	help: 'Reads slides and scanned pages that are pictures of text, never photos or charts. Downloads the OCR engine (about 7 MB) the first time it runs.'
};
const ocrLanguage: OptionField = {
	kind: 'select',
	id: 'ocrLanguage',
	label: 'OCR language',
	default: 'eng',
	choices: OCR_LANGUAGES,
	visibleWhen: { field: 'ocr', equals: ['ask', 'always'] }
};

export const pdfToMd = defineConverter({
	id: 'pdf-to-md',
	label: 'PDF to Markdown',
	description: 'Clean Markdown with headings, lists, tables and formulas. Made for lecture slides and papers.',
	category: 'documents',
	from: ['pdf'],
	to: 'md',
	featured: true,
	multiOutput: true,
	keywords: ['pdf to md', 'markdown', 'slides', 'lecture notes', 'obsidian', 'notion'],
	options: {
		fields: [
			{
				kind: 'select',
				id: 'flavor',
				label: 'Markdown flavour',
				default: 'gfm',
				choices: [
					{ value: 'gfm', label: 'GitHub (GFM)', hint: 'Tables, footnotes' },
					{ value: 'commonmark', label: 'CommonMark', hint: 'Tables become lists' }
				]
			},
			{
				kind: 'boolean',
				id: 'images',
				label: 'Include images',
				default: false,
				help: 'Saves pictures into an images/ folder next to the .md (downloads as a zip).'
			},
			pageRange,
			{
				kind: 'select',
				id: 'pageBreaks',
				label: 'Page breaks',
				default: 'none',
				choices: [
					{ value: 'none', label: 'None' },
					{ value: 'hr', label: 'Horizontal rule (---)' }
				]
			},
			ocr,
			ocrLanguage
		]
	},
	estimatePeakMemory: (bytes) => bytes * 6 + 96 * MB,
	engine: () => import('./engine.ts').then((m) => m.createPdfEngine('md'))
});

export const pdfToTxt = defineConverter({
	id: 'pdf-to-txt',
	label: 'PDF to Text',
	description: 'Plain text in reading order, without headers, footers or page numbers.',
	category: 'documents',
	from: ['pdf'],
	to: 'txt',
	keywords: ['pdf to text', 'extract text'],
	options: { fields: [pageRange, ocr, ocrLanguage] },
	estimatePeakMemory: (bytes) => bytes * 4 + 64 * MB,
	engine: () => import('./engine.ts').then((m) => m.createPdfEngine('txt'))
});

export const specs: readonly AnyConverterSpec[] = [pdfToMd, pdfToTxt];
