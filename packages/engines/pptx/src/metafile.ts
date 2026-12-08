/**
 * Windows metafiles (WMF, EMF): the previews PowerPoint keeps for OLE objects (Equation Editor 3.0 and MathType
 * equations, embedded Excel / Word objects) and some pasted pictures. We never render vector drawing; we read two
 * things out of the records:
 *
 *  - **text**: every text-out record with its position, font and per-character advances, plus the thin lines and
 *    filled bars (fraction bars). These become positioned text items, glyphs and rules in slide points, so the PDF
 *    engine's equation rebuilder and line builder read them exactly as they read the same equation in a PDF;
 *  - **an embedded bitmap** (a DIB drawn by StretchDIBits / BitBlt) for "Include images".
 */
import { fontInfoFromName, type Glyph, type Rule, type TextItem } from '@univerter/engine-pdf-md/shared';
import { mapSymbolByte, symbolEncoded } from './chars.ts';
import type { Box } from './model.ts';

export interface MetaText {
	/** Text items in the target box's coordinates (points, top-down). */
	items: TextItem[];
	glyphs: Glyph[];
	rules: Rule[];
	/**
	 * Some record drew its characters far apart (MathType writes every "=" of an equation in one record): the
	 * positions, not the record order, carry the structure, so the text may read scrambled. Equations from such a
	 * preview are not trusted.
	 */
	scattered?: boolean;
}

export interface Dib {
	/** RGBA pixels, top-down. */
	rgba: Uint8Array;
	width: number;
	height: number;
}

export interface MetaContent {
	text: MetaText;
	/** The largest embedded bitmap: a DIB, or an embedded JPEG / PNG stream. */
	bitmap?: { dib?: Dib; encoded?: { bytes: Uint8Array; type: string }; area: number };
	/** The drawing's logical extent (for the bitmap's share of it). */
	extent: number;
}

interface Font {
	height: number;
	italic: boolean;
	bold: boolean;
	face: string;
	charset: number;
}

interface RawText {
	x: number;
	y: number;
	codes: number[];
	/** Already-decoded text (EMF wide strings). */
	str?: string;
	dx: number[];
	font: Font | null;
	align: number;
	/** Text colour (#rrggbb). */
	color?: string;
}

interface RawLine {
	x0: number;
	y0: number;
	x1: number;
	y1: number;
	fill?: boolean;
	/** The drawn points (lines, polylines, polygons); a rectangle has none. */
	pts?: Array<[number, number]>;
	/** Pen colour (null: no outline) and width in logical units, brush colour (null: no fill). */
	stroke?: string | null;
	penW?: number;
	brush?: string | null;
}

/** Pen / brush / text colour state while reading records. */
interface Gdi {
	pen: { color: string | null; width: number };
	brush: string | null;
	text: string;
}
const colorref = (b: Uint8Array, o: number) => `#${[b[o]!, b[o + 1]!, b[o + 2]!].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
const styled = (l: RawLine, g: Gdi): RawLine => ({ ...l, stroke: g.pen.color, penW: g.pen.width, brush: g.brush });

const TA_UPDATECP = 1;
const TA_RIGHT = 2;
const TA_CENTER = 6;
const TA_BOTTOM = 8;
const TA_BASELINE = 24;

/** LOGFONT charset → the code page its 8-bit text is in (Windows GDI's mapping). */
const CHARSET_ENCODING: Record<number, string> = {
	0: 'windows-1252', // ANSI
	1: 'windows-1252', // DEFAULT
	77: 'macintosh', // MAC
	128: 'shift_jis',
	129: 'euc-kr', // HANGUL
	134: 'gbk', // GB2312
	136: 'big5',
	161: 'windows-1253', // GREEK
	162: 'windows-1254', // TURKISH
	163: 'windows-1258', // VIETNAMESE
	177: 'windows-1255', // HEBREW
	178: 'windows-1256', // ARABIC
	186: 'windows-1257', // BALTIC
	204: 'windows-1251', // RUSSIAN
	222: 'windows-874', // THAI
	238: 'windows-1250', // EASTEUROPE
	255: 'windows-1252' // OEM: close enough for the characters equations use
};
const decoders = new Map<string, TextDecoder>();
/** 8-bit text in the font's code page (Greek fonts write σ as 0xF3, which Latin-1 would read as "ó"). */
function decodeCharset(codes: number[], charset: number): string {
	const enc = CHARSET_ENCODING[charset] ?? 'windows-1252';
	let d = decoders.get(enc);
	if (!d) {
		try {
			d = new TextDecoder(enc);
		} catch {
			d = new TextDecoder('windows-1252');
		}
		decoders.set(enc, d);
	}
	return d.decode(new Uint8Array(codes));
}

/* ---------------------------------------------------------------- DIB */

/** Decode a device-independent bitmap (BITMAPINFOHEADER / BITMAPCOREHEADER + palette + bits). */
export function decodeDib(b: Uint8Array, offset = 0, bitsOffset?: number): { dib?: Dib; encoded?: { bytes: Uint8Array; type: string } } | null {
	const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
	if (offset + 12 > b.length) return null;
	const hsize = dv.getUint32(offset, true);
	let w: number;
	let h: number;
	let bpp: number;
	let comp = 0;
	let clrUsed = 0;
	let palEntry = 4;
	const masks = [0x00ff0000, 0x0000ff00, 0x000000ff, 0];
	if (hsize === 12) {
		w = dv.getUint16(offset + 4, true);
		h = dv.getInt16(offset + 6, true);
		bpp = dv.getUint16(offset + 10, true);
		palEntry = 3;
	} else if (hsize >= 40 && offset + 40 <= b.length) {
		w = dv.getInt32(offset + 4, true);
		h = dv.getInt32(offset + 8, true);
		bpp = dv.getUint16(offset + 14, true);
		comp = dv.getUint32(offset + 16, true);
		clrUsed = dv.getUint32(offset + 32, true);
	} else return null;
	if (w <= 0 || w > 20000 || Math.abs(h) > 20000 || h === 0) return null;
	const topDown = h < 0;
	h = Math.abs(h);
	let at = offset + hsize;
	if (comp === 4 || comp === 5) {
		const size = hsize >= 40 ? dv.getUint32(offset + 20, true) : 0;
		const start = bitsOffset ?? at;
		const bytes = b.slice(start, size ? start + size : b.length);
		return { encoded: { bytes, type: comp === 4 ? 'image/jpeg' : 'image/png' } };
	}
	if (comp === 3 || comp === 6) {
		// BI_BITFIELDS: three (or four) masks after a 40-byte header
		if (hsize === 40) {
			for (let k = 0; k < (comp === 6 ? 4 : 3); k++) masks[k] = dv.getUint32(at + k * 4, true);
			at += comp === 6 ? 16 : 12;
		} else for (let k = 0; k < 4; k++) masks[k] = dv.getUint32(offset + 40 + k * 4, true);
	} else if (comp !== 0) return null; // RLE: not worth it here
	const palSize = bpp <= 8 ? clrUsed || 1 << bpp : 0;
	const palette: Array<[number, number, number]> = [];
	for (let k = 0; k < palSize; k++) {
		const o = at + k * palEntry;
		if (o + 3 > b.length) break;
		palette.push([b[o + 2]!, b[o + 1]!, b[o]!]);
	}
	at += palSize * palEntry;
	if (bitsOffset !== undefined) at = bitsOffset;
	const stride = Math.ceil((w * bpp) / 32) * 4;
	if (at + stride * h > b.length) return null;
	const rgba = new Uint8Array(w * h * 4);
	const shiftOf = (m: number) => {
		if (!m) return { s: 0, bits: 0 };
		let s = 0;
		while (!((m >>> s) & 1)) s++;
		let bits = 0;
		while ((m >>> (s + bits)) & 1) bits++;
		return { s, bits };
	};
	const ms = masks.map(shiftOf);
	const chan = (v: number, k: number) => {
		const { s, bits } = ms[k]!;
		if (!bits) return k === 3 ? 255 : 0;
		const x = (v >>> s) & ((1 << bits) - 1);
		return Math.round((x * 255) / ((1 << bits) - 1));
	};
	for (let y = 0; y < h; y++) {
		const row = at + (topDown ? y : h - 1 - y) * stride;
		for (let x = 0; x < w; x++) {
			let r = 0;
			let g = 0;
			let bl = 0;
			let a = 255;
			if (bpp <= 8) {
				const bit = x * bpp;
				const byte = b[row + (bit >> 3)]!;
				const idx = (byte >> (8 - bpp - (bit & 7))) & ((1 << bpp) - 1);
				[r, g, bl] = palette[idx] ?? [0, 0, 0];
			} else if (bpp === 24) {
				const o = row + x * 3;
				[bl, g, r] = [b[o]!, b[o + 1]!, b[o + 2]!];
			} else if (bpp === 16 || bpp === 32) {
				const o = row + x * (bpp / 8);
				const v = bpp === 16 ? dv.getUint16(o, true) : dv.getUint32(o, true);
				if (comp === 0) {
					if (bpp === 16) [r, g, bl] = [((v >> 10) & 31) * 8.226, ((v >> 5) & 31) * 8.226, (v & 31) * 8.226].map(Math.round) as [number, number, number];
					else [bl, g, r] = [v & 255, (v >> 8) & 255, (v >> 16) & 255];
				} else {
					r = chan(v, 0);
					g = chan(v, 1);
					bl = chan(v, 2);
					a = masks[3] ? chan(v, 3) : 255;
				}
			} else return null;
			const p = (y * w + x) * 4;
			rgba[p] = r;
			rgba[p + 1] = g;
			rgba[p + 2] = bl;
			rgba[p + 3] = a;
		}
	}
	return { dib: { rgba, width: w, height: h } };
}

/** A .bmp file: a 14-byte file header, then a DIB. */
export function decodeBmp(b: Uint8Array): Dib | null {
	if (b.length < 54 || b[0] !== 0x42 || b[1] !== 0x4d) return null;
	const off = new DataView(b.buffer, b.byteOffset).getUint32(10, true);
	return decodeDib(b, 14, off)?.dib ?? null;
}

/* ---------------------------------------------------------------- WMF */

function parseWmf(b: Uint8Array): { texts: RawText[]; lines: RawLine[]; win: Box | null; bitmaps: Array<{ res: ReturnType<typeof decodeDib>; area: number }> } | null {
	const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
	let p = 0;
	let win: Box | null = null;
	if (b.length >= 22 && dv.getUint32(0, true) === 0x9ac6cdd7) {
		const l = dv.getInt16(6, true);
		const t = dv.getInt16(8, true);
		const r = dv.getInt16(10, true);
		const bo = dv.getInt16(12, true);
		win = { x0: Math.min(l, r), y0: Math.min(t, bo), x1: Math.max(l, r), y1: Math.max(t, bo) };
		p = 22;
	}
	if (p + 18 > b.length) return null;
	const type = dv.getUint16(p, true);
	if (type !== 1 && type !== 2) return null;
	p += dv.getUint16(p + 2, true) * 2;
	type Obj = { kind: string; font?: Font; pen?: Gdi['pen']; brush?: string | null };
	const objects: Array<Obj | null> = [];
	const g: Gdi = { pen: { color: '#000000', width: 1 }, brush: '#ffffff', text: '#000000' };
	const create = (o: Obj) => {
		const free = objects.indexOf(null);
		if (free >= 0) objects[free] = o;
		else objects.push(o);
	};
	let font: Font | null = null;
	let align = 0;
	let org: [number, number] | null = null;
	let ext: [number, number] | null = null;
	let cur: [number, number] = [0, 0];
	const texts: RawText[] = [];
	const lines: RawLine[] = [];
	const bitmaps: Array<{ res: ReturnType<typeof decodeDib>; area: number }> = [];
	// TA_UPDATECP (MathType): text goes at the current position, which then moves past it
	const pushText = (t: RawText) => {
		if (t.align & TA_UPDATECP) {
			t.x = cur[0];
			t.y = cur[1];
			cur = [cur[0] + t.dx.reduce((a, d) => a + d, 0), cur[1]];
		}
		texts.push({ ...t, color: g.text });
	};
	let guard = 0;
	while (p + 6 <= b.length && guard++ < 200_000) {
		const size = dv.getUint32(p, true) * 2;
		const fn = dv.getUint16(p + 4, true);
		if (size < 6 || p + size > b.length) break;
		const q = p + 6;
		const i16 = (k: number) => dv.getInt16(q + k * 2, true);
		switch (fn) {
			case 0x0000:
				p = b.length;
				continue;
			case 0x020b: // SETWINDOWORG (y, x)
				org = [i16(1), i16(0)];
				break;
			case 0x020c: // SETWINDOWEXT (y, x)
				ext = [i16(1), i16(0)];
				break;
			case 0x012e: // SETTEXTALIGN
				align = dv.getUint16(q, true);
				break;
			case 0x02fb: {
				// CREATEFONTINDIRECT
				let face = '';
				for (let k = q + 18; k < Math.min(p + size, q + 50) && b[k]; k++) face += String.fromCharCode(b[k]!);
				create({ kind: 'font', font: { height: i16(0), bold: dv.getInt16(q + 8, true) >= 600, italic: !!b[q + 10], charset: b[q + 13]!, face: face.trim() } });
				break;
			}
			case 0x02fa: // CREATEPENINDIRECT: style, width (x, y), colour
				create({ kind: 'pen', pen: { color: (dv.getUint16(q, true) & 0xf) === 5 ? null : colorref(b, q + 6), width: Math.max(1, i16(1)) } });
				break;
			case 0x02fc: // CREATEBRUSHINDIRECT: style, colour, hatch
				create({ kind: 'brush', brush: dv.getUint16(q, true) === 1 ? null : colorref(b, q + 2) });
				break;
			case 0x0209: // SETTEXTCOLOR
				g.text = colorref(b, q);
				break;
			case 0x00f7: // CREATEPALETTE
			case 0x01f9: // CREATEPATTERNBRUSH
			case 0x0142: // DIBCREATEPATTERNBRUSH
			case 0x06ff: // CREATEREGION
				create({ kind: 'other' });
				break;
			case 0x012d: {
				// SELECTOBJECT
				const o = objects[dv.getUint16(q, true)];
				if (o?.font) font = o.font;
				if (o?.pen) g.pen = o.pen;
				if (o && 'brush' in o && o.kind === 'brush') g.brush = o.brush ?? null;
				break;
			}
			case 0x01f0: {
				// DELETEOBJECT
				const k = dv.getUint16(q, true);
				if (k < objects.length) objects[k] = null;
				break;
			}
			case 0x0214: // MOVETO (y, x)
				cur = [i16(1), i16(0)];
				break;
			case 0x0213: {
				// LINETO (y, x)
				const to: [number, number] = [i16(1), i16(0)];
				lines.push(styled({ x0: cur[0], y0: cur[1], x1: to[0], y1: to[1], pts: [cur, to] }, g));
				cur = to;
				break;
			}
			case 0x0324: // POLYGON
			case 0x0325: {
				// POLYLINE
				const n = i16(0);
				const pts: Array<[number, number]> = [];
				for (let k = 0; k < n && q + 2 + k * 4 + 4 <= p + size; k++) pts.push([dv.getInt16(q + 2 + k * 4, true), dv.getInt16(q + 4 + k * 4, true)]);
				if (pts.length >= 2) {
					const xs = pts.map((t) => t[0]);
					const ys = pts.map((t) => t[1]);
					lines.push(styled({ x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys), fill: fn === 0x0324, pts }, g));
				}
				break;
			}
			case 0x041b: // RECTANGLE (bottom, right, top, left)
				lines.push(styled({ x0: i16(3), y0: i16(2), x1: i16(1), y1: i16(0), fill: true }, g));
				break;
			case 0x0521: {
				// TEXTOUT: len, string (even-padded), y, x
				const n = i16(0);
				const codes = [...b.slice(q + 2, q + 2 + n)];
				const o = q + 2 + n + (n & 1);
				pushText({ x: dv.getInt16(o + 2, true), y: dv.getInt16(o, true), codes, dx: [], font, align });
				break;
			}
			case 0x0a32: {
				// EXTTEXTOUT: y, x, len, opts, [rect], string (even-padded), [dx]
				const y = i16(0);
				const x = i16(1);
				const n = i16(2);
				const opts = dv.getUint16(q + 6, true);
				let o = q + 8 + (opts & 0x0006 ? 8 : 0);
				const codes = [...b.slice(o, o + n)];
				o += n + (n & 1);
				const dx: number[] = [];
				if (o + n * 2 <= p + size) for (let k = 0; k < n; k++) dx.push(dv.getInt16(o + k * 2, true));
				pushText({ x, y, codes, dx, font, align });
				break;
			}
			case 0x0b41: // DIBSTRETCHBLT
			case 0x0f43: // STRETCHDIB
			case 0x0940: {
				// DIBBITBLT
				const head = fn === 0x0f43 ? 4 + 2 + 16 : fn === 0x0b41 ? 4 + 16 : 4 + 12;
				const dw = fn === 0x0940 ? i16(5) : fn === 0x0f43 ? i16(8) : i16(7);
				const dh = fn === 0x0940 ? i16(4) : fn === 0x0f43 ? i16(7) : i16(6);
				if (size > head + 6 + 40) bitmaps.push({ res: decodeDib(b.subarray(0, p + size), q + head), area: Math.abs(dw * dh) });
				break;
			}
		}
		p += size;
	}
	if (org && ext && ext[0] && ext[1]) win = { x0: org[0], y0: org[1], x1: org[0] + ext[0], y1: org[1] + ext[1] };
	return { texts, lines, win, bitmaps };
}

/* ---------------------------------------------------------------- EMF */

function parseEmf(b: Uint8Array): ReturnType<typeof parseWmf> {
	const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
	if (b.length < 88 || dv.getUint32(0, true) !== 1 || dv.getUint32(40, true) !== 0x464d4520) return null;
	const bounds = { x0: dv.getInt32(8, true), y0: dv.getInt32(12, true), x1: dv.getInt32(16, true), y1: dv.getInt32(20, true) };
	const objects = new Map<number, Font | null>();
	const pens = new Map<number, Gdi['pen']>();
	const brushes = new Map<number, string | null>();
	const g: Gdi = { pen: { color: '#000000', width: 1 }, brush: '#ffffff', text: '#000000' };
	const STOCK_BRUSH = ['#ffffff', '#c0c0c0', '#808080', '#404040', '#000000', null];
	let font: Font | null = null;
	let align = 0;
	let org: [number, number] | null = null;
	let ext: [number, number] | null = null;
	let cur: [number, number] = [0, 0];
	const texts: RawText[] = [];
	const lines: RawLine[] = [];
	const bitmaps: Array<{ res: ReturnType<typeof decodeDib>; area: number }> = [];
	let p = 0;
	let guard = 0;
	while (p + 8 <= b.length && guard++ < 200_000) {
		const type = dv.getUint32(p, true);
		const size = dv.getUint32(p + 4, true);
		if (size < 8 || p + size > b.length) break;
		const i32 = (k: number) => dv.getInt32(p + 8 + k * 4, true);
		switch (type) {
			case 14: // EOF
				p = b.length;
				continue;
			case 10: // SETWINDOWORGEX
				org = [i32(0), i32(1)];
				break;
			case 9: // SETWINDOWEXTEX
				ext = [i32(0), i32(1)];
				break;
			case 22: // SETTEXTALIGN
				align = dv.getUint32(p + 8, true);
				break;
			case 82: {
				// EXTCREATEFONTINDIRECTW
				const ih = dv.getUint32(p + 8, true);
				const lf = p + 12;
				let face = '';
				for (let k = 0; k < 32; k++) {
					const c = dv.getUint16(lf + 28 + k * 2, true);
					if (!c) break;
					face += String.fromCharCode(c);
				}
				objects.set(ih, { height: dv.getInt32(lf, true), bold: dv.getInt32(lf + 16, true) >= 600, italic: !!b[lf + 20], charset: b[lf + 23]!, face: face.trim() });
				break;
			}
			case 37: {
				// SELECTOBJECT (stock objects have the high bit set)
				const ih = dv.getUint32(p + 8, true);
				if (ih & 0x80000000) {
					const k = ih & 0x7fffffff;
					if (k <= 5) g.brush = STOCK_BRUSH[k] ?? null;
					else if (k === 6) g.pen = { color: '#ffffff', width: 1 };
					else if (k === 7) g.pen = { color: '#000000', width: 1 };
					else if (k === 8) g.pen = { color: null, width: 1 };
				} else if (objects.has(ih)) font = objects.get(ih) ?? null;
				else if (pens.has(ih)) g.pen = pens.get(ih)!;
				else if (brushes.has(ih)) g.brush = brushes.get(ih) ?? null;
				break;
			}
			case 38: // CREATEPEN: ih, style, width (x, y), colour
				pens.set(dv.getUint32(p + 8, true), { color: (dv.getUint32(p + 12, true) & 0xf) === 5 ? null : colorref(b, p + 24), width: Math.max(1, dv.getInt32(p + 16, true)) });
				break;
			case 95: // EXTCREATEPEN: ih, bitmap offsets, style, width, brush style, colour
				pens.set(dv.getUint32(p + 8, true), { color: (dv.getUint32(p + 28, true) & 0xf) === 5 ? null : colorref(b, p + 40), width: Math.max(1, dv.getUint32(p + 32, true)) });
				break;
			case 39: // CREATEBRUSHINDIRECT: ih, style, colour, hatch
				brushes.set(dv.getUint32(p + 8, true), dv.getUint32(p + 12, true) === 1 ? null : colorref(b, p + 16));
				break;
			case 24: // SETTEXTCOLOR
				g.text = colorref(b, p + 8);
				break;
			case 40: // DELETEOBJECT
				objects.delete(dv.getUint32(p + 8, true));
				break;
			case 27: // MOVETOEX
				cur = [i32(0), i32(1)];
				break;
			case 54: {
				// LINETO
				const to: [number, number] = [i32(0), i32(1)];
				lines.push(styled({ x0: cur[0], y0: cur[1], x1: to[0], y1: to[1], pts: [cur, to] }, g));
				cur = to;
				break;
			}
			case 43: // RECTANGLE
				lines.push(styled({ x0: i32(0), y0: i32(1), x1: i32(2), y1: i32(3), fill: true }, g));
				break;
			case 3: // POLYGON
			case 4: // POLYLINE
			case 86: // POLYGON16
			case 87: {
				// POLYLINE16
				const n = dv.getUint32(p + 24, true);
				const wide = type === 3 || type === 4;
				const pts: Array<[number, number]> = [];
				for (let k = 0; k < Math.min(n, 64); k++) {
					const o = p + 28 + k * (wide ? 8 : 4);
					if (o + (wide ? 8 : 4) > p + size) break;
					pts.push(wide ? [dv.getInt32(o, true), dv.getInt32(o + 4, true)] : [dv.getInt16(o, true), dv.getInt16(o + 2, true)]);
				}
				if (pts.length >= 2) {
					const xs = pts.map((t) => t[0]);
					const ys = pts.map((t) => t[1]);
					lines.push(styled({ x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys), fill: type === 3 || type === 86, pts }, g));
				}
				break;
			}
			case 83: // EXTTEXTOUTA
			case 84: {
				// EXTTEXTOUTW: bounds, mode, xScale, yScale, then EMRTEXT
				const t = p + 8 + 16 + 12;
				const x = dv.getInt32(t, true);
				const y = dv.getInt32(t + 4, true);
				const n = dv.getUint32(t + 8, true);
				const offStr = dv.getUint32(t + 12, true);
				const offDx = dv.getUint32(t + 36, true);
				if (n > 4096 || p + offStr + n * (type === 84 ? 2 : 1) > p + size) break;
				const codes: number[] = [];
				for (let k = 0; k < n; k++) codes.push(type === 84 ? dv.getUint16(p + offStr + k * 2, true) : b[p + offStr + k]!);
				const dx: number[] = [];
				if (offDx && p + offDx + n * 4 <= p + size) for (let k = 0; k < n; k++) dx.push(dv.getInt32(p + offDx + k * 4, true));
				const rec: RawText = type === 84 ? { x, y, codes, str: String.fromCharCode(...codes), dx, font, align } : { x, y, codes, dx, font, align };
				if (align & TA_UPDATECP) {
					rec.x = cur[0];
					rec.y = cur[1];
					cur = [cur[0] + dx.reduce((a, d) => a + d, 0), cur[1]];
				}
				texts.push({ ...rec, color: g.text });
				break;
			}
			case 81: {
				// STRETCHDIBITS
				const offBmi = dv.getUint32(p + 48, true);
				const offBits = dv.getUint32(p + 56, true);
				const cx = Math.abs(dv.getInt32(p + 72, true));
				const cy = Math.abs(dv.getInt32(p + 76, true));
				if (offBmi && offBits) bitmaps.push({ res: decodeDib(b.subarray(0, p + size), p + offBmi, p + offBits), area: cx * cy });
				break;
			}
			case 76: // BITBLT
			case 77: {
				// STRETCHBLT
				const cx = Math.abs(dv.getInt32(p + 32, true));
				const cy = Math.abs(dv.getInt32(p + 36, true));
				const offBmi = dv.getUint32(p + 84, true);
				const offBits = dv.getUint32(p + 92, true);
				if (size > 100 && offBmi && offBits) bitmaps.push({ res: decodeDib(b.subarray(0, p + size), p + offBmi, p + offBits), area: cx * cy });
				break;
			}
		}
		p += size;
	}
	const win = org && ext && ext[0] && ext[1] ? { x0: org[0], y0: org[1], x1: org[0] + ext[0], y1: org[1] + ext[1] } : bounds;
	return { texts, lines, win, bitmaps };
}

/* ---------------------------------------------------------------- to slide points */

/** Times-Roman advance widths (Adobe AFM, 1/1000 em) for ASCII: records without an advance array need an estimate. */
const TIMES = [
	250, 333, 408, 500, 500, 833, 778, 333, 333, 333, 500, 564, 250, 333, 250, 278, 500, 500, 500, 500, 500, 500, 500, 500, 500, 500, 278, 278, 564, 564, 564, 444,
	921, 722, 667, 667, 722, 611, 556, 722, 722, 333, 389, 722, 611, 889, 722, 722, 556, 722, 667, 556, 611, 722, 722, 944, 722, 722, 611, 333, 278, 333, 469, 500,
	333, 444, 500, 444, 500, 444, 333, 500, 500, 278, 278, 500, 278, 778, 500, 500, 500, 500, 333, 389, 278, 500, 500, 722, 500, 500, 444, 480, 200, 480, 541
];
function advanceOf(ch: string): number {
	const c = ch.charCodeAt(0);
	if (c >= 32 && c <= 126) return TIMES[c - 32]! / 1000;
	return /[−×÷±≤≥≠≈≡]/.test(ch) ? 0.55 : 0.55;
}

function textOf(t: RawText): string {
	const f = t.font;
	if (t.str !== undefined) {
		// wide text: a symbol font's codes may still sit in the private-use area (U+F0xx)
		if (f && symbolEncoded(f.face)) return [...t.str].map((ch) => mapSymbolByte(ch.charCodeAt(0) & 0xff, f.face)).join('');
		return t.str;
	}
	if (f && (f.charset === 2 || symbolEncoded(f.face))) return t.codes.map((c) => (/^mt extra/i.test(f.face) ? '' : mapSymbolByte(c, f.face))).join('');
	return decodeCharset(t.codes, f?.charset ?? 0);
}

interface Placed {
	t: RawText;
	chars: string[];
	/** Advance of each character, in the target space. */
	adv: number[];
	x: number;
	base: number;
	em: number;
}

interface Layout {
	raw: NonNullable<ReturnType<typeof parseWmf>>;
	win: Box;
	X: (x: number) => number;
	Y: (y: number) => number;
	sx: number;
	sy: number;
	texts: Placed[];
}

/** Parse a metafile and map its logical window onto `box` (a negative extent flips the axis). */
function layoutOf(bytes: Uint8Array, box: Box): Layout | { raw: NonNullable<ReturnType<typeof parseWmf>>; empty: true } | null {
	const emf = bytes.length > 44 && new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(40, true) === 0x464d4520;
	let raw: ReturnType<typeof parseWmf>;
	try {
		raw = emf ? parseEmf(bytes) : parseWmf(bytes);
	} catch {
		return null;
	}
	if (!raw) return null;
	let win = raw.win;
	if (!win || win.x1 === win.x0 || win.y1 === win.y0) {
		// no window: the extent of what is drawn
		const xs = [...raw.texts.map((t) => t.x), ...raw.lines.flatMap((l) => [l.x0, l.x1])];
		const ys = [...raw.texts.map((t) => t.y), ...raw.lines.flatMap((l) => [l.y0, l.y1])];
		if (!xs.length) return { raw, empty: true };
		win = { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs) + 1, y1: Math.max(...ys) + 1 };
	}
	const w = win;
	const sx = (box.x1 - box.x0) / (w.x1 - w.x0);
	const sy = (box.y1 - box.y0) / (w.y1 - w.y0);
	const X = (x: number) => box.x0 + (x - w.x0) * sx;
	const Y = (y: number) => box.y0 + (y - w.y0) * sy;
	const texts: Placed[] = [];
	for (const t of raw.texts) {
		const f = t.font;
		const str = textOf(t);
		if (!str.trim()) continue;
		const hLog = Math.abs(f?.height ?? 0) || Math.abs(w.y1 - w.y0) / 3;
		// a positive LOGFONT height is the cell height (with internal leading), a negative one the em size
		const em = (f && f.height > 0 ? hLog * 0.82 : hLog) * Math.abs(sy);
		const chars = [...str];
		const adv = t.dx.length >= chars.length ? t.dx.slice(0, chars.length).map((d) => d * Math.abs(sx)) : chars.map((ch) => em * advanceOf(ch));
		const width = adv.reduce((a, d) => a + d, 0);
		const vAlign = t.align & TA_BASELINE;
		const flip = sy < 0 ? -1 : 1;
		const y0 = Y(t.y);
		const base = vAlign === TA_BASELINE ? y0 : vAlign === TA_BOTTOM ? y0 - flip * 0.22 * em : y0 + flip * 0.78 * em;
		const hAlign = t.align & TA_CENTER;
		let x = X(t.x);
		if (hAlign === TA_CENTER) x -= width / 2;
		else if (hAlign === TA_RIGHT) x -= width;
		texts.push({ t, chars, adv, x, base, em });
	}
	return { raw, win: w, X, Y, sx, sy, texts };
}

/** Read a metafile. `box`: where its picture sits on the slide (points); its logical window is mapped onto it. */
export function readMetafile(bytes: Uint8Array, box: Box): MetaContent | null {
	const lay = layoutOf(bytes, box);
	if (!lay) return null;
	if ('empty' in lay) return { text: { items: [], glyphs: [], rules: [] }, ...best(lay.raw.bitmaps), extent: 1 };
	const { raw, win, X, Y } = lay;
	const items: TextItem[] = [];
	const glyphs: Glyph[] = [];
	let scattered = false;
	for (const { t, chars, adv, x, base, em } of lay.texts) {
		const f = t.font;
		const info = fontInfoFromName(f?.face || 'Times New Roman', { bold: f?.bold, italic: f?.italic });
		const font = { ...info, symbol: false };
		// one record may draw characters far apart (MathType writes every "=" of an equation in one record, spaced by
		// its advances): a new item starts after an advance wider than a character, as a PDF text run would
		let gx = x;
		let start = 0;
		let sx0 = x;
		const flush = (end: number, endX: number) => {
			const s = chars.slice(start, end).join('');
			// emphasis only on words: an italic "/" or "=" is drawn italic but is not emphasis
			const f2 = /[\p{L}\p{N}]/u.test(s) ? font : { ...font, italic: false, bold: false };
			if (s.trim()) items.push({ str: s, x: sx0, y: base, w: Math.max(0.1, endX - sx0), size: em, font: f2 });
		};
		chars.forEach((ch, k) => {
			glyphs.push({ ch, x0: gx, x1: gx + Math.min(adv[k]!, em), y: base, size: em, font });
			const next = gx + adv[k]!;
			if (adv[k]! > 1.05 * em && k < chars.length - 1) {
				scattered = true;
				flush(k + 1, gx + Math.min(adv[k]!, 0.6 * em));
				start = k + 1;
				sx0 = next;
			}
			gx = next;
		});
		flush(chars.length, gx);
	}
	const rules: Rule[] = [];
	for (const l of raw.lines) {
		const x0 = Math.min(X(l.x0), X(l.x1));
		const x1 = Math.max(X(l.x0), X(l.x1));
		const y0 = Math.min(Y(l.y0), Y(l.y1));
		const y1 = Math.max(Y(l.y0), Y(l.y1));
		const w = x1 - x0;
		const h = y1 - y0;
		if (w >= 2 && h <= Math.max(1.5, w * 0.12)) rules.push({ dir: 'h', x0, x1, y0: y0 - (h < 0.5 ? 0.25 : 0), y1: y1 + (h < 0.5 ? 0.25 : 0) });
		else if (h >= 2 && w <= Math.max(1.5, h * 0.12)) rules.push({ dir: 'v', x0: x0 - (w < 0.5 ? 0.25 : 0), x1: x1 + (w < 0.5 ? 0.25 : 0), y0, y1 });
	}
	const extent = Math.abs((win.x1 - win.x0) * (win.y1 - win.y0)) || 1;
	return { text: { items, glyphs, rules, ...(scattered ? { scattered } : {}) }, ...best(raw.bitmaps), extent };
}

const xmlEsc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const n2 = (v: number) => String(Math.round(v * 100) / 100);

/**
 * Draw a metafile as SVG (for "Include images" when its text could not be read): the records equation previews use —
 * text with its per-character positions, lines, polylines, polygons and rectangles, in their pen / brush / text
 * colours — on a white background. Bitmaps, clipping, curves and patterns are not drawn. `widthPx`: output width.
 */
export function metafileSvg(bytes: Uint8Array, widthPx: number, heightPx: number): string | null {
	const lay = layoutOf(bytes, { x0: 0, y0: 0, x1: widthPx, y1: heightPx });
	if (!lay || 'empty' in lay) return null;
	const { raw, X, Y, sx } = lay;
	if (!lay.texts.length && !raw.lines.length) return null;
	const out: string[] = [`<svg xmlns="http://www.w3.org/2000/svg" width="${n2(widthPx)}" height="${n2(heightPx)}" viewBox="0 0 ${n2(widthPx)} ${n2(heightPx)}">`, `<rect width="100%" height="100%" fill="#ffffff"/>`];
	for (const l of raw.lines) {
		const sw = n2(Math.max(0.75, (l.penW ?? 1) * Math.abs(sx)));
		const stroke = l.stroke === undefined ? '#000000' : l.stroke;
		if (!l.pts) {
			const fill = l.brush === undefined ? '#000000' : l.brush;
			out.push(`<rect x="${n2(Math.min(X(l.x0), X(l.x1)))}" y="${n2(Math.min(Y(l.y0), Y(l.y1)))}" width="${n2(Math.abs(X(l.x1) - X(l.x0)))}" height="${n2(Math.abs(Y(l.y1) - Y(l.y0)))}" fill="${fill ?? 'none'}" stroke="${stroke ?? 'none'}" stroke-width="${sw}"/>`);
			continue;
		}
		const pts = l.pts.map(([x, y]) => `${n2(X(x))},${n2(Y(y))}`).join(' ');
		if (l.fill) out.push(`<polygon points="${pts}" fill="${l.brush === undefined ? '#000000' : (l.brush ?? 'none')}" stroke="${stroke ?? 'none'}" stroke-width="${sw}"/>`);
		else if (stroke) out.push(`<polyline points="${pts}" fill="none" stroke="${stroke}" stroke-width="${sw}"/>`);
	}
	for (const { t, chars, adv, x, base, em } of lay.texts) {
		const f = t.font;
		const xs: string[] = [];
		let gx = x;
		for (const a of adv) {
			xs.push(n2(gx));
			gx += a;
		}
		const family = f && !symbolEncoded(f.face) ? `${xmlEsc(f.face)}, ` : '';
		out.push(`<text x="${xs.join(' ')}" y="${n2(base)}" font-family="${family}'Times New Roman', serif" font-size="${n2(em)}"${f?.italic ? ' font-style="italic"' : ''}${f?.bold ? ' font-weight="bold"' : ''} fill="${t.color ?? '#000000'}">${xmlEsc(chars.join(''))}</text>`);
	}
	out.push('</svg>');
	return out.join('\n') + '\n';
}

function best(bitmaps: Array<{ res: ReturnType<typeof decodeDib>; area: number }>): Pick<MetaContent, 'bitmap'> {
	let pick: MetaContent['bitmap'];
	for (const b of bitmaps) {
		if (!b.res || (!b.res.dib && !b.res.encoded)) continue;
		if (!pick || b.area > pick.area) pick = { ...(b.res.dib ? { dib: b.res.dib } : {}), ...(b.res.encoded ? { encoded: b.res.encoded } : {}), area: b.area };
	}
	return pick ? { bitmap: pick } : {};
}
