/**
 * Cheap header reads (pure, no decoding): format sniffing, pixel dimensions, EXIF orientation and where the EXIF
 * block lives. Used for memory estimates, orientation fallbacks and metadata preservation. Unit-tested in Node.
 */

export type SniffedFormat = 'png' | 'jpg' | 'gif' | 'webp' | 'bmp' | 'avif' | 'heic' | 'svg';

export interface ImageInfo {
	readonly format: SniffedFormat;
	/** Stored (pre-orientation) size, when the header says. */
	readonly width?: number;
	readonly height?: number;
	/** EXIF orientation 1-8 (JPEG/PNG/WebP), or the equivalent of HEIF irot/imir. 1 when absent. */
	readonly orientation: number;
	/** The TIFF block of the EXIF metadata ("II*\0" / "MM\0*" …), when present. */
	readonly exif?: Uint8Array;
	/** True for HEIF/AVIF files that only hold an image sequence (no still image item). */
	readonly sequenceOnly?: boolean;
	/** Number of frames when cheaply known (GIF is counted by the frame decoder instead). */
	readonly animated?: boolean;
}

const ascii = (b: Uint8Array, at: number, s: string) => {
	if (at + s.length > b.length) return false;
	for (let i = 0; i < s.length; i++) if (b[at + i] !== s.charCodeAt(i)) return false;
	return true;
};
const str = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));
const u16be = (b: Uint8Array, at: number) => ((b[at]! << 8) | b[at + 1]!) >>> 0;
const u16le = (b: Uint8Array, at: number) => (b[at]! | (b[at + 1]! << 8)) >>> 0;
const u24le = (b: Uint8Array, at: number) => (b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16)) >>> 0;
const u32be = (b: Uint8Array, at: number) => ((b[at]! << 24) | (b[at + 1]! << 16) | (b[at + 2]! << 8) | b[at + 3]!) >>> 0;
const u32le = (b: Uint8Array, at: number) => (b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16) | (b[at + 3]! << 24)) >>> 0;

export function sniffFormat(b: Uint8Array): SniffedFormat | undefined {
	if (b.length >= 8 && b[0] === 0x89 && ascii(b, 1, 'PNG')) return 'png';
	if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
	if (ascii(b, 0, 'GIF87a') || ascii(b, 0, 'GIF89a')) return 'gif';
	if (ascii(b, 0, 'RIFF') && ascii(b, 8, 'WEBP')) return 'webp';
	if (ascii(b, 0, 'BM') && b.length > 26) return 'bmp';
	if (ascii(b, 4, 'ftyp')) {
		const brands = ftypBrands(b);
		if (brands.some((x) => x === 'avif' || x === 'avis')) return 'avif';
		if (brands.some((x) => ['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1', 'heif'].includes(x))) return 'heic';
	}
	const head = new TextDecoder().decode(b.subarray(0, 1024)).replace(/^﻿/, '').trimStart();
	if (/^<svg[\s>]/i.test(head) || (/^<(\?xml|!--|!DOCTYPE)/i.test(head) && /<svg[\s>]/i.test(head))) return 'svg';
	return undefined;
}

function ftypBrands(b: Uint8Array): string[] {
	const size = u32be(b, 0);
	const end = Math.min(b.length, size || b.length);
	const out = [str(b, 8, 4)];
	for (let p = 16; p + 4 <= end; p += 4) out.push(str(b, p, 4));
	return out;
}

/** Read what we can from the header. Returns undefined when the bytes aren't a known image format. */
export function readImageInfo(b: Uint8Array): ImageInfo | undefined {
	const format = sniffFormat(b);
	switch (format) {
		case 'png':
			return readPng(b);
		case 'jpg':
			return readJpeg(b);
		case 'gif':
			return { format, width: u16le(b, 6), height: u16le(b, 8), orientation: 1 };
		case 'webp':
			return readWebp(b);
		case 'bmp': {
			const w = u32le(b, 18) | 0;
			const h = u32le(b, 22) | 0;
			return { format, width: Math.abs(w), height: Math.abs(h), orientation: 1 };
		}
		case 'avif':
		case 'heic':
			return readHeif(b, format);
		case 'svg':
			return { format, orientation: 1 };
		default:
			return undefined;
	}
}

// ------------------------------------------------------------------------------------------------------- PNG

function readPng(b: Uint8Array): ImageInfo {
	let width: number | undefined;
	let height: number | undefined;
	let exif: Uint8Array | undefined;
	let animated = false;
	for (let p = 8; p + 8 <= b.length; ) {
		const len = u32be(b, p);
		const type = str(b, p + 4, 4);
		const data = p + 8;
		if (type === 'IHDR') {
			width = u32be(b, data);
			height = u32be(b, data + 4);
		} else if (type === 'eXIf' && data + len <= b.length) exif = stripExifPrefix(b.subarray(data, data + len));
		else if (type === 'acTL') animated = true;
		else if (type === 'IDAT' || type === 'IEND') break;
		p = data + len + 4;
	}
	return { format: 'png', width, height, orientation: exif ? exifOrientation(exif) : 1, exif, animated } as ImageInfo;
}

/**
 * True when a PNG's chunk chain reaches IEND inside the file. A cut-off PNG doesn't, and browsers disagree on it:
 * Chrome's decoder rejects it, Firefox and Safari decode the rows that are there and leave the rest blank, which
 * would silently produce a partial image (found by the cross-browser e2e suite).
 */
export function pngComplete(b: Uint8Array): boolean {
	for (let p = 8; p + 12 <= b.length; ) {
		if (str(b, p + 4, 4) === 'IEND') return true;
		p += 12 + u32be(b, p);
	}
	return false;
}

// ------------------------------------------------------------------------------------------------------ JPEG

function readJpeg(b: Uint8Array): ImageInfo {
	let width: number | undefined;
	let height: number | undefined;
	let exif: Uint8Array | undefined;
	let p = 2;
	while (p + 4 <= b.length) {
		if (b[p] !== 0xff) {
			p++;
			continue;
		}
		const m = b[p + 1]!;
		if (m === 0xff) {
			p++;
			continue;
		}
		if (m === 0xd8 || (m >= 0xd0 && m <= 0xd7) || m === 0x01) {
			p += 2;
			continue;
		}
		if (m === 0xd9 || m === 0xda) break;
		const len = u16be(b, p + 2);
		const data = p + 4;
		if (m === 0xe1 && !exif && ascii(b, data, 'Exif\0') && data + len - 2 <= b.length) exif = b.subarray(data + 6, data + len - 2);
		// SOF0-15 except DHT (C4), JPG (C8), DAC (CC)
		if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc && data + 5 <= b.length) {
			height = u16be(b, data + 1);
			width = u16be(b, data + 3);
		}
		p = data + len - 2;
	}
	return { format: 'jpg', width, height, orientation: exif ? exifOrientation(exif) : 1, exif } as ImageInfo;
}

// ------------------------------------------------------------------------------------------------------ WebP

function readWebp(b: Uint8Array): ImageInfo {
	let width: number | undefined;
	let height: number | undefined;
	let exif: Uint8Array | undefined;
	let animated = false;
	for (let p = 12; p + 8 <= b.length; ) {
		const type = str(b, p, 4);
		const len = u32le(b, p + 4);
		const d = p + 8;
		if (type === 'VP8X') {
			animated = (b[d]! & 0x02) !== 0;
			width = u24le(b, d + 4) + 1;
			height = u24le(b, d + 7) + 1;
		} else if (type === 'VP8 ' && width === undefined && d + 10 <= b.length) {
			width = u16le(b, d + 6) & 0x3fff;
			height = u16le(b, d + 8) & 0x3fff;
		} else if (type === 'VP8L' && width === undefined && d + 5 <= b.length) {
			const bits = u32le(b, d + 1);
			width = (bits & 0x3fff) + 1;
			height = ((bits >>> 14) & 0x3fff) + 1;
		} else if (type === 'EXIF' && d + len <= b.length) exif = stripExifPrefix(b.subarray(d, d + len));
		p = d + len + (len & 1);
	}
	return { format: 'webp', width, height, orientation: exif ? exifOrientation(exif) : 1, exif, animated } as ImageInfo;
}

// ------------------------------------------------------------------------------------------- HEIF / AVIF (ISOBMFF)

interface Box {
	readonly type: string;
	readonly start: number;
	/** Payload start (after size/type, and after version/flags for full boxes when the caller skips them). */
	readonly data: number;
	readonly end: number;
}

function* boxes(b: Uint8Array, start: number, end: number): Generator<Box> {
	let p = start;
	while (p + 8 <= end) {
		let size = u32be(b, p);
		const type = str(b, p + 4, 4);
		let data = p + 8;
		if (size === 1) {
			if (p + 16 > end) return;
			size = u32be(b, p + 8) * 2 ** 32 + u32be(b, p + 12);
			data = p + 16;
		} else if (size === 0) size = end - p;
		if (size < 8 || p + size > end) {
			// Truncated box: yield what we have so headers at the start still parse.
			yield { type, start: p, data, end: Math.min(end, p + Math.max(size, 8)) };
			return;
		}
		yield { type, start: p, data, end: p + size };
		p += size;
	}
}

/** First child box of `type`. 'meta' is a full box: its children start after 4 bytes of version/flags. */
const child = (b: Uint8Array, parent: Box, type: string) => {
	for (const x of boxes(b, parent.data + (parent.type === 'meta' ? 4 : 0), parent.end)) if (x.type === type) return x;
	return undefined;
};

function readHeif(b: Uint8Array, format: 'avif' | 'heic'): ImageInfo {
	let meta: Box | undefined;
	for (const x of boxes(b, 0, b.length)) if (x.type === 'meta') meta = x;
	if (!meta) return { format, orientation: 1, sequenceOnly: true };
	const pitm = child(b, meta, 'pitm');
	if (!pitm) return { format, orientation: 1, sequenceOnly: true };
	const pv = b[pitm.data]!;
	const primary = pv === 0 ? u16be(b, pitm.data + 4) : u32be(b, pitm.data + 4);

	// Item types (iinf/infe) → find the Exif item that describes the primary image.
	const types = new Map<number, string>();
	const iinf = child(b, meta, 'iinf');
	if (iinf) {
		const v = b[iinf.data]!;
		const first = iinf.data + 4 + (v === 0 ? 2 : 4);
		for (const infe of boxes(b, first, iinf.end)) {
			if (infe.type !== 'infe') continue;
			const iv = b[infe.data]!;
			if (iv < 2) continue;
			const id = iv === 2 ? u16be(b, infe.data + 4) : u32be(b, infe.data + 4);
			const typeAt = infe.data + 4 + (iv === 2 ? 2 : 4) + 2;
			types.set(id, str(b, typeAt, 4));
		}
	}
	// Item references: cdsc (content describes) Exif → primary.
	let exifId: number | undefined;
	const iref = child(b, meta, 'iref');
	if (iref) {
		const v = b[iref.data]!;
		for (const r of boxes(b, iref.data + 4, iref.end)) {
			const idSize = v === 0 ? 2 : 4;
			const rd = (at: number) => (idSize === 2 ? u16be(b, at) : u32be(b, at));
			const from = rd(r.data);
			const count = u16be(b, r.data + idSize);
			for (let i = 0; i < count; i++) {
				const to = rd(r.data + idSize + 2 + i * idSize);
				if (r.type === 'cdsc' && to === primary && types.get(from) === 'Exif') exifId = from;
			}
		}
	}
	if (exifId === undefined) for (const [id, t] of types) if (t === 'Exif') exifId = id;

	// Properties of the primary item: ispe (size), irot / imir (orientation).
	let width: number | undefined;
	let height: number | undefined;
	let rot = 0;
	let mirror: number | undefined;
	const iprp = child(b, meta, 'iprp');
	const ipco = iprp && child(b, iprp, 'ipco');
	const ipma = iprp && child(b, iprp, 'ipma');
	if (ipco && ipma) {
		const props = [...boxes(b, ipco.data, ipco.end)];
		const v = b[ipma.data]!;
		const flags = b[ipma.data + 3]! & 1;
		let p = ipma.data + 4;
		const n = u32be(b, p);
		p += 4;
		for (let i = 0; i < n && p < ipma.end; i++) {
			const id = v < 1 ? u16be(b, p) : u32be(b, p);
			p += v < 1 ? 2 : 4;
			const count = b[p++]!;
			for (let j = 0; j < count; j++) {
				const idx = flags ? u16be(b, p) & 0x7fff : b[p]! & 0x7f;
				p += flags ? 2 : 1;
				if (id !== primary || idx === 0) continue;
				const prop = props[idx - 1];
				if (!prop) continue;
				if (prop.type === 'ispe') {
					width = u32be(b, prop.data + 4);
					height = u32be(b, prop.data + 8);
				} else if (prop.type === 'irot') rot = b[prop.data]! & 3;
				else if (prop.type === 'imir') mirror = b[prop.data]! & 1;
			}
		}
	}

	let exif: Uint8Array | undefined;
	if (exifId !== undefined) {
		const raw = heifItemData(b, meta, exifId);
		// Exif item payload: 4-byte offset to the TIFF header, then (usually) "Exif\0\0", then TIFF.
		if (raw && raw.length > 8) exif = stripExifPrefix(raw.subarray(4 + Math.min(u32be(raw, 0), raw.length - 4)));
	}
	return { format, width, height, orientation: heifOrientation(rot, mirror), exif } as ImageInfo;
}

/**
 * For a HEIF file that has both a still image (meta) and an image-sequence track (moov), return a copy with the
 * track hidden (box renamed to 'free'), so decoders that choke on the sequence (libheif 1.23 rejects Apple's
 * .heics tracks) can still read the still image. Undefined when there's nothing to hide.
 */
export function hideSequenceTrack(b: Uint8Array): Uint8Array | undefined {
	let meta = false;
	let moov: Box | undefined;
	for (const x of boxes(b, 0, b.length)) {
		if (x.type === 'meta') meta = true;
		if (x.type === 'moov') moov = x;
	}
	if (!meta || !moov) return undefined;
	const copy = b.slice();
	const put = (at: number, s: string) => copy.set([...s].map((c) => c.charCodeAt(0)), at);
	put(moov.start + 4, 'free');
	// The sequence brands (msf1, hevc) would make a reader look for the track: present it as a still-image file.
	const ftypEnd = Math.min(copy.length, u32be(copy, 0));
	if (str(copy, 4, 4) === 'ftyp') {
		put(8, 'heic');
		for (let p = 16; p + 4 <= ftypEnd; p += 4) {
			const brand = str(copy, p, 4);
			if (brand === 'msf1') put(p, 'mif1');
			else if (brand === 'hevc') put(p, 'heic');
		}
	}
	return copy;
}

/** irot is counter-clockwise quarter turns; imir 0 = vertical axis (left↔right)… mapped to EXIF orientation. */
export function heifOrientation(rotCcw: number, mirror: number | undefined): number {
	// EXIF: 1 normal, 2 mirror H, 3 rot 180, 4 mirror V, 5 transpose, 6 rot 90 CW, 7 transverse, 8 rot 270 CW.
	if (mirror === undefined) return [1, 8, 3, 6][rotCcw & 3]!;
	// HEIF applies rotation first, then mirroring. imir axis 0 = vertical axis → horizontal flip.
	const flipH = mirror === 0;
	const table = flipH ? [2, 7, 4, 5] : [4, 5, 2, 7];
	return table[rotCcw & 3]!;
}

function heifItemData(b: Uint8Array, meta: Box, itemId: number): Uint8Array | undefined {
	const iloc = child(b, meta, 'iloc');
	if (!iloc) return undefined;
	const v = b[iloc.data]!;
	let p = iloc.data + 4;
	const s1 = b[p]!;
	const s2 = b[p + 1]!;
	p += 2;
	const offsetSize = s1 >> 4;
	const lengthSize = s1 & 15;
	const baseOffsetSize = s2 >> 4;
	const indexSize = v === 1 || v === 2 ? s2 & 15 : 0;
	const rd = (n: number) => {
		let x = 0;
		for (let i = 0; i < n; i++) x = x * 256 + b[p + i]!;
		p += n;
		return x;
	};
	const count = v < 2 ? rd(2) : rd(4);
	for (let i = 0; i < count && p < iloc.end; i++) {
		const id = v < 2 ? rd(2) : rd(4);
		const method = v === 1 || v === 2 ? rd(2) & 15 : 0;
		rd(2); // data_reference_index
		const base = rd(baseOffsetSize);
		const extents = rd(2);
		const parts: Uint8Array[] = [];
		for (let e = 0; e < extents; e++) {
			if (indexSize) rd(indexSize);
			const off = rd(offsetSize);
			const len = rd(lengthSize);
			if (id !== itemId) continue;
			if (method === 0) parts.push(b.subarray(base + off, Math.min(b.length, base + off + len)));
			else if (method === 1) {
				const idat = child(b, meta, 'idat');
				if (idat) parts.push(b.subarray(idat.data + base + off, Math.min(idat.end, idat.data + base + off + len)));
			}
		}
		if (id === itemId) {
			if (parts.length === 1) return parts[0];
			const total = parts.reduce((n, x) => n + x.length, 0);
			const out = new Uint8Array(total);
			let o = 0;
			for (const x of parts) out.set(x, (o += x.length) - x.length);
			return out;
		}
	}
	return undefined;
}

// ------------------------------------------------------------------------------------------------------ EXIF

/** Drop a leading "Exif\0\0" (some writers put it in PNG/WebP/HEIF payloads) so the block starts at the TIFF header. */
export function stripExifPrefix(b: Uint8Array): Uint8Array | undefined {
	let x = b;
	if (ascii(x, 0, 'Exif\0\0')) x = x.subarray(6);
	return isTiff(x) ? x : undefined;
}

export const isTiff = (b: Uint8Array) => b.length >= 8 && ((b[0] === 0x49 && b[1] === 0x49 && b[2] === 42 && b[3] === 0) || (b[0] === 0x4d && b[1] === 0x4d && b[2] === 0 && b[3] === 42));

export interface TiffReader {
	readonly le: boolean;
	u16(at: number): number;
	u32(at: number): number;
}

export function tiffReader(t: Uint8Array): TiffReader {
	const le = t[0] === 0x49;
	return {
		le,
		u16: (at) => (le ? u16le(t, at) : u16be(t, at)),
		u32: (at) => (le ? u32le(t, at) : u32be(t, at))
	};
}

/** Offsets of IFD entries (12-byte records) for the IFD at `ifd`. Bounds-checked. */
export function ifdEntries(t: Uint8Array, r: TiffReader, ifd: number): { tag: number; type: number; count: number; at: number }[] {
	if (ifd < 8 || ifd + 2 > t.length) return [];
	const n = r.u16(ifd);
	const out = [];
	for (let i = 0; i < n; i++) {
		const at = ifd + 2 + i * 12;
		if (at + 12 > t.length) break;
		out.push({ tag: r.u16(at), type: r.u16(at + 2), count: r.u32(at + 4), at });
	}
	return out;
}

export function exifOrientation(t: Uint8Array): number {
	if (!isTiff(t)) return 1;
	const r = tiffReader(t);
	const e = ifdEntries(t, r, r.u32(4)).find((x) => x.tag === 0x0112);
	const v = e ? r.u16(e.at + 8) : 1;
	return v >= 1 && v <= 8 ? v : 1;
}

/** True when the EXIF block has a GPS IFD with at least one entry. */
export function exifHasGps(t: Uint8Array): boolean {
	if (!isTiff(t)) return false;
	const r = tiffReader(t);
	const e = ifdEntries(t, r, r.u32(4)).find((x) => x.tag === 0x8825);
	return !!e && ifdEntries(t, r, r.u32(e.at + 8)).length > 0;
}

/** Orientations 5-8 swap width and height. */
export const swapsAxes = (orientation: number) => orientation >= 5 && orientation <= 8;
