/**
 * Data converter specs. One spec per output format.
 */
import { defineConverter, type AnyConverterSpec, type FormatId, type OptionField } from '@univerter/core';

type DataTarget = 'json' | 'csv' | 'yaml' | 'xml';
const MB = 1024 * 1024;

const csvHeader: OptionField = {
	kind: 'boolean',
	id: 'header',
	label: 'First row is a header',
	default: true,
	help: 'For CSV and Excel input: rows become objects keyed by the header. Off gives arrays.'
};
const sheets: OptionField = {
	kind: 'select',
	id: 'sheets',
	label: 'Excel: sheets',
	default: 'first',
	choices: [
		{ value: 'first', label: 'First sheet' },
		{ value: 'all', label: 'All sheets' }
	]
};

const OPTIONS: Record<DataTarget, OptionField[]> = {
	json: [
		{
			kind: 'select',
			id: 'indent',
			label: 'Indentation',
			default: '2',
			choices: [
				{ value: '2', label: '2 spaces' },
				{ value: '4', label: '4 spaces' },
				{ value: 'tab', label: 'Tabs' },
				{ value: '0', label: 'Minified' }
			]
		},
		csvHeader,
		sheets
	],
	csv: [
		{
			kind: 'select',
			id: 'delimiter',
			label: 'Delimiter',
			default: ',',
			choices: [
				{ value: ',', label: 'Comma' },
				{ value: ';', label: 'Semicolon' },
				{ value: '\t', label: 'Tab' }
			]
		},
		sheets
	],
	yaml: [csvHeader],
	xml: [
		{ kind: 'text', id: 'root', label: 'Root element', default: 'root', pattern: '[A-Za-z_][\\w.-]*' },
		{ kind: 'text', id: 'item', label: 'Item element', default: 'item', pattern: '[A-Za-z_][\\w.-]*' },
		csvHeader
	]
};

const SOURCES: Record<DataTarget, readonly FormatId[]> = {
	json: ['csv', 'yaml', 'xml', 'xlsx'],
	csv: ['json', 'yaml', 'xml', 'xlsx'],
	yaml: ['json', 'csv', 'xml'],
	xml: ['json', 'csv', 'yaml']
};
const LABELS: Record<DataTarget, string> = { json: 'JSON', csv: 'CSV', yaml: 'YAML', xml: 'XML' };

function dataSpec(to: DataTarget, description: string) {
	return defineConverter({
		id: `data-to-${to}`,
		label: `Convert to ${LABELS[to]}`,
		description,
		category: 'data',
		from: SOURCES[to],
		to,
		...(to === 'csv' ? { multiOutput: true } : {}),
		options: { fields: OPTIONS[to] },
		// JSON/YAML/XML are parsed whole (~6–10× the file). CSV streams (~3×: output + one batch). XLSX is zipped and
		// can expand far more; the estimate can't see the input format (it only gets the byte size), so it covers text formats.
		estimatePeakMemory: (bytes) => bytes * 10 + 32 * MB,
		engine: () => import('./engine.ts').then((m) => m.createDataEngine(to))
	});
}

export const specs: readonly AnyConverterSpec[] = [
	dataSpec('json', 'Structured JSON from CSV, YAML, XML or Excel.'),
	dataSpec('csv', 'Spreadsheet-ready CSV. Excel files with several sheets give one CSV per sheet.'),
	dataSpec('yaml', 'Human-friendly YAML.'),
	dataSpec('xml', 'XML with configurable element names.')
];
