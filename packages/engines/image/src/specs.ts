/**
 * Image converter specs (owned by the image engine agent, A4). One spec per output format; the engine loader
 * binds the target, so a single engine module serves every image conversion.
 */
import { defineConverter, type AnyConverterSpec, type FormatId, type OptionField, type Support } from '@univerter/core';
// size.ts is pure maths (no codecs), safe to import from the app shell.
import { peakMemoryForBytes, type RasterTarget as ImageTarget } from './size.ts';

const MB = 1024 * 1024;

/** Every raster engine runs in a worker on OffscreenCanvas + createImageBitmap (Chrome 69, Firefox 105, Safari 16.4). */
const canvasAvailable = async (): Promise<Support> =>
	typeof OffscreenCanvas === 'function' && typeof createImageBitmap === 'function'
		? { kind: 'native' }
		: { kind: 'unsupported', reason: 'This browser is too old for image conversion. Try a recent Chrome, Edge, Firefox or Safari.' };

const quality: OptionField = {
	kind: 'number',
	id: 'quality',
	label: 'Quality',
	default: 82,
	min: 1,
	max: 100,
	unit: '%',
	control: 'slider',
	help: 'Lower is smaller.'
};
const maxWidth: OptionField = {
	kind: 'number',
	id: 'maxWidth',
	label: 'Max width',
	default: 0,
	min: 1,
	max: 16384,
	unit: 'px',
	control: 'input',
	optional: true,
	help: 'Leave empty to keep the original size. Aspect ratio is kept.'
};
const maxHeight: OptionField = { ...maxWidth, id: 'maxHeight', label: 'Max height' } as OptionField;
const stripMetadata: OptionField = {
	kind: 'boolean',
	id: 'stripMetadata',
	label: 'Remove metadata (EXIF, GPS)',
	default: true,
	help: 'Off keeps EXIF (camera, date, location) in JPG, PNG and WebP files. AVIF never keeps it.'
};
const background: OptionField = {
	kind: 'select',
	id: 'background',
	label: 'Transparent areas',
	default: 'white',
	choices: [
		{ value: 'white', label: 'White' },
		{ value: 'black', label: 'Black' }
	],
	help: 'JPG has no transparency.'
};

const LABELS: Record<ImageTarget, string> = { png: 'PNG', jpg: 'JPG', webp: 'WebP', avif: 'AVIF' };
const RASTER_SOURCES: readonly FormatId[] = ['png', 'jpg', 'webp', 'avif', 'heic', 'bmp'];

function imageSpec(to: ImageTarget, extra: { description: string; options: OptionField[]; keywords?: string[]; featured?: boolean }) {
	return defineConverter({
		id: `image-to-${to}`,
		label: `Convert to ${LABELS[to]}`,
		description: extra.description,
		category: 'images',
		from: RASTER_SOURCES.filter((f) => f !== to),
		to,
		...(extra.featured ? { featured: true } : {}),
		keywords: extra.keywords ?? [],
		options: { fields: extra.options },
		// Decoded bitmap + canvas + pixel copy + encoder state per pixel; pixels guessed from bytes (the probe reads the real size).
		estimatePeakMemory: (bytes) => peakMemoryForBytes(bytes, to),
		available: canvasAvailable,
		engine: () => import('./engine.ts').then((m) => m.createImageEngine(to))
	});
}

/** MozJPEG (via @jsquash/jpeg). Loaded only when this option is on. */
const smallerJpg: OptionField = {
	kind: 'boolean',
	id: 'smallerJpg',
	label: 'Smaller JPG (slower)',
	default: false,
	help: 'Uses the MozJPEG encoder. Files are usually 25–35% smaller at the same quality (less for very grainy photos), but encoding is much slower: roughly 5–10× longer.'
};

export const imageToJpg = imageSpec('jpg', {
	description: 'Small, universal photos. Converts iPhone HEIC photos too.',
	options: [quality, smallerJpg, background, maxWidth, maxHeight, stripMetadata],
	keywords: ['heic to jpg', 'iphone photos', 'jpeg'],
	featured: true
});
export const imageToPng = imageSpec('png', {
	description: 'Lossless images with transparency.',
	options: [maxWidth, maxHeight, stripMetadata],
	keywords: ['heic to png', 'lossless']
});
export const imageToWebp = imageSpec('webp', {
	description: 'Smaller images for the web, with transparency.',
	options: [quality, { kind: 'boolean', id: 'lossless', label: 'Lossless', default: false, advanced: true }, maxWidth, maxHeight, stripMetadata]
});
export const imageToAvif = imageSpec('avif', {
	description: 'The smallest modern image format. Encoding is slower.',
	options: [
		{ ...quality, default: 60 } as OptionField,
		maxWidth,
		maxHeight,
		{
			kind: 'select',
			id: 'effort',
			label: 'Encoding speed',
			default: 'balanced',
			advanced: true,
			choices: [
				{ value: 'fast', label: 'Fast', hint: 'Bigger files' },
				{ value: 'balanced', label: 'Balanced' },
				{ value: 'small', label: 'Smallest file', hint: 'Several times slower, a few % smaller' }
			]
		},
		{ ...stripMetadata, help: 'AVIF files are always written without metadata.' } as OptionField
	]
});

export const svgToPng = defineConverter({
	id: 'svg-to-png',
	label: 'SVG to PNG',
	description: 'Render vector graphics to a PNG at any size.',
	category: 'images',
	from: ['svg'],
	to: 'png',
	// Rasterising SVG needs an <img>/canvas on the main thread (createImageBitmap can't decode SVG in workers).
	runsOn: 'main',
	keywords: ['vector', 'rasterize', 'icon'],
	available: async () =>
		typeof document !== 'undefined' && typeof OffscreenCanvas === 'function'
			? { kind: 'native' }
			: { kind: 'unsupported', reason: 'This browser is too old to rasterise SVG.' },
	// Tiny input, but the output canvas can be large: assume up to 4096 × 4096 RGBA ×3.
	estimatePeakMemory: () => 4096 * 4096 * 4 * 3 + 32 * MB,
	options: {
		fields: [
			{ kind: 'number', id: 'scale', label: 'Scale', default: 2, min: 0.25, max: 8, step: 0.25, unit: '×', control: 'slider' },
			{ ...maxWidth, label: 'Width', max: 16384, help: 'Exact output width in pixels. Overrides scale when set.' } as OptionField,
			{
				kind: 'select',
				id: 'background',
				label: 'Background',
				default: 'transparent',
				choices: [
					{ value: 'transparent', label: 'Transparent' },
					{ value: 'white', label: 'White' }
				]
			}
		]
	},
	engine: () => import('./engine.ts').then((m) => m.createSvgEngine())
});

export const gifToPng = defineConverter({
	id: 'gif-to-png',
	label: 'GIF to PNG frames',
	description: 'Every frame of a GIF as a PNG (or just the first one).',
	category: 'images',
	from: ['gif'],
	to: 'png',
	multiOutput: true,
	keywords: ['gif frames', 'extract frames'],
	options: {
		fields: [
			{
				kind: 'select',
				id: 'frames',
				label: 'Frames',
				default: 'all',
				choices: [
					{ value: 'all', label: 'All frames (zip)' },
					{ value: 'first', label: 'First frame only' }
				]
			}
		]
	},
	available: canvasAvailable,
	// One composited RGBA frame + canvas + PNG encoder; GIF compresses ~4-10 px per byte across all frames.
	estimatePeakMemory: (bytes) => bytes * 60 + 64 * MB,
	engine: () => import('./engine.ts').then((m) => m.createGifFramesEngine())
});

export const specs: readonly AnyConverterSpec[] = [imageToJpg, imageToPng, imageToWebp, imageToAvif, svgToPng, gifToPng];
