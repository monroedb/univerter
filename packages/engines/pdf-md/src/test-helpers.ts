/** Helpers shared by the unit and browser tests (not used by the engine). */
import { fontInfoFromName } from './extract.ts';
import type { PageData, TextItem } from './types.ts';

/** A text item with sensible defaults: `item('Hello', 72, 100, { size: 12 })`. */
export function item(str: string, x: number, y: number, o: { size?: number; font?: string; w?: number; tag?: number } = {}): TextItem {
	const size = o.size ?? 12;
	const it: TextItem = { str, x, y, w: o.w ?? str.length * size * 0.5, size, font: fontInfoFromName(o.font ?? 'Helvetica') };
	return o.tag === undefined ? it : { ...it, tag: o.tag };
}

export function page(num: number, items: TextItem[], o: { width?: number; height?: number } = {}): PageData {
	return { num, width: o.width ?? 612, height: o.height ?? 792, items, images: [] };
}

/**
 * A minimal PDF whose /Encrypt dictionary does not accept the empty user password, so viewers must ask for one.
 * Enough for pdf.js to raise its PasswordException; there is no real content to decrypt.
 */
export function encryptedPdf(): Uint8Array {
	const hex = (n: number) => Array.from({ length: n }, (_, i) => ((i * 37 + 11) & 0xff).toString(16).padStart(2, '0')).join('');
	const objs = [
		'<< /Type /Catalog /Pages 2 0 R >>',
		'<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
		'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>',
		`<< /Filter /Standard /V 1 /R 2 /O <${hex(32)}> /U <${hex(32)}> /P -44 >>`
	];
	let body = '%PDF-1.4\n';
	const offsets: number[] = [];
	objs.forEach((o, i) => {
		offsets.push(body.length);
		body += `${i + 1} 0 obj\n${o}\nendobj\n`;
	});
	const xref = body.length;
	body += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
	for (const off of offsets) body += `${String(off).padStart(10, '0')} 00000 n \n`;
	body += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Encrypt 4 0 R /ID [<${hex(16)}> <${hex(16)}>] >>\nstartxref\n${xref}\n%%EOF\n`;
	return new TextEncoder().encode(body);
}

/** One page of a synthetic PDF: a raw content stream (PDF coordinates, y up) plus optional link annotations. */
export interface SynthPage {
	ops: string;
	width?: number;
	height?: number;
	links?: Array<{ rect: [number, number, number, number]; uri: string }>;
}

/** A text show operation: `BT /F1 12 Tf 1 0 0 1 x y Tm (text) Tj ET` (text escaped for a PDF string). */
export function tj(font: string, size: number, x: number, y: number, text: string): string {
	const esc = text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
	return `BT /${font} ${size} Tf 1 0 0 1 ${x} ${y} Tm (${esc}) Tj ET\n`;
}

/** A filled rectangle (a rule when thin). */
export function rect(x: number, y: number, w: number, h: number): string {
	return `${x} ${y} ${w} ${h} re f\n`;
}

/**
 * A minimal multi-page PDF using the standard 14 fonts (F1 Helvetica, F2 Helvetica-Bold, F3 Helvetica-Oblique,
 * F4 Courier, F5 Symbol, F6 Times-Roman), an optional 16 × 12 RGB test image `/Im1`, and URI link annotations.
 * Uncompressed, so the tests can build exactly the item segmentation they need.
 */
export function synthPdf(pages: SynthPage[]): Uint8Array {
	const objs: string[] = [];
	const add = (s: string) => objs.push(s) - 1 + 1; // 1-based object number
	const fonts: Record<string, string> = { F1: 'Helvetica', F2: 'Helvetica-Bold', F3: 'Helvetica-Oblique', F4: 'Courier', F5: 'Symbol', F6: 'Times-Roman' };
	const fontRefs = Object.entries(fonts).map(([k, base]) => `/${k} ${add(`<< /Type /Font /Subtype /Type1 /BaseFont /${base}${base === 'Symbol' ? '' : ' /Encoding /WinAnsiEncoding'} >>`)} 0 R`);
	// 16 × 12 RGB gradient (many colours, so it is not "flat decoration")
	let px = '';
	for (let y = 0; y < 12; y++) for (let x = 0; x < 16; x++) px += [x * 16, y * 21, (x * y * 3) & 0xff].map((v) => v.toString(16).padStart(2, '0')).join('');
	const img = add(`<< /Type /XObject /Subtype /Image /Width 16 /Height 12 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /ASCIIHexDecode /Length ${px.length + 1} >>\nstream\n${px}>\nendstream`);
	const pagesObj = objs.length + 1;
	objs.push(''); // placeholder for /Pages
	const kids: number[] = [];
	for (const p of pages) {
		const content = add(`<< /Length ${p.ops.length} >>\nstream\n${p.ops}endstream`);
		const annots = (p.links ?? []).map((l) => add(`<< /Type /Annot /Subtype /Link /Rect [${l.rect.join(' ')}] /Border [0 0 0] /A << /S /URI /URI (${l.uri}) >> >>`));
		kids.push(add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${p.width ?? 612} ${p.height ?? 792}] /Resources << /Font << ${fontRefs.join(' ')} >> /XObject << /Im1 ${img} 0 R >> >> /Contents ${content} 0 R${annots.length ? ` /Annots [${annots.map((a) => `${a} 0 R`).join(' ')}]` : ''} >>`));
	}
	objs[pagesObj - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
	const catalog = add(`<< /Type /Catalog /Pages ${pagesObj} 0 R >>`);
	let body = '%PDF-1.4\n';
	const offsets: number[] = [];
	objs.forEach((o, i) => {
		offsets.push(body.length);
		body += `${i + 1} 0 obj\n${o}\nendobj\n`;
	});
	const xref = body.length;
	body += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
	for (const off of offsets) body += `${String(off).padStart(10, '0')} 00000 n \n`;
	body += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
	return new Uint8Array([...body].map((c) => c.charCodeAt(0) & 0xff));
}

/**
 * Iteration 4 "Include images" fixtures: a chart drawn with vector axes and "+" glyphs (no raster image), and an
 * equation the engine cannot read (glyphs drawn over each other above and below a fraction bar).
 */
export const vectorChartOps = (): string =>
	tj('F2', 20, 72, 700, 'Prices over time') + rect(100, 400, 1.5, 200) + rect(100, 400, 300, 1.5) + [0, 1, 2, 3, 4, 5].map((i) => tj('F1', 14, 101 + i * 7, 403 + i * 30, '+     +   +')).join('') + tj('F1', 11, 72, 300, 'The price falls when market rates rise.');
export const unreadEquationOps = (): string =>
	tj('F6', 24, 100, 400, 'y =') + tj('F6', 24, 172, 414, 'a') + tj('F6', 24, 174, 414, 'b') + rect(166, 406, 40, 1) + tj('F6', 24, 168, 382, 'c') + tj('F6', 24, 170, 382, 'd') + tj('F6', 11, 72, 300, 'Some text here to make a body paragraph with words.');

/** A placeholder line that OCR may replace: `*[Figure…]*`, `*[Equation]*`, the "no text" note (and their plain-text forms). */
export const isPlaceholderLine = (l: string): boolean => /^\*?\[(?:Figure(?::[^\]]*)?|Equation|Page \d+ has no text\. Turn on OCR to read it\.)\]\*?$/.test(l.trim());

/**
 * D18 rule 1, "OCR only fills pictures": every line of the OCR-off output except placeholder lines appears unchanged
 * and in the same order in the OCR-on output (headings included). Returns the first line that is missing or out of
 * order (null when the rule holds).
 */
export function realTextKept(off: string, on: string): string | null {
	const want = off.split('\n').filter((l) => l.trim() && !isPlaceholderLine(l));
	const have = on.split('\n');
	let at = 0;
	for (const l of want) {
		const k = have.indexOf(l, at);
		if (k < 0) return l;
		at = k + 1;
	}
	return null;
}
