import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';

// Two projects: fast Node unit tests (*.test.ts) and real-browser tests (*.browser.test.ts) in system Chrome
// (channel 'chrome', no browser download). The port is fixed per package so parallel agents never collide.
export default defineConfig({
	test: {
		projects: [
			{ test: { name: 'unit', include: ['src/**/*.test.ts'], exclude: ['src/**/*.browser.test.ts'], environment: 'node' } },
			{
				worker: { format: 'es' },
				test: {
					name: 'browser',
					testTimeout: 120_000,
					include: ['src/**/*.browser.test.ts'],
					api: { port: 63403, strictPort: true },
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
