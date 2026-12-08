/**
 * The audio/video browser-support matrix (docs/DECISIONS.md D4), as data. `docs/av-support-matrix.md` embeds the
 * tables rendered from this file; a unit test keeps the two in sync.
 *
 * "tested" = run by this package's browser tests (src/*.browser.test.ts) on macOS in Chrome 158, Playwright Firefox
 * 159 and Playwright WebKit 27.2 (2026-12-06). Playwright WebKit is close to, but not identical with, Safari.
 * "docs" = from browser documentation / platform behaviour, not verified here.
 */
export type Engine = 'webcodecs' | 'mediabunny' | 'wasm' | 'gifenc' | 'unsupported';
export type Evidence = 'tested' | 'docs';
export type Browser = 'chrome' | 'firefox' | 'safari';

export interface Cell {
	readonly engine: Engine;
	readonly evidence: Evidence;
	readonly note?: string;
}

export interface Row {
	readonly format: string;
	readonly codecs: string;
	/** Container handled by Mediabunny in every case. */
	readonly cells: Readonly<Record<Browser, Cell>>;
}

const t = (engine: Engine, note?: string): Cell => (note ? { engine, evidence: 'tested', note } : { engine, evidence: 'tested' });
const d = (engine: Engine, note?: string): Cell => (note ? { engine, evidence: 'docs', note } : { engine, evidence: 'docs' });
const all = (c: Cell): Record<Browser, Cell> => ({ chrome: c, firefox: c, safari: c });

/** Decoding inputs (demux is always Mediabunny). */
export const INPUTS: readonly Row[] = [
	{ format: 'MP3', codecs: 'MP3', cells: all(t('webcodecs')) },
	{ format: 'WAV', codecs: 'PCM 8/16/24/32-bit, float', cells: all(t('mediabunny', 'PCM is read by Mediabunny itself, no decoder needed')) },
	{ format: 'OGG', codecs: 'Opus', cells: all(t('webcodecs')) },
	{ format: 'OGG', codecs: 'Vorbis', cells: all(t('webcodecs')) },
	{ format: 'FLAC', codecs: 'FLAC', cells: all(t('webcodecs')) },
	{ format: 'M4A', codecs: 'AAC', cells: all(t('webcodecs')) },
	{
		format: 'MP4',
		codecs: 'H.264 + AAC',
		cells: {
			chrome: t('webcodecs', 'Chromium builds without proprietary codecs (some Linux distros) lack H.264/AAC (docs)'),
			firefox: t('webcodecs'),
			safari: t('webcodecs')
		}
	},
	{ format: 'WebM', codecs: 'VP9 + Opus', cells: all(t('webcodecs')) },
	{ format: 'WebM', codecs: 'VP8 + Vorbis', cells: all(t('webcodecs')) },
	{ format: 'MOV', codecs: 'H.264 + AAC', cells: all(t('webcodecs')) },
	{
		format: 'MOV',
		codecs: 'HEVC + AAC (iPhone)',
		cells: {
			chrome: t('webcodecs', 'Tested on macOS. Needs hardware HEVC decode: Windows also needs a supported GPU, Linux usually has none (docs)'),
			firefox: t('unsupported', '“This browser can’t decode HEVC video (common in iPhone MOV files).” Future LGPL ffmpeg fallback'),
			safari: t('webcodecs')
		}
	},
	{ format: 'Any video', codecs: 'rotation flag (portrait phone video)', cells: all(t('mediabunny', 'Rotation honoured: portrait stays portrait in MP4, WebM and GIF')) }
];

/** Encoding outputs (mux is always Mediabunny). */
export const OUTPUTS: readonly Row[] = [
	{ format: 'MP3', codecs: 'MP3', cells: all(t('wasm', 'LAME 3.100 (LGPL) via @mediabunny/mp3-encoder; no browser encodes MP3')) },
	{ format: 'WAV', codecs: 'PCM 16/24-bit, 32-bit float', cells: all(t('mediabunny', 'Mediabunny’s PCM writer')) },
	{ format: 'OGG', codecs: 'Opus (48 kHz)', cells: all(t('webcodecs')) },
	{ format: 'FLAC', codecs: 'FLAC', cells: all(t('wasm', 'libFLAC (BSD) via @mediabunny/flac-encoder; no browser has a FLAC AudioEncoder')) },
	{
		format: 'M4A',
		codecs: 'AAC',
		cells: {
			chrome: t('webcodecs', 'Tested on macOS (also Windows, docs). Linux Chromium has no AAC encoder: falls back to the WASM encoder (docs)'),
			firefox: t('wasm', 'FFmpeg AAC encoder (LGPL, no GPL parts) via @mediabunny/aac-encoder'),
			safari: t('webcodecs')
		}
	},
	{
		format: 'MP4',
		codecs: 'H.264 + AAC',
		cells: {
			chrome: t('webcodecs', 'Linux needs OS/hardware H.264 encode support, else “can’t encode H.264 video” (docs). AAC as M4A'),
			firefox: t('webcodecs', 'Tested on macOS (VideoToolbox). Linux needs the OpenH264 plugin or VA-API (docs). AAC via WASM'),
			safari: t('webcodecs')
		}
	},
	{
		format: 'WebM',
		codecs: 'VP9 (VP8 if no VP9) + Opus',
		cells: {
			chrome: t('webcodecs', 'libvpx; 1 min of 1080p in ~7 s'),
			firefox: t('webcodecs', 'Software VP9 is slow: 1 min of 1080p took ~190 s and overshot the bitrate ~2x'),
			safari: t('webcodecs', 'Playwright WebKit; Safari’s VP9 encoder availability may depend on macOS version (docs)')
		}
	},
	{ format: 'GIF', codecs: 'GIF89a, 256 colours per frame', cells: all(t('gifenc', 'Frames decoded by WebCodecs, quantised and encoded by gifenc (MIT)')) }
];

const ENGINE_LABEL: Record<Engine, string> = {
	webcodecs: 'Native WebCodecs',
	mediabunny: 'Mediabunny (JS)',
	wasm: 'WASM encoder',
	gifenc: 'gifenc (JS)',
	unsupported: '**Unsupported**'
};

function cell(c: Cell): string {
	const base = `${ENGINE_LABEL[c.engine]} · *${c.evidence === 'tested' ? 'tested' : 'from documentation'}*`;
	return c.note ? `${base}<br>${c.note}` : base;
}

export function renderTable(rows: readonly Row[]): string {
	const head = '| Format | Codecs | Chrome / Edge | Firefox | Safari |\n|---|---|---|---|---|';
	const body = rows.map((r) => `| ${r.format} | ${r.codecs} | ${cell(r.cells.chrome)} | ${cell(r.cells.firefox)} | ${cell(r.cells.safari)} |`);
	return [head, ...body].join('\n');
}

export function renderMatrix(): string {
	return `### Inputs (decoding)\n\n${renderTable(INPUTS)}\n\n### Outputs (encoding)\n\n${renderTable(OUTPUTS)}\n`;
}
