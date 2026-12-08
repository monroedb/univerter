/**
 * Your own PDFs from fixtures/pdf/local/ in one batch, in Firefox and WebKit on the production build. Chrome runs the
 * same checks in smoke.spec.ts (`vite preview`). Skips when the folder holds no PDFs.
 */
import { test } from '@playwright/test';
import { LOCAL_PDFS, localBatch, localPdfsPresent } from './lib/local-corpus';

test('your local PDFs: one batch, OCR offers work, one zip of clean .md files', async ({ page, context, browserName }, info) => {
	test.skip(browserName === 'chromium', 'Chrome runs this in smoke.spec.ts (preview project)');
	test.skip(!localPdfsPresent(), 'no PDFs in fixtures/pdf/local/');
	test.setTimeout(120_000 + LOCAL_PDFS.length * 45_000);
	await localBatch(page, context, info);
});
