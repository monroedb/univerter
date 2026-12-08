import { fileURLToPath } from 'node:url';
import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';

// Two projects: fast Node unit tests (*.test.ts) and real-browser tests (*.browser.test.ts) in system Chrome
// (channel 'chrome', no browser download). The port is fixed per package so parallel agents never collide.
//
// AV_BROWSER=firefox|webkit runs the browser tests in Playwright's Firefox/WebKit instead (dev-time only, used to
// fill docs/av-support-matrix.md; install with `npx playwright install firefox webkit`).
const repoRoot = fileURLToPath(new URL('../../..', import.meta.url));
const which = process.env.AV_BROWSER ?? 'chrome';
const instance =
	which === 'firefox'
		? { browser: 'firefox' as const }
		: which === 'webkit'
			? { browser: 'webkit' as const }
			: { browser: 'chromium' as const };

export default defineConfig({
	server: { fs: { allow: [repoRoot] } },
	optimizeDeps: {
		include: ['mediabunny', 'gifenc', '@mediabunny/mp3-encoder', '@mediabunny/flac-encoder', '@mediabunny/aac-encoder']
	},
	test: {
		projects: [
			{ test: { name: 'unit', include: ['src/**/*.test.ts'], exclude: ['src/**/*.browser.test.ts'], environment: 'node' } },
			{
				server: { fs: { allow: [repoRoot] } },
				optimizeDeps: {
					include: ['mediabunny', 'gifenc', '@mediabunny/mp3-encoder', '@mediabunny/flac-encoder', '@mediabunny/aac-encoder']
				},
				test: {
					name: 'browser',
					include: ['src/**/*.browser.test.ts'],
					testTimeout: 120_000,
					api: { port: 63405, strictPort: true },
					browser: {
						enabled: true,
						headless: true,
						screenshotFailures: false,
						provider: playwright(which === 'chrome' ? { launchOptions: { channel: 'chrome' } } : {}),
						instances: [instance]
					}
				}
			}
		]
	}
});
