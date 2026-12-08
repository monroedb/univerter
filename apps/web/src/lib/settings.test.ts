import { describe, expect, it } from 'vitest';
import { resolveOptions, type OptionSchema } from '@univerter/core';
import { parseSettings, upgradeOptions } from './settings';

const ocrSelect: OptionSchema = {
	fields: [
		{ kind: 'text', id: 'pages', label: 'Pages', default: '' },
		{
			kind: 'select',
			id: 'ocr',
			label: 'OCR',
			default: 'ask',
			choices: [
				{ value: 'off', label: 'Off' },
				{ value: 'ask', label: 'Ask' },
				{ value: 'always', label: 'Always for picture-of-text slides' }
			]
		}
	]
};

describe('settings', () => {
	it('keeps a select option such as ocr when saved and read back', () => {
		const s = parseSettings({ options: { 'pdf-to-md': { ocr: 'always', pages: '1-3' } } });
		expect(resolveOptions(ocrSelect, upgradeOptions(ocrSelect, s.options['pdf-to-md'])).values).toEqual({ ocr: 'always', pages: '1-3' });
	});

	it('upgrades the old boolean ocr: on → always, the old default (off) → the new default', () => {
		expect(upgradeOptions(ocrSelect, { ocr: true, pages: '2' })).toEqual({ ocr: 'always', pages: '2' });
		expect(resolveOptions(ocrSelect, upgradeOptions(ocrSelect, { ocr: false })).values.ocr).toBe('ask');
		expect(upgradeOptions(ocrSelect, undefined)).toBeUndefined();
	});

	it('leaves options alone for converters whose ocr is still a boolean', () => {
		const boolSchema: OptionSchema = { fields: [{ kind: 'boolean', id: 'ocr', label: 'OCR', default: false }] };
		expect(upgradeOptions(boolSchema, { ocr: true })).toEqual({ ocr: true });
	});
});
