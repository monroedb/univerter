import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';

// Two projects: fast Node unit tests (*.test.ts) and real-browser tests (*.browser.test.ts) in system Chrome
// (channel 'chrome', no browser download). The port is fixed per package so parallel agents never collide.
export default defineConfig({
	test: {
		projects: [
			{ test: { name: 'unit', testTimeout: 120_000, include: ['src/**/*.test.ts'], exclude: ['src/**/*.browser.test.ts'], environment: 'node' } },
			{
				// pre-bundle what the engine imports, tesseract.js too (imported lazily inside the worker), so Vite never
				// re-optimises in the middle of a run (a cold cache would fail the first OCR import)
				optimizeDeps: { include: ['fflate', 'fast-xml-parser', 'tesseract.js/dist/tesseract.esm.min.js', 'pdfjs-dist/legacy/build/pdf.mjs', 'comlink'] },
				worker: { format: 'es' },
				test: {
					name: 'browser',
					testTimeout: 180_000,
					include: ['src/**/*.browser.test.ts'],
					api: { port: 63408, strictPort: true },
					browser: {
						enabled: true,
						headless: true,
						provider: playwright({ launchOptions: { channel: 'chrome' } }),
						instances: [{ browser: 'chromium' }]
					}
				}
			}
		]
	}
});
