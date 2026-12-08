import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';

// Two projects: fast Node unit tests (*.test.ts) and real-browser tests (*.browser.test.ts) in system Chrome
// (channel 'chrome', no browser download). The port is fixed per package so parallel agents never collide.
// jsquash codecs locate their .wasm with `new URL(..., import.meta.url)`, which Vite's dependency pre-bundling
// would break, so they are excluded from it (the web app needs the same `optimizeDeps.exclude`).
const codecs = ['@jsquash/avif', '@jsquash/jpeg', '@jsquash/png', '@jsquash/webp', 'libheif-js'];

export default defineConfig({
	optimizeDeps: { exclude: codecs, include: ['gifuct-js'] },
	worker: { format: 'es' },
	test: {
		projects: [
			{ test: { name: 'unit', include: ['src/**/*.test.ts'], exclude: ['src/**/*.browser.test.ts'], environment: 'node' } },
			{
				optimizeDeps: { exclude: codecs, include: ['gifuct-js'] },
				worker: { format: 'es' },
				test: {
					name: 'browser',
					include: ['src/**/*.browser.test.ts'],
					testTimeout: 120_000,
					api: { port: 63404, strictPort: true },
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
