// End-to-end tests. Servers are always started fresh (never reused), so a run never tests a stale build or an
// HMR-enabled dev server. Web servers start in order: dev (5175), then a fresh production build + `vite preview`
// (4175), then serve-build.mjs on the same build (4410), which applies static/_headers rule by rule (strict CSP on
// workers, COOP/COEP, gzip) like the real static host.
//
// Projects:
// - dev: `*.dev.spec.ts` (queue behaviour driven by the dev-only `dev-copy` converter) against the dev server, one test
//   at a time, with HMR off (UNIVERTER_E2E=1, see vite.config.ts) so engine edits elsewhere can't reload the page.
// - preview: the original app/smoke/offline specs against `vite preview` (system Chrome).
// - prod-chrome / prod-firefox / prod-webkit: `*.prod.spec.ts` (every converter, 30-file batch, offline, no-network)
//   against serve-build in system Chrome, Playwright Firefox and Playwright WebKit (our proxy for Safari, which can't be
//   automated without the user enabling Remote Automation). prod-chrome also runs `*.large.spec.ts` (memory / large
//   files; generated at test time; opt-in with UNIVERTER_LARGE=1 because it takes minutes and GBs of temp space).
// - mobile-iphone (WebKit) / mobile-pixel (Chrome): `*.mobile.spec.ts`, real device viewports, touch and UA.
// Port 4400 is left for a developer's own preview server (serve-build.mjs's default): never used here.
import { defineConfig, devices } from '@playwright/test';

const DEV = 5175;
const PREVIEW = 4175;
const PROD = 4410;
const prod = `http://localhost:${PROD}`;
const PROD_SPECS = /\.prod\.spec\.ts$/;

export default defineConfig({
	testDir: 'tests',
	timeout: 120_000,
	expect: { timeout: 15_000 },
	fullyParallel: false,
	workers: 3,
	retries: 0,
	reporter: [['list']],
	outputDir: 'test-results',
	// System Chrome for the Chromium projects (no Chromium download); `channel` is set per project because Playwright
	// merges `use` and an `undefined` channel would not clear a global one for Firefox/WebKit.
	use: {
		headless: true,
		acceptDownloads: true,
		viewport: { width: 1440, height: 900 }
	},
	projects: [
		{ name: 'dev', testMatch: /\.dev\.spec\.ts$/, workers: 1, use: { channel: 'chrome', baseURL: `http://localhost:${DEV}` } },
		{ name: 'preview', testIgnore: /\.(dev|prod|mobile|large)\.spec\.ts$/, use: { channel: 'chrome', baseURL: `http://localhost:${PREVIEW}` } },
		{ name: 'prod-chrome', testMatch: /\.(prod|large)\.spec\.ts$/, use: { channel: 'chrome', baseURL: prod } },
		// Firefox saves a downloaded WebP/AVIF/SVG/XML and then opens it in a new tab ("viewable internally" types), and
		// Playwright then never reports the download. Turning that off makes them plain downloads, like every other type.
		{
			name: 'prod-firefox',
			testMatch: PROD_SPECS,
			use: { baseURL: prod, browserName: 'firefox', launchOptions: { firefoxUserPrefs: { 'browser.download.viewableInternally.enabledTypes': '' } } }
		},
		{ name: 'prod-webkit', testMatch: PROD_SPECS, use: { baseURL: prod, browserName: 'webkit' } },
		{ name: 'mobile-iphone', testMatch: /\.mobile\.spec\.ts$/, use: { ...devices['iPhone 15'], baseURL: prod } },
		{ name: 'mobile-pixel', testMatch: /\.mobile\.spec\.ts$/, use: { ...devices['Pixel 7'], baseURL: prod, channel: 'chrome' } }
	],
	webServer: [
		{
			command: `UNIVERTER_E2E=1 npm run dev -- --port ${DEV} --strictPort`,
			url: `http://localhost:${DEV}/`,
			reuseExistingServer: false,
			timeout: 120_000
		},
		{
			command: `npm run build && npm run preview -- --port ${PREVIEW} --strictPort`,
			url: `http://localhost:${PREVIEW}/`,
			reuseExistingServer: false,
			timeout: 300_000
		},
		{
			command: `node scripts/serve-build.mjs build --port ${PROD}`,
			url: `${prod}/`,
			reuseExistingServer: false,
			timeout: 60_000
		}
	]
});
