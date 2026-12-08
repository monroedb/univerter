/**
 * Format catalogue: every file format Univerter reads or writes, with detection helpers.
 * UI-free and engine-agnostic (docs/DECISIONS.md D3).
 */

export type Category = 'documents' | 'images' | 'audio' | 'video' | 'data';

export interface CategoryInfo {
	readonly id: Category;
	readonly label: string;
	readonly description: string;
}

export const CATEGORIES: readonly CategoryInfo[] = [
	{ id: 'documents', label: 'Documents', description: 'PDF, Markdown, Word, HTML and text.' },
	{ id: 'images', label: 'Images', description: 'PNG, JPG, WebP, AVIF, HEIC, SVG and GIF.' },
	{ id: 'audio', label: 'Audio', description: 'MP3, WAV, OGG, FLAC and M4A.' },
	{ id: 'video', label: 'Video', description: 'MP4, WebM, MOV, GIF and audio extraction.' },
	{ id: 'data', label: 'Data', description: 'CSV, JSON, YAML, XML and Excel.' }
];

export type FormatId =
	// documents
	| 'pdf'
	| 'md'
	| 'txt'
	| 'docx'
	| 'html'
	| 'pptx'
	// Old binary PowerPoint: recognised only so the app can say "save it as .pptx first" (D23).
	| 'ppt'
	// images
	| 'png'
	| 'jpg'
	| 'webp'
	| 'avif'
	| 'heic'
	| 'svg'
	| 'gif'
	| 'bmp'
	// audio
	| 'mp3'
	| 'wav'
	| 'ogg'
	| 'flac'
	| 'm4a'
	// video
	| 'mp4'
	| 'webm'
	| 'mov'
	// data
	| 'csv'
	| 'json'
	| 'yaml'
	| 'xml'
	| 'xlsx'
	// containers produced by the app (multi-file outputs)
	| 'zip';

export interface FormatInfo {
	readonly id: FormatId;
	/** Human label, e.g. "Markdown". */
	readonly label: string;
	/** Canonical MIME type for outputs. */
	readonly mime: string;
	/** Other MIME types seen on inputs (browsers disagree, e.g. `audio/x-wav`). */
	readonly mimeAliases?: readonly string[];
	/** File extensions without the dot; the first is canonical for outputs. */
	readonly extensions: readonly string[];
	/** Primary category for grouping in the UI. */
	readonly category: Category;
	/** URL slug used in `/convert/<from>-to-<to>/` routes. Defaults to `id`. */
	readonly slug?: string;
}

const F = (info: FormatInfo): FormatInfo => info;

export const FORMATS: Readonly<Record<FormatId, FormatInfo>> = {
	pdf: F({ id: 'pdf', label: 'PDF', mime: 'application/pdf', extensions: ['pdf'], category: 'documents' }),
	md: F({
		id: 'md',
		label: 'Markdown',
		mime: 'text/markdown',
		mimeAliases: ['text/x-markdown'],
		extensions: ['md', 'markdown', 'mdown', 'mkd'],
		category: 'documents',
		slug: 'markdown'
	}),
	txt: F({ id: 'txt', label: 'Plain text', mime: 'text/plain', extensions: ['txt', 'text'], category: 'documents' }),
	docx: F({
		id: 'docx',
		label: 'Word (DOCX)',
		mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
		extensions: ['docx'],
		category: 'documents'
	}),
	html: F({ id: 'html', label: 'HTML', mime: 'text/html', extensions: ['html', 'htm', 'xhtml'], category: 'documents' }),
	pptx: F({
		id: 'pptx',
		label: 'PowerPoint (PPTX)',
		mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
		extensions: ['pptx'],
		category: 'documents'
	}),
	ppt: F({ id: 'ppt', label: 'PowerPoint 97–2003 (PPT)', mime: 'application/vnd.ms-powerpoint', extensions: ['ppt', 'pps'], category: 'documents' }),

	png: F({ id: 'png', label: 'PNG', mime: 'image/png', extensions: ['png'], category: 'images' }),
	jpg: F({
		id: 'jpg',
		label: 'JPG',
		mime: 'image/jpeg',
		mimeAliases: ['image/pjpeg', 'image/jpg'],
		extensions: ['jpg', 'jpeg', 'jpe', 'jfif'],
		category: 'images'
	}),
	webp: F({ id: 'webp', label: 'WebP', mime: 'image/webp', extensions: ['webp'], category: 'images' }),
	avif: F({ id: 'avif', label: 'AVIF', mime: 'image/avif', extensions: ['avif'], category: 'images' }),
	heic: F({
		id: 'heic',
		label: 'HEIC',
		mime: 'image/heic',
		mimeAliases: ['image/heif', 'image/heic-sequence', 'image/heif-sequence'],
		extensions: ['heic', 'heif', 'hif'],
		category: 'images'
	}),
	svg: F({ id: 'svg', label: 'SVG', mime: 'image/svg+xml', extensions: ['svg'], category: 'images' }),
	gif: F({ id: 'gif', label: 'GIF', mime: 'image/gif', extensions: ['gif'], category: 'images' }),
	bmp: F({ id: 'bmp', label: 'BMP', mime: 'image/bmp', mimeAliases: ['image/x-ms-bmp'], extensions: ['bmp'], category: 'images' }),

	mp3: F({ id: 'mp3', label: 'MP3', mime: 'audio/mpeg', mimeAliases: ['audio/mp3'], extensions: ['mp3'], category: 'audio' }),
	wav: F({
		id: 'wav',
		label: 'WAV',
		mime: 'audio/wav',
		mimeAliases: ['audio/x-wav', 'audio/wave', 'audio/vnd.wave'],
		extensions: ['wav', 'wave'],
		category: 'audio'
	}),
	ogg: F({ id: 'ogg', label: 'OGG', mime: 'audio/ogg', mimeAliases: ['application/ogg'], extensions: ['ogg', 'oga', 'opus'], category: 'audio' }),
	flac: F({ id: 'flac', label: 'FLAC', mime: 'audio/flac', mimeAliases: ['audio/x-flac'], extensions: ['flac'], category: 'audio' }),
	m4a: F({
		id: 'm4a',
		label: 'M4A (AAC)',
		mime: 'audio/mp4',
		mimeAliases: ['audio/x-m4a', 'audio/m4a', 'audio/aac'],
		extensions: ['m4a', 'aac'],
		category: 'audio'
	}),

	mp4: F({ id: 'mp4', label: 'MP4', mime: 'video/mp4', extensions: ['mp4', 'm4v'], category: 'video' }),
	webm: F({ id: 'webm', label: 'WebM', mime: 'video/webm', extensions: ['webm'], category: 'video' }),
	mov: F({ id: 'mov', label: 'MOV', mime: 'video/quicktime', extensions: ['mov', 'qt'], category: 'video' }),

	csv: F({ id: 'csv', label: 'CSV', mime: 'text/csv', mimeAliases: ['application/csv'], extensions: ['csv', 'tsv'], category: 'data' }),
	json: F({ id: 'json', label: 'JSON', mime: 'application/json', extensions: ['json'], category: 'data' }),
	yaml: F({
		id: 'yaml',
		label: 'YAML',
		mime: 'application/yaml',
		mimeAliases: ['text/yaml', 'application/x-yaml', 'text/x-yaml'],
		extensions: ['yaml', 'yml'],
		category: 'data'
	}),
	xml: F({ id: 'xml', label: 'XML', mime: 'application/xml', mimeAliases: ['text/xml'], extensions: ['xml'], category: 'data' }),
	xlsx: F({
		id: 'xlsx',
		label: 'Excel (XLSX)',
		mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
		extensions: ['xlsx'],
		category: 'data'
	}),

	zip: F({ id: 'zip', label: 'ZIP archive', mime: 'application/zip', mimeAliases: ['application/x-zip-compressed'], extensions: ['zip'], category: 'documents' })
};

export const FORMAT_IDS = Object.keys(FORMATS) as FormatId[];

const byExtension = new Map<string, FormatId>();
const byMime = new Map<string, FormatId>();
for (const f of Object.values(FORMATS)) {
	for (const ext of f.extensions) byExtension.set(ext, f.id);
	byMime.set(f.mime, f.id);
	for (const m of f.mimeAliases ?? []) byMime.set(m, f.id);
}

/**
 * File types people commonly drop that Univerter recognises but can't convert (yet). They are not formats of the app
 * (nothing reads or writes them); they only let the queue say "PowerPoint files aren't supported yet" instead of
 * "can't tell what kind of file this is". A type that gets a real `FORMATS` entry is found there first.
 */
export interface KnownUnsupported {
	/** Plain name used in "<name> files aren't supported yet". */
	readonly name: string;
	readonly extensions: readonly string[];
	readonly mimes?: readonly string[];
}

export const KNOWN_UNSUPPORTED: readonly KnownUnsupported[] = [
	{
		name: 'PowerPoint',
		extensions: ['pptx', 'ppt', 'pptm', 'ppsx', 'pps', 'potx', 'pot'],
		mimes: ['application/vnd.openxmlformats-officedocument.presentationml.presentation', 'application/vnd.ms-powerpoint']
	},
	{ name: 'Keynote', extensions: ['key'], mimes: ['application/vnd.apple.keynote', 'application/x-iwork-keynote-sffkey'] },
	{ name: 'OpenDocument presentation', extensions: ['odp'], mimes: ['application/vnd.oasis.opendocument.presentation'] },
	{ name: 'OpenDocument text', extensions: ['odt'], mimes: ['application/vnd.oasis.opendocument.text'] },
	{ name: 'OpenDocument spreadsheet', extensions: ['ods'], mimes: ['application/vnd.oasis.opendocument.spreadsheet'] },
	{ name: 'Pages', extensions: ['pages'], mimes: ['application/vnd.apple.pages', 'application/x-iwork-pages-sffpages'] },
	{ name: 'Numbers', extensions: ['numbers'], mimes: ['application/vnd.apple.numbers', 'application/x-iwork-numbers-sffnumbers'] },
	{ name: 'Word 97–2003 (.doc)', extensions: ['doc', 'dot'], mimes: ['application/msword'] },
	{ name: 'Excel 97–2003 (.xls)', extensions: ['xls', 'xlt'], mimes: ['application/vnd.ms-excel'] },
	{ name: 'Rich Text (RTF)', extensions: ['rtf'], mimes: ['application/rtf', 'text/rtf'] },
	{ name: 'EPUB', extensions: ['epub'], mimes: ['application/epub+zip'] },
	{ name: 'TIFF', extensions: ['tif', 'tiff'], mimes: ['image/tiff'] },
	{ name: 'Photoshop', extensions: ['psd'], mimes: ['image/vnd.adobe.photoshop'] }
];

/** A recognised-but-unsupported file type by extension, then MIME type; undefined for truly unknown files. */
export function knownUnsupported(name: string, mime = ''): KnownUnsupported | undefined {
	const ext = extensionOf(name);
	const type = mime.split(';')[0]!.trim().toLowerCase();
	return (
		(ext ? KNOWN_UNSUPPORTED.find((k) => k.extensions.includes(ext)) : undefined) ??
		(type ? KNOWN_UNSUPPORTED.find((k) => k.mimes?.includes(type)) : undefined)
	);
}

export function formatInfo(id: FormatId): FormatInfo {
	return FORMATS[id];
}

export function isFormatId(value: string): value is FormatId {
	return Object.hasOwn(FORMATS, value);
}

/** Canonical output extension, without the dot. */
export function extensionFor(id: FormatId): string {
	return FORMATS[id].extensions[0] ?? id;
}

export function slugFor(id: FormatId): string {
	return FORMATS[id].slug ?? id;
}

/** Lower-cased extension of a file name without the dot, or '' (dotfiles like `.env` have none). */
export function extensionOf(name: string): string {
	const base = name.split(/[/\\]/).pop() ?? name;
	const dot = base.lastIndexOf('.');
	return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
}

export function formatFromExtension(name: string): FormatId | undefined {
	return byExtension.get(extensionOf(name));
}

export function formatFromMime(mime: string): FormatId | undefined {
	return byMime.get(mime.split(';')[0]!.trim().toLowerCase());
}

const ascii = (bytes: Uint8Array, start: number, text: string): boolean => {
	if (bytes.length < start + text.length) return false;
	for (let i = 0; i < text.length; i++) if (bytes[start + i] !== text.charCodeAt(i)) return false;
	return true;
};

/**
 * Detect a format from the first bytes of a file (pass at least 64). Used when the extension and MIME type are
 * missing or wrong, e.g. a pasted screenshot named "image" or a file saved without an extension.
 * ZIP-based formats (docx/xlsx) can't be told apart by magic bytes alone, so they return undefined here.
 */
export function formatFromMagic(head: Uint8Array): FormatId | undefined {
	const b = head;
	if (ascii(b, 0, '%PDF-')) return 'pdf';
	if (b[0] === 0x89 && ascii(b, 1, 'PNG')) return 'png';
	if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
	if (ascii(b, 0, 'GIF87a') || ascii(b, 0, 'GIF89a')) return 'gif';
	if (ascii(b, 0, 'BM') && b.length > 14) return 'bmp';
	if (ascii(b, 0, 'RIFF') && ascii(b, 8, 'WEBP')) return 'webp';
	if (ascii(b, 0, 'RIFF') && ascii(b, 8, 'WAVE')) return 'wav';
	if (ascii(b, 0, 'OggS')) return 'ogg';
	if (ascii(b, 0, 'fLaC')) return 'flac';
	if (ascii(b, 0, 'ID3') || (b[0] === 0xff && b[1] !== undefined && (b[1] & 0xe0) === 0xe0 && (b[1] & 0x06) !== 0)) return 'mp3';
	if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'webm';
	if (ascii(b, 4, 'ftyp')) {
		const brand = String.fromCharCode(...b.slice(8, 12));
		if (['avif', 'avis'].includes(brand)) return 'avif';
		if (['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1'].includes(brand)) return 'heic';
		if (brand === 'qt  ') return 'mov';
		if (['M4A ', 'M4B '].includes(brand)) return 'm4a';
		return 'mp4';
	}
	// Text formats: sniff the first non-whitespace characters.
	const text = new TextDecoder('utf-8', { fatal: false }).decode(b.slice(0, 256)).replace(/^﻿/, '').trimStart();
	if (/^<svg[\s>]/i.test(text) || (/^<\?xml/i.test(text) && /<svg[\s>]/i.test(text))) return 'svg';
	if (/^<!doctype html|^<html[\s>]/i.test(text)) return 'html';
	if (/^<\?xml/i.test(text)) return 'xml';
	if (/^[[{]/.test(text)) return 'json';
	return undefined;
}

/**
 * Best-effort detection: extension first (users name files on purpose), then MIME type, then magic bytes.
 * `head` is optional; pass the first bytes when the other two fail.
 */
export function detectFormat(name: string, mime: string, head?: Uint8Array): FormatId | undefined {
	return formatFromExtension(name) ?? (mime ? formatFromMime(mime) : undefined) ?? (head ? formatFromMagic(head) : undefined);
}
