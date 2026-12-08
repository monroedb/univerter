import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';

// Two projects: fast Node unit tests (*.test.ts) and real-browser tests (*.browser.test.ts) in system Chrome
// (channel 'chrome', no browser download). The port is fixed per package so parallel agents never collide.
export default defineConfig({
	// Pre-bundle the engine's libraries up front so Vite never reloads mid-run (also inside the test worker).
	optimizeDeps: {
		include: ['mammoth', 'turndown', '@joplin/turndown-plugin-gfm', '@mixmark-io/domino', 'marked', 'pdfmake/build/pdfmake.js', 'pdfjs-dist/legacy/build/pdf.mjs']
	},
	test: {
		projects: [
			{ test: { name: 'unit', include: ['src/**/*.test.ts'], exclude: ['src/**/*.browser.test.ts'], environment: 'node' } },
			{
				test: {
					name: 'browser',
					include: ['src/**/*.browser.test.ts'],
					api: { port: 63406, strictPort: true },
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
