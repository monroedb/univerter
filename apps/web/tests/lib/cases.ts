/**
 * Every converter route, enumerated from the app's own registry (the engine spec modules that
 * src/lib/registry.ts imports), with a fixture and a validator for each. A new converter or a new input format shows
 * up as a "no fixture" case that fails until a fixture is added here. The converter suite also checks this list
 * against the built app's /sitemap.xml, so it can't drift from what users get.
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Registry, type AnyConverterSpec, type FormatId, type RouteEntry } from '@univerter/core';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
export const fixture = (p: string) => join(ROOT, 'fixtures', p);

/** The engine spec modules the app registers, read from registry.ts so a new engine package is picked up. */
const registrySource = readFileSync(join(ROOT, 'apps/web/src/lib/registry.ts'), 'utf8');
const specModules = [...registrySource.matchAll(/from\s+'(@univerter\/engine-[\w-]+\/specs)'/g)].map((m) => m[1]!);
const loaded = await Promise.all(specModules.map((m) => import(m) as Promise<{ specs: readonly AnyConverterSpec[] }>));
export const registry = new Registry(loaded.flatMap((m) => m.specs));

/** Converters whose browser QA is deferred (none at the moment). */
export const DEFERRED = new Set<string>();

/**
 * One public fixture per input format (fixtures/<category>/public/, all synthetic or public domain; see their
 * SOURCES.md). Never your own files in fixtures/<category>/local/.
 */
export const FIXTURES: Partial<Record<FormatId, string>> = {
	// images: 640 × 480 photo in every raster format
	png: 'images/public/photo.png',
	jpg: 'images/public/photo-exif-gps.jpg',
	webp: 'images/public/photo.webp',
	avif: 'images/public/photo.avif',
	heic: 'images/public/photo.heic',
	bmp: 'images/public/photo.bmp',
	svg: 'images/public/drawing.svg', // 200 × 100
	gif: 'images/public/animated.gif', // 64 × 48, 6 frames
	// audio: 3 s stereo tone
	mp3: 'audio/public/tone-stereo-44k.mp3',
	wav: 'audio/public/tone-stereo-44k.wav',
	ogg: 'audio/public/tone-stereo-44k-vorbis.ogg',
	flac: 'audio/public/tone-stereo-44k.flac',
	m4a: 'audio/public/tone-stereo-44k-aac.m4a',
	// video: 640 × 360
	mp4: 'video/public/h264-aac-360p.mp4', // 3 s
	webm: 'video/public/vp9-opus-360p.webm', // 2 s
	mov: 'video/public/h264-aac-360p.mov', // 3 s
	// documents
	docx: 'docs/public/report.docx',
	html: 'docs/public/page.html',
	md: 'docs/public/sample.md',
	pdf: 'pdf/public/running-header-footer.pdf', // 3 Letter pages
	pptx: 'pptx/public/titles-lists.pptx', // 5 made-up slides (fixtures/pptx/public/src/build.mjs)
	// data
	csv: 'data/public/people.csv',
	json: 'data/public/catalog.json',
	yaml: 'data/public/config.yaml',
	xml: 'data/public/library.xml',
	xlsx: 'data/public/workbook.xlsx'
};

/** Exact golden outputs (default options) where the engines' own tests keep one. */
export const GOLDEN: Record<string, string> = {
	'csv-to-json': 'data/public/expected/people.json',
	'csv-to-yaml': 'data/public/expected/people.yaml',
	'csv-to-xml': 'data/public/expected/people.xml',
	'json-to-csv': 'data/public/expected/catalog.csv',
	'json-to-xml': 'data/public/expected/catalog.xml',
	'json-to-yaml': 'data/public/expected/catalog.yaml',
	'xml-to-json': 'data/public/expected/library.json',
	'xml-to-csv': 'data/public/expected/library.csv',
	'yaml-to-json': 'data/public/expected/config.json',
	'xlsx-to-json': 'data/public/expected/workbook.json',
	'xlsx-to-csv': 'data/public/expected/workbook-People.csv',
	'pdf-to-markdown': 'pdf/public/running-header-footer.expected.md',
	'pptx-to-markdown': 'pptx/public/titles-lists.expected.md',
	'pptx-to-txt': 'pptx/public/titles-lists.expected.txt',
	'docx-to-markdown': 'docs/public/expected/report.md',
	'html-to-markdown': 'docs/public/expected/page.md',
	'markdown-to-html': 'docs/public/expected/sample.html'
};

/** Strings each data fixture holds that must survive any conversion (cell values, text, unicode). */
export const DATA_VALUES: Partial<Record<FormatId, string[]>> = {
	csv: ['00123', 'São Paulo', 'Bjørn Ek', '北京', "Dara O'Neil", '+353 21 000 0000'],
	json: ['A-001', 'Linen shirt', 'Wool socks', '00300', 'Gift card & wrap'],
	yaml: ['univerter-demo', 'ana@example.com', 'Bjørn', 'nightly', '01234'],
	xml: ['The Left Hand of Darkness', 'Ursula K. Le Guin', 'Albert Camus', '0441478123'],
	xlsx: ['00123', 'Ana']
};

export interface Case {
	/** Unique test title part: the route slug, plus " · <variant>" for extra cases. */
	readonly id: string;
	readonly route: RouteEntry;
	readonly spec: AnyConverterSpec;
	/** Path under fixtures/, or undefined: a "no fixture" failure. */
	readonly fixture?: string;
	readonly deferred: boolean;
	/** Extra cases: what is special about the input (changes the validator's expectations). */
	readonly variant?: 'hevc' | 'portrait';
	/** Inputs that must NOT convert, in every browser: the row must end with this readable reason. */
	readonly mustFail?: RegExp;
}

export const CASES: readonly Case[] = registry.routes().map((route) => {
	const spec = registry.require(route.converterId);
	return { id: route.slug, route, spec, fixture: FIXTURES[route.from], deferred: DEFERRED.has(spec.id) };
});

function extra(slug: string, label: string, fixturePath: string, more: Partial<Case>): Case {
	const route = registry.route(slug);
	if (!route) throw new Error(`extra case "${label}": no route ${slug}`);
	return { id: `${slug} · ${label}`, route, spec: registry.require(route.converterId), fixture: fixturePath, deferred: false, ...more };
}

/** Inputs one fixture per format never hits: browser-dependent codecs, rotation, and damaged or unusable files. */
export const EXTRA_CASES: readonly Case[] = [
	extra('mov-to-mp4', 'HEVC iPhone video', 'video/public/hevc-aac-720p-iphone-like.mov', { variant: 'hevc' }),
	extra('mov-to-webm', 'portrait (90° rotation)', 'video/public/portrait-rotated-90.mov', { variant: 'portrait' }),
	extra('mp4-to-mp3', 'video without sound', 'video/public/no-audio-240p.mp4', { mustFail: /no sound/i }),
	// mediabunny 1.66.3 (pinned until Dec 10, docs/DECISIONS.md known issues) reads this truncated MP4 as having no video
	// track; with 1.66.5 restore /damaged|can't be read|corrupt/i.
	extra('mp4-to-webm', 'damaged', 'video/public/damaged-truncated.mp4', { mustFail: /no video track/i }),
	extra('flac-to-mp3', 'damaged', 'audio/public/damaged-truncated.flac', { mustFail: /damaged|can't be read|corrupt/i }),
	extra('png-to-jpg', 'damaged (truncated)', 'images/public/damaged-truncated.png', { mustFail: /damaged|can't be read|corrupt/i }),
	extra('jpg-to-png', 'damaged (noise)', 'images/public/damaged.jpg', { mustFail: /damaged|can't be read|corrupt/i }),
	extra('pdf-to-png', 'password-protected', 'docs/public/encrypted.pdf', { mustFail: /password/i }),
	extra('pdf-to-jpg', 'not really a PDF', 'docs/public/not-a-pdf.pdf', { mustFail: /damaged|not a pdf|can't be read/i }),
	extra('pdf-to-markdown', 'password-protected', 'docs/public/encrypted.pdf', { mustFail: /password/i }),
	extra('pdf-to-markdown', 'not really a PDF', 'docs/public/not-a-pdf.pdf', { mustFail: /damaged|not a pdf|can't be read/i }),
	extra('pdf-to-markdown', 'truncated', 'docs/public/truncated.pdf', { mustFail: /damaged|incomplete/i }),
	extra('pdf-to-txt', 'password-protected', 'docs/public/encrypted.pdf', { mustFail: /password/i }),
	extra('pptx-to-markdown', 'damaged', 'pptx/public/damaged.pptx', { mustFail: /damaged|incomplete/i }),
	extra('pptx-to-markdown', 'password-protected', 'pptx/public/password.pptx', { mustFail: /password-protected/i }),
	extra('pptx-to-txt', 'damaged', 'pptx/public/damaged.pptx', { mustFail: /damaged|incomplete/i }),
	extra('json-to-csv', 'invalid JSON', 'data/public/invalid.json', { mustFail: /syntax error/i })
];

/**
 * Conversions a browser can't do, with the reason the app must show instead (a clear "unsupported" /
 * "needs the fallback engine" row, never a silent failure). Keyed by Playwright project → route slug. Filled from
 * real runs; everything not listed must convert and validate. See docs/browser-support.md.
 */
export const KNOWN_UNSUPPORTED: Record<string, Record<string, RegExp>> = {
	'prod-chrome': {},
	// Firefox has no HEVC decoder (docs/av-support-matrix.md); a future LGPL ffmpeg fallback would cover it.
	'prod-firefox': { 'mov-to-mp4 · HEVC iPhone video': /can't decode HEVC/ },
	'prod-webkit': {}
};
