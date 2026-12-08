#!/usr/bin/env node
/**
 * Builds the PDF error-case fixtures: `node fixtures/docs/public/src/build-pdf.mjs`
 * - encrypted.pdf: one page, user password "secret" (pdfmake/pdfkit, standard Helvetica, AES encryption)
 * - truncated.pdf: the first 40% of fixtures/pdf/public/table-and-lists.pdf (damaged file)
 * - not-a-pdf.pdf: plain text with a .pdf name
 * - huge-page.pdf: one 200 × 200 inch page (the PDF maximum), to check the canvas size cap
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, '..');
const require = createRequire(join(here, '../../../../packages/engines/docs/package.json'));
const pdfmake = require('pdfmake');
pdfmake.setUrlAccessPolicy(() => false);
pdfmake.setLocalAccessPolicy((p) => /^Helvetica/.test(p)); // standard PDF fonts only
pdfmake.addFonts({ Helvetica: { normal: 'Helvetica', bold: 'Helvetica-Bold', italics: 'Helvetica-Oblique', bolditalics: 'Helvetica-BoldOblique' } });
const doc = pdfmake.createPdf({
	pageSize: 'A5',
	userPassword: 'secret',
	ownerPassword: 'owner-secret',
	permissions: { printing: 'highResolution' },
	info: { title: 'Encrypted fixture', creator: 'Univerter fixtures' },
	content: [{ text: 'Secret page', fontSize: 20 }, 'Opening this needs the password "secret".'],
	defaultStyle: { font: 'Helvetica' }
});
writeFileSync(join(out, 'encrypted.pdf'), await doc.getBuffer());
const huge = pdfmake.createPdf({
	pageSize: { width: 14400, height: 14400 },
	content: [{ text: 'A very large page', fontSize: 400 }],
	defaultStyle: { font: 'Helvetica' }
});
writeFileSync(join(out, 'huge-page.pdf'), await huge.getBuffer());
const src = readFileSync(join(here, '../../../pdf/public/table-and-lists.pdf'));
writeFileSync(join(out, 'truncated.pdf'), src.subarray(0, Math.floor(src.length * 0.4)));
writeFileSync(join(out, 'not-a-pdf.pdf'), 'This is plain text, not a PDF.\n');
console.log('pdf fixtures written');
