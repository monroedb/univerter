/**
 * Carrying EXIF across a re-encode (pure, unit-tested in Node).
 *
 * Re-encoding through a canvas or a WASM encoder drops all metadata. When "Remove metadata" is off we copy the
 * source's EXIF block (camera, date, GPS…) into JPEG, PNG and WebP outputs. The pixels we write are already
 * upright, so the Orientation tag is reset to 1 (otherwise viewers would rotate twice), the pixel-size tags are
 * updated, and the embedded thumbnail (IFD1, which would still be the old orientation and size) is unlinked.
 * AVIF outputs never carry metadata (that would mean rewriting the ISOBMFF item tables).
 */
import { ifdEntries, isTiff, tiffReader } from './containers.ts';

export interface Dimensions {
	readonly width: number;
	readonly height: number;
}

/** Copy of `tiff` with Orientation = 1, PixelX/YDimension = `size`, and no IFD1 (thumbnail). */
export function prepareExif(tiff: Uint8Array, size: Dimensions): Uint8Array | undefined {
	if (!isTiff(tiff)) return undefined;
	const t = new Uint8Array(tiff); // copy
	const r = tiffReader(t);
	const dv = new DataView(t.buffer, t.byteOffset, t.byteLength);
	const ifd0 = r.u32(4);
	const e0 = ifdEntries(t, r, ifd0);
	if (e0.length === 0) return undefined;
	for (const e of e0) if (e.tag === 0x0112 && e.type === 3) dv.setUint16(e.at + 8, 1, r.le);
	// Unlink IFD1 (thumbnail): next-IFD offset after the last IFD0 entry.
	const next = ifd0 + 2 + e0.length * 12;
	if (next + 4 <= t.length) dv.setUint32(next, 0, r.le);
	const exifPtr = e0.find((e) => e.tag === 0x8769);
	if (exifPtr) {
		for (const e of ifdEntries(t, r, r.u32(exifPtr.at + 8))) {
			if (e.tag !== 0xa002 && e.tag !== 0xa003) continue;
			const v = e.tag === 0xa002 ? size.width : size.height;
			if (e.type === 3 && v <= 0xffff) {
				dv.setUint16(e.at + 8, v, r.le);
				dv.setUint16(e.at + 10, 0, r.le);
			} else if (e.type === 4) dv.setUint32(e.at + 8, v, r.le);
		}
	}
	return t;
}

const EXIF_HEADER = [0x45, 0x78, 0x69, 0x66, 0, 0]; // "Exif\0\0"

/** Insert an APP1 Exif segment right after SOI (replacing any APP1 Exif already there). */
export function jpegWithExif(jpeg: Uint8Array, tiff: Uint8Array): Uint8Array {
	const segLen = 2 + EXIF_HEADER.length + tiff.length;
	if (segLen > 0xffff || jpeg[0] !== 0xff || jpeg[1] !== 0xd8) return jpeg; // too big for one APP1: keep pixels, drop EXIF
	// Skip a JFIF APP0 (it must stay first if present) and drop existing Exif APP1s.
	let p = 2;
	const head: Uint8Array[] = [jpeg.subarray(0, 2)];
	if (jpeg[p] === 0xff && jpeg[p + 1] === 0xe0) {
		const l = (jpeg[p + 2]! << 8) | jpeg[p + 3]!;
		head.push(jpeg.subarray(p, p + 2 + l));
		p += 2 + l;
	}
	while (jpeg[p] === 0xff && jpeg[p + 1] === 0xe1 && jpeg[p + 4] === 0x45 && jpeg[p + 5] === 0x78) p += 2 + ((jpeg[p + 2]! << 8) | jpeg[p + 3]!);
	const seg = new Uint8Array(2 + segLen);
	seg.set([0xff, 0xe1, segLen >> 8, segLen & 0xff, ...EXIF_HEADER]);
	seg.set(tiff, 2 + 2 + EXIF_HEADER.length);
	return concat([...head, seg, jpeg.subarray(p)]);
}

/** Insert an eXIf chunk before the first IDAT. */
export function pngWithExif(png: Uint8Array, tiff: Uint8Array): Uint8Array {
	let p = 8;
	while (p + 8 <= png.length) {
		const len = ((png[p]! << 24) | (png[p + 1]! << 16) | (png[p + 2]! << 8) | png[p + 3]!) >>> 0;
		const type = String.fromCharCode(...png.subarray(p + 4, p + 8));
		if (type === 'IDAT') return concat([png.subarray(0, p), pngChunk('eXIf', tiff), png.subarray(p)]);
		if (type === 'eXIf') return png; // already has one
		p += 12 + len;
	}
	return png;
}

/**
 * Add an EXIF chunk to a WebP, converting a simple file (VP8 / VP8L) to the extended format (VP8X) as needed.
 */
export function webpWithExif(webp: Uint8Array, tiff: Uint8Array, size: Dimensions): Uint8Array {
	const td = new TextDecoder('latin1');
	if (td.decode(webp.subarray(0, 4)) !== 'RIFF' || td.decode(webp.subarray(8, 12)) !== 'WEBP') return webp;
	const chunks: { type: string; data: Uint8Array }[] = [];
	for (let p = 12; p + 8 <= webp.length; ) {
		const type = td.decode(webp.subarray(p, p + 4));
		const len = (webp[p + 4]! | (webp[p + 5]! << 8) | (webp[p + 6]! << 16) | (webp[p + 7]! << 24)) >>> 0;
		chunks.push({ type, data: webp.subarray(p + 8, p + 8 + len) });
		p += 8 + len + (len & 1);
	}
	if (chunks.some((c) => c.type === 'EXIF')) return webp;
	let vp8x = chunks.find((c) => c.type === 'VP8X');
	if (!vp8x) {
		const hasAlpha =
			chunks.some((c) => c.type === 'ALPH') ||
			chunks.some((c) => c.type === 'VP8L' && c.data.length >= 5 && ((c.data[4]! >> 4) & 1) === 1);
		const d = new Uint8Array(10);
		d[0] = hasAlpha ? 0x10 : 0;
		const w = size.width - 1;
		const h = size.height - 1;
		d.set([w & 0xff, (w >> 8) & 0xff, (w >> 16) & 0xff, h & 0xff, (h >> 8) & 0xff, (h >> 16) & 0xff], 4);
		vp8x = { type: 'VP8X', data: d };
		chunks.unshift(vp8x);
	} else vp8x = { type: 'VP8X', data: new Uint8Array(vp8x.data) };
	vp8x.data[0]! |= 0x08; // EXIF flag
	chunks[chunks.findIndex((c) => c.type === 'VP8X')] = vp8x;
	// EXIF goes after the image data (and before XMP).
	const xmp = chunks.findIndex((c) => c.type === 'XMP ');
	chunks.splice(xmp < 0 ? chunks.length : xmp, 0, { type: 'EXIF', data: tiff });
	const parts: Uint8Array[] = [];
	for (const c of chunks) {
		const h = new Uint8Array(8);
		h.set([...c.type].map((ch) => ch.charCodeAt(0)));
		new DataView(h.buffer).setUint32(4, c.data.length, true);
		parts.push(h, c.data);
		if (c.data.length & 1) parts.push(new Uint8Array(1));
	}
	const body = concat(parts);
	const riff = new Uint8Array(12);
	riff.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
	new DataView(riff.buffer).setUint32(4, body.length + 4, true);
	return concat([riff, body]);
}

export function withExif(encoded: Uint8Array, target: 'jpg' | 'png' | 'webp' | 'avif', tiff: Uint8Array, size: Dimensions): Uint8Array {
	if (target === 'jpg') return jpegWithExif(encoded, tiff);
	if (target === 'png') return pngWithExif(encoded, tiff);
	if (target === 'webp') return webpWithExif(encoded, tiff, size);
	return encoded;
}

// ----------------------------------------------------------------------------------------------------- utils

export function concat(parts: readonly Uint8Array[]): Uint8Array {
	const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
	let o = 0;
	for (const p of parts) {
		out.set(p, o);
		o += p.length;
	}
	return out;
}

let crcTable: Int32Array | undefined;
export function crc32(buf: Uint8Array): number {
	crcTable ??= new Int32Array(256).map((_, n) => {
		let c = n;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		return c;
	});
	let c = -1;
	for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
	return (c ^ -1) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
	const out = new Uint8Array(12 + data.length);
	const dv = new DataView(out.buffer);
	dv.setUint32(0, data.length);
	for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
	out.set(data, 8);
	dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
	return out;
}
