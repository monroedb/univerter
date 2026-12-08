/// <reference types="vite/client" />
import { describe, expect, it } from 'vitest';
import { INPUTS, OUTPUTS, renderMatrix } from './matrix.ts';
import { specs } from './specs.ts';
import doc from '../../../../docs/av-support-matrix.md?raw';

describe('support matrix', () => {
	it('covers every input and output format the specs use', () => {
		const label: Record<string, string> = { mp3: 'MP3', wav: 'WAV', ogg: 'OGG', flac: 'FLAC', m4a: 'M4A', mp4: 'MP4', webm: 'WebM', mov: 'MOV', gif: 'GIF' };
		const inputs = new Set(INPUTS.map((r) => r.format));
		const outputs = new Set(OUTPUTS.map((r) => r.format));
		for (const s of specs) {
			for (const f of s.from) expect(inputs, `input ${f}`).toContain(label[f]);
			expect(outputs, `output ${s.to}`).toContain(label[s.to]);
		}
	});

	it('every cell names an engine and its evidence', () => {
		for (const r of [...INPUTS, ...OUTPUTS]) {
			for (const c of Object.values(r.cells)) {
				expect(['webcodecs', 'mediabunny', 'wasm', 'gifenc', 'unsupported']).toContain(c.engine);
				expect(['tested', 'docs']).toContain(c.evidence);
			}
		}
	});

	it('docs/av-support-matrix.md embeds the current tables', () => {
		const start = doc.indexOf('<!-- matrix:start -->');
		const end = doc.indexOf('<!-- matrix:end -->');
		expect(start, 'markers present').toBeGreaterThan(-1);
		expect(doc.slice(start + '<!-- matrix:start -->'.length, end).trim()).toBe(renderMatrix().trim());
	});
});
