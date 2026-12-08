/**
 * Output validators for the converter suite. Each one checks the real thing, in Node, on the downloaded bytes:
 * magic bytes and pixel dimensions for images, container/codec/duration for audio and video (Mediabunny's demuxer),
 * page count and text for PDFs (pdf.js), parsing (and a value round trip) for data, zip entries for multi-file outputs.
 */
import { readFileSync } from 'node:fs';
import { expect } from '@playwright/test';
import { unzipSync } from 'fflate';
import { ALL_FORMATS, BufferSource, Input } from 'mediabunny';
import Papa from 'papaparse';
import { XMLParser } from 'fast-xml-parser';
import { parse as parseYaml } from 'yaml';
import type { FormatId } from '@univerter/core';
import { DATA_VALUES, fixture, GOLDEN, type Case } from './cases';

export interface Output {
	readonly name: string;
	readonly bytes: Uint8Array;
}

const ascii = (b: Uint8Array, start: number, end: number) => String.fromCharCode(...b.subarray(start, end));
const u16be = (b: Uint8Array, i: number) => (b[i]! << 8) | b[i + 1]!;
const u16le = (b: Uint8Array, i: number) => b[i]! | (b[i + 1]! << 8);
const u24le = (b: Uint8Array, i: number) => b[i]! | (b[i + 1]! << 8) | (b[i + 2]! << 16);
const u32be = (b: Uint8Array, i: number) => ((b[i]! << 24) >>> 0) + (b[i + 1]! << 16) + (b[i + 2]! << 8) + b[i + 3]!;
const u32le = (b: Uint8Array, i: number) => (b[i]! | (b[i + 1]! << 8) | (b[i + 2]! << 16)) + b[i + 3]! * 0x1000000;

export interface ImageInfo {
	format: 'png' | 'jpg' | 'webp' | 'avif' | 'gif' | 'bmp';
	width: number;
	height: number;
}

/** Sniff an image and read its pixel size from the header. Throws on anything that isn't a well-formed image. */
export function imageInfo(b: Uint8Array): ImageInfo {
	if (b[0] === 0x89 && ascii(b, 1, 4) === 'PNG') {
		expect(ascii(b, 12, 16), 'PNG starts with IHDR').toBe('IHDR');
		expect(ascii(b, b.length - 8, b.length - 4), 'PNG ends with IEND').toBe('IEND');
		return { format: 'png', width: u32be(b, 16), height: u32be(b, 20) };
	}
	if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
		expect([b[b.length - 2], b[b.length - 1]], 'JPEG ends with EOI').toEqual([0xff, 0xd9]);
		for (let i = 2; i < b.length - 9; ) {
			if (b[i] !== 0xff) throw new Error(`JPEG: bad marker at ${i}`);
			const marker = b[i + 1]!;
			if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
				return { format: 'jpg', height: u16be(b, i + 5), width: u16be(b, i + 7) };
			}
			i += 2 + u16be(b, i + 2);
		}
		throw new Error('JPEG: no SOF marker');
	}
	if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WEBP') {
		const chunk = ascii(b, 12, 16);
		if (chunk === 'VP8X') return { format: 'webp', width: u24le(b, 24) + 1, height: u24le(b, 27) + 1 };
		if (chunk === 'VP8L') {
			const bits = u32le(b, 21);
			return { format: 'webp', width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
		}
		if (chunk === 'VP8 ') return { format: 'webp', width: u16le(b, 26) & 0x3fff, height: u16le(b, 28) & 0x3fff };
		throw new Error(`WebP: unknown chunk ${chunk}`);
	}
	if (ascii(b, 4, 8) === 'ftyp' && /avif|avis|mif1/.test(ascii(b, 8, Math.min(b.length, 40)))) {
		const at = Buffer.from(b).indexOf('ispe');
		if (at < 0) throw new Error('AVIF: no ispe box');
		return { format: 'avif', width: u32be(b, at + 8), height: u32be(b, at + 12) };
	}
	if (ascii(b, 0, 6) === 'GIF89a' || ascii(b, 0, 6) === 'GIF87a') {
		expect(b[b.length - 1], 'GIF ends with the trailer').toBe(0x3b);
		return { format: 'gif', width: u16le(b, 6), height: u16le(b, 8) };
	}
	if (ascii(b, 0, 2) === 'BM') return { format: 'bmp', width: u32le(b, 18), height: Math.abs(u32le(b, 22) | 0) };
	throw new Error(`not an image (starts ${Buffer.from(b.subarray(0, 12)).toString('hex')})`);
}

/** Number of frames in a GIF (image descriptors), walking the block structure. */
export function gifFrames(b: Uint8Array): number {
	let i = 13;
	if (b[10]! & 0x80) i += 3 * (1 << ((b[10]! & 7) + 1));
	let frames = 0;
	while (i < b.length) {
		const block = b[i]!;
		if (block === 0x3b) break;
		if (block === 0x21) {
			i += 2;
			while (b[i]) i += b[i]! + 1;
			i++;
		} else if (block === 0x2c) {
			frames++;
			const packed = b[i + 9]!;
			i += 10;
			if (packed & 0x80) i += 3 * (1 << ((packed & 7) + 1));
			i++; // LZW min code size
			while (b[i]) i += b[i]! + 1;
			i++;
		} else throw new Error(`GIF: unexpected block 0x${block.toString(16)} at ${i}`);
	}
	return frames;
}

export interface MediaInfo {
	container: string;
	duration: number;
	video?: { codec: string | null; width: number; height: number };
	audio?: { codec: string | null; sampleRate: number; channels: number };
}

export async function mediaInfo(bytes: Uint8Array): Promise<MediaInfo> {
	const input = new Input({ source: new BufferSource(bytes), formats: ALL_FORMATS });
	const format = await input.getFormat();
	const v = await input.getPrimaryVideoTrack();
	const a = await input.getPrimaryAudioTrack();
	return {
		container: format.name,
		duration: await input.computeDuration(),
		...(v ? { video: { codec: v.codec, width: v.displayWidth, height: v.displayHeight } } : {}),
		...(a ? { audio: { codec: a.codec, sampleRate: a.sampleRate, channels: a.numberOfChannels } } : {})
	};
}

export async function pdfInfo(bytes: Uint8Array): Promise<{ pages: number; text: string; width: number; height: number }> {
	expect(ascii(bytes, 0, 5), 'PDF magic').toBe('%PDF-');
	const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
	const task = pdfjs.getDocument({ data: new Uint8Array(bytes), verbosity: 0 });
	const doc = await task.promise;
	let text = '';
	for (let p = 1; p <= doc.numPages; p++) {
		const page = await doc.getPage(p);
		text += (await page.getTextContent()).items.map((i) => ('str' in i ? i.str : '')).join(' ') + '\n';
	}
	const first = await doc.getPage(1);
	const [, , width, height] = first.view as [number, number, number, number];
	const pages = doc.numPages;
	await task.destroy();
	return { pages, text, width, height };
}

export function unzip(bytes: Uint8Array): Record<string, Uint8Array> {
	expect([bytes[0], bytes[1]], 'zip magic PK').toEqual([0x50, 0x4b]);
	return unzipSync(bytes);
}

const text = (b: Uint8Array) => new TextDecoder('utf-8', { fatal: true }).decode(b);
const near = (actual: number, expected: number, tolerance: number, what: string) =>
	expect(Math.abs(actual - expected), `${what}: ${actual} vs ${expected} (±${tolerance})`).toBeLessThanOrEqual(tolerance);

/** Source facts the validators compare against (fixtures are fixed, so these are measured once with ffprobe/sips). */
const SOURCE_SIZE: Partial<Record<FormatId, [number, number]>> = { png: [640, 480], jpg: [640, 480], webp: [640, 480], avif: [640, 480], heic: [640, 480], bmp: [640, 480], svg: [200, 100], gif: [64, 48] };
const SOURCE_DURATION: Partial<Record<FormatId, number>> = { mp3: 3, wav: 3, ogg: 3, flac: 3, m4a: 3, mp4: 3, webm: 2, mov: 3 };
const AUDIO_EXPECT: Record<string, { container: RegExp; codec: RegExp }> = {
	mp3: { container: /^MP3$/, codec: /^mp3$/ },
	wav: { container: /^WAVE$/, codec: /^pcm-s16$/ },
	ogg: { container: /^Ogg$/, codec: /^opus$/ },
	flac: { container: /^FLAC$/, codec: /^flac$/ },
	m4a: { container: /^MP4$/, codec: /^aac$/ }
};

/**
 * Validate one converter's output with its default options. `out` is what the row's Download button gave: the file
 * itself, or `<base>.zip` for several outputs.
 */
export async function validateOutput(c: Case, out: Output): Promise<string> {
	const { route, spec } = c;
	const base = c.fixture!.split('/').pop()!.replace(/\.[^.]+$/, '');
	const ext = route.to === 'md' ? 'md' : route.to;
	const golden = GOLDEN[route.slug];

	// Multi-output converters: a zip named after the input, or the single file when there was only one output.
	if (spec.id === 'gif-to-png') {
		expect(out.name).toBe(`${base}.zip`);
		const entries = unzip(out.bytes);
		const names = Object.keys(entries).sort();
		const frames = gifFrames(readFileSync(fixture(c.fixture!)));
		expect(names).toHaveLength(frames);
		for (const n of names) expect(imageInfo(entries[n]!)).toEqual({ format: 'png', width: 64, height: 48 });
		return `${names.length} PNG frames, 64×48`;
	}
	if (spec.id === 'pdf-to-png' || spec.id === 'pdf-to-jpg') {
		expect(out.name).toBe(`${base}.zip`);
		const entries = unzip(out.bytes);
		const names = Object.keys(entries).sort();
		expect(names).toHaveLength(3);
		for (const n of names) {
			expect(n).toMatch(new RegExp(`\\.${route.to}$`));
			// Letter (612 × 792 pt) at the default 150 dpi.
			const info = imageInfo(entries[n]!);
			expect(info.format).toBe(route.to);
			near(info.width, 1275, 2, `${n} width`);
			near(info.height, 1650, 2, `${n} height`);
		}
		return `${names.length} pages, 1275×1650`;
	}

	expect(out.name).toBe(`${base}.${ext}`);
	if (golden) {
		let want = readFileSync(fixture(golden), 'utf8');
		// report.md is the "Include images" golden; with images off (the default) a picture is its alt-text placeholder.
		if (spec.id === 'docx-to-md') want = want.replace(/!\[([^\]]*)\]\(images\/[^)]+\)/g, '*[$1]*');
		expect(text(out.bytes)).toBe(want);
		if (spec.category !== 'data') return 'matches golden output';
	}

	switch (spec.category) {
		case 'images': {
			const info = imageInfo(out.bytes);
			expect(info.format).toBe(route.to);
			const [w, h] = SOURCE_SIZE[route.from]!;
			const scale = spec.id === 'svg-to-png' ? 2 : 1; // SVG default scale 2×
			expect([info.width, info.height]).toEqual([w * scale, h * scale]);
			return `${info.format} ${info.width}×${info.height}`;
		}
		case 'audio': {
			const info = await mediaInfo(out.bytes);
			const want = AUDIO_EXPECT[route.to]!;
			expect(info.container).toMatch(want.container);
			expect(info.audio?.codec ?? '').toMatch(want.codec);
			expect(info.video).toBeUndefined();
			near(info.duration, SOURCE_DURATION[route.from]!, 0.15, 'duration');
			return `${info.container}/${info.audio!.codec} ${info.audio!.sampleRate} Hz ×${info.audio!.channels}, ${info.duration.toFixed(2)} s`;
		}
		case 'video': {
			if (route.to === 'gif') {
				const info = imageInfo(out.bytes);
				expect(info.format).toBe('gif');
				// Default width 480 px, aspect kept (640 × 360 source); default 12 fps over the clip (≤ 10 s).
				expect([info.width, info.height]).toEqual([480, 270]);
				const frames = gifFrames(out.bytes);
				near(frames, SOURCE_DURATION[route.from]! * 12, 3, 'GIF frames');
				return `GIF 480×270, ${frames} frames`;
			}
			const info = await mediaInfo(out.bytes);
			near(info.duration, c.variant ? 2 : SOURCE_DURATION[route.from]!, 0.2, 'duration');
			if (route.to === 'mp3') {
				expect(info.container).toBe('MP3');
				expect(info.video).toBeUndefined();
				return `MP3 ${info.duration.toFixed(2)} s`;
			}
			// Default "Keep original" size; HEVC iPhone clip is 1280 × 720; the portrait clip displays as 360 × 640.
			const size = c.variant === 'hevc' ? [1280, 720] : c.variant === 'portrait' ? [360, 640] : [640, 360];
			expect([info.video!.width, info.video!.height]).toEqual(size);
			if (route.to === 'mp4') {
				expect(info.container).toBe('MP4');
				expect(info.video!.codec).toBe('avc');
				expect(info.audio?.codec).toBe('aac');
			} else {
				expect(info.container).toBe('WebM');
				expect(info.video!.codec).toMatch(/^vp[89]$/);
				expect(info.audio?.codec).toBe('opus');
			}
			return `${info.container} ${info.video!.codec}+${info.audio?.codec} ${info.video!.width}×${info.video!.height}, ${info.duration.toFixed(2)} s`;
		}
		case 'documents': {
			if (spec.id === 'pdf-to-txt') {
				// Plain text: the engine's own output in Node, byte for byte (tests/lib/pdf-node.ts).
				const { nodeConvert } = await import('./pdf-node');
				expect(text(out.bytes)).toBe((await nodeConvert(c.fixture!, { target: 'txt', ocr: 'ask' })).text);
				return 'matches the engine (Node) byte for byte';
			}
			if (route.to === 'pdf') {
				const info = await pdfInfo(out.bytes);
				expect(info.pages).toBeGreaterThanOrEqual(1);
				// sample.md's first heading and a table cell must be real text in the PDF; A4 by default.
				const src = readFileSync(fixture(c.fixture!), 'utf8');
				const heading = src.match(/^#\s+(.+)$/m)![1]!.replace(/[*_`]/g, '');
				expect(info.text.replace(/\s+/g, ' ')).toContain(heading.split(' ').slice(0, 2).join(' '));
				near(info.width, 595.28, 1, 'A4 width (pt)');
				return `PDF ${info.pages} page(s), A4, text extractable`;
			}
			const t = text(out.bytes);
			expect(t.trim().length).toBeGreaterThan(20);
			return `${t.length} chars`;
		}
		case 'data': {
			const t = text(out.bytes);
			let parsed: unknown;
			if (route.to === 'json') parsed = JSON.parse(t);
			else if (route.to === 'yaml') parsed = parseYaml(t);
			else if (route.to === 'xml') {
				expect(t.trimStart().startsWith('<?xml') || t.trimStart().startsWith('<')).toBe(true);
				parsed = new XMLParser({ ignoreAttributes: false, parseTagValue: false, parseAttributeValue: false }).parse(t);
			} else if (route.to === 'csv') {
				const res = Papa.parse<string[]>(t.replace(/^﻿/, ''), { skipEmptyLines: true });
				expect(res.errors, 'CSV parses cleanly').toEqual([]);
				const width = res.data[0]!.length;
				for (const r of res.data) expect(r.length, 'every CSV row has the header width').toBe(width);
				parsed = res.data;
			}
			// The source's values survive the conversion (a round trip through the target format).
			const flat = JSON.stringify(parsed);
			for (const v of DATA_VALUES[route.from] ?? []) expect(flat, `"${v}" survives ${route.slug}`).toContain(JSON.stringify(v).slice(1, -1));
			return golden ? 'matches golden output, parses' : `parses as ${route.to}, values kept`;
		}
	}
}
