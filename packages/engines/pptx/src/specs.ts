/**
 * PowerPoint → Markdown / Text converter specs (D23). Light metadata only: the engine (zip, XML, OCR) is a dynamic
 * import, so none of it lands in the app shell.
 */
import { defineConverter, type AnyConverterSpec, type OptionField } from '@univerter/core';
import { OCR_LANGUAGES } from '@univerter/engine-pdf-md/specs';
import { PPT_MESSAGE } from './messages.ts';

const MB = 1024 * 1024;

const notes: OptionField = {
	kind: 'select',
	id: 'notes',
	label: 'Speaker notes',
	default: 'include',
	choices: [
		{ value: 'include', label: 'Include' },
		{ value: 'omit', label: 'Leave out' }
	],
	help: 'Notes go under each slide in a block marked “Notes”.'
};
/** OCR (D15), as in PDF → Markdown: only slides that are pictures of text are ever read, never photos or charts. */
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
	help: 'Reads pictures of text (screenshots) on slides, never photos or charts. Downloads the OCR engine (about 7 MB) the first time it runs.'
};
const ocrLanguage: OptionField = {
	kind: 'select',
	id: 'ocrLanguage',
	label: 'OCR language',
	default: 'eng',
	choices: OCR_LANGUAGES,
	visibleWhen: { field: 'ocr', equals: ['ask', 'always'] }
};

/** Unzipped XML plus one picture at a time; OCR adds its engine and page images. */
const memory = (bytes: number, o: { ocr?: unknown }) => bytes * 3 + 64 * MB + (o.ocr === 'always' ? 160 * MB : 0);

export const pptxToMd = defineConverter({
	id: 'pptx-to-md',
	label: 'PowerPoint to Markdown',
	description: 'Slide titles, bullet levels, tables, equations and speaker notes from .pptx files.',
	category: 'documents',
	from: ['pptx'],
	to: 'md',
	multiOutput: true,
	keywords: ['pptx to md', 'powerpoint', 'slides', 'lecture notes', 'speaker notes', 'obsidian', 'notion'],
	options: {
		fields: [
			{
				kind: 'select',
				id: 'flavor',
				label: 'Markdown flavour',
				default: 'gfm',
				choices: [
					{ value: 'gfm', label: 'GitHub (GFM)', hint: 'Tables' },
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
			notes,
			ocr,
			ocrLanguage
		]
	},
	estimatePeakMemory: memory,
	engine: () => import('./engine.ts').then((m) => m.createPptxEngine('md'))
});

export const pptxToTxt = defineConverter({
	id: 'pptx-to-txt',
	label: 'PowerPoint to Text',
	description: 'Plain text of every slide in reading order, with speaker notes.',
	category: 'documents',
	from: ['pptx'],
	to: 'txt',
	keywords: ['pptx to text', 'powerpoint text', 'extract text from slides'],
	options: { fields: [notes, ocr, ocrLanguage] },
	estimatePeakMemory: memory,
	engine: () => import('./engine.ts').then((m) => m.createPptxEngine('txt'))
});

/**
 * Old binary PowerPoint (.ppt): recognised so the row can say what to do instead of failing (D23). Hidden: no route
 * page, not in search; it only ever answers "save it as .pptx first".
 */
export const pptToMd = defineConverter({
	id: 'ppt-to-md',
	label: 'PowerPoint 97–2003 to Markdown',
	description: 'Old .ppt files: save them as .pptx first.',
	category: 'documents',
	from: ['ppt'],
	to: 'md',
	hidden: true,
	options: { fields: [] },
	available: async () => ({ kind: 'unsupported', reason: PPT_MESSAGE, code: 'unsupported-input' }),
	engine: () => import('./engine.ts').then((m) => m.pptEngine)
});

export const specs: readonly AnyConverterSpec[] = [pptxToMd, pptxToTxt, pptToMd];
