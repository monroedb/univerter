/**
 * The .pptx container: an OPC zip of XML parts and media. XML parts are inflated once up front; media and embedded
 * objects only when a picture is actually needed (images on, picture-of-text checks), so a deck full of video does
 * not have to fit in memory twice.
 *
 * Errors are readable: an empty file, a damaged zip, a password-protected presentation (Office encrypts it into an
 * OLE compound file holding an "EncryptedPackage" stream), an old binary .ppt renamed to .pptx, or a Word / Excel
 * file under the wrong extension.
 */
import { ConversionError } from '@univerter/core';
import { strFromU8, unzipSync } from 'fflate';
import { parseXml, type XNode } from './xml.ts';

import { PASSWORD_MESSAGE, PPT_MESSAGE } from './messages.ts';

export { PASSWORD_MESSAGE, PPT_MESSAGE };

const OLE_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

/** True when the bytes start with the OLE compound-file signature (old Office formats, encrypted OOXML). */
export function isOle(b: Uint8Array): boolean {
	return OLE_MAGIC.every((v, i) => b[i] === v);
}

/** An encrypted OOXML file: an OLE compound file with an "EncryptedPackage" stream (its name is UTF-16LE). */
export function isEncryptedOoxml(b: Uint8Array): boolean {
	if (!isOle(b)) return false;
	const name = 'EncryptedPackage';
	const pat = new Uint8Array(name.length * 2);
	for (let i = 0; i < name.length; i++) pat[i * 2] = name.charCodeAt(i);
	outer: for (let i = 0; i + pat.length <= b.length; i++) {
		for (let k = 0; k < pat.length; k++) if (b[i + k] !== pat[k]) continue outer;
		return true;
	}
	return false;
}

export interface Rel {
	readonly id: string;
	readonly type: string;
	/** Resolved part name ("ppt/media/image1.png"), or the raw target for external relationships. */
	readonly target: string;
	readonly external: boolean;
}

/** Short relationship type ("slide", "slideLayout", "image", "hyperlink"…). */
export const relType = (r: Rel) => r.type.slice(r.type.lastIndexOf('/') + 1);

/** Resolve a relationship target against the part that holds it. */
export function resolvePart(from: string, target: string): string {
	if (target.startsWith('/')) return target.slice(1);
	const parts = from.split('/').slice(0, -1);
	for (const seg of target.split('/')) {
		if (seg === '..') parts.pop();
		else if (seg && seg !== '.') parts.push(seg);
	}
	return parts.join('/');
}

export class PptxPackage {
	private readonly xmlCache = new Map<string, XNode | null>();
	private readonly relCache = new Map<string, Rel[]>();
	private readonly mediaCache = new Map<string, Uint8Array | null>();
	/** The main presentation part ("ppt/presentation.xml"). */
	readonly main: string;

	private readonly data: Uint8Array;
	private readonly parts: Record<string, Uint8Array>;

	private constructor(data: Uint8Array, parts: Record<string, Uint8Array>, main: string) {
		this.data = data;
		this.parts = parts;
		this.main = main;
	}

	/** Open a .pptx; throws a ConversionError with a precise code when it is not a readable presentation. */
	static open(data: Uint8Array): PptxPackage {
		if (!data.length) throw new ConversionError('empty-input');
		if (isEncryptedOoxml(data)) throw new ConversionError('password-protected', PASSWORD_MESSAGE);
		if (isOle(data)) throw new ConversionError('unsupported-input', PPT_MESSAGE);
		if (data[0] !== 0x50 || data[1] !== 0x4b) throw new ConversionError('corrupt-input', 'This file is not a PowerPoint presentation, or it is damaged.');
		let parts: Record<string, Uint8Array>;
		try {
			// XML parts now; media and embedded objects on demand
			parts = unzipSync(data, { filter: (f) => !/^(?:ppt\/(?:media|embeddings)\/|docProps\/thumbnail)/i.test(f.name) });
		} catch (e) {
			throw new ConversionError('corrupt-input', 'This presentation looks damaged or incomplete (its zip container cannot be read).', { detail: e instanceof Error ? e.message : String(e), cause: e });
		}
		const pkg = new PptxPackage(data, parts, '');
		const main = pkg.rels('').find((r) => relType(r) === 'officeDocument')?.target ?? (parts['ppt/presentation.xml'] ? 'ppt/presentation.xml' : '');
		if (!main || !parts[main] || pkg.xml(main)?.n !== 'p:presentation') {
			if (parts['word/document.xml']) throw new ConversionError('unsupported-input', 'This is a Word document, not a PowerPoint presentation.');
			if (parts['xl/workbook.xml']) throw new ConversionError('unsupported-input', 'This is an Excel workbook, not a PowerPoint presentation.');
			throw new ConversionError('corrupt-input', 'This presentation looks damaged or incomplete (it has no slides part).');
		}
		return new PptxPackage(data, parts, main);
	}

	has(name: string): boolean {
		return name in this.parts;
	}

	/** Parsed XML part (cached), or null when missing / unreadable. */
	xml(name: string): XNode | null {
		if (!this.xmlCache.has(name)) {
			const bytes = this.parts[name];
			this.xmlCache.set(name, bytes ? parseXml(strFromU8(bytes)) : null);
		}
		return this.xmlCache.get(name)!;
	}

	/** Relationships of a part ('' = the package itself). */
	rels(name: string): Rel[] {
		const cached = this.relCache.get(name);
		if (cached) return cached;
		const dir = name.includes('/') ? name.slice(0, name.lastIndexOf('/') + 1) : '';
		const relsName = `${dir}_rels/${name.slice(dir.length)}.rels`;
		const root = this.xml(relsName);
		const out: Rel[] = [];
		for (const r of root?.c ?? []) {
			if (r.n !== 'Relationship') continue;
			const external = r.a.TargetMode === 'External';
			const target = r.a.Target ?? '';
			out.push({ id: r.a.Id ?? '', type: r.a.Type ?? '', external, target: external ? target : resolvePart(name || 'x', target) });
		}
		this.relCache.set(name, out);
		return out;
	}

	rel(name: string, id: string | undefined): Rel | undefined {
		if (!id) return undefined;
		return this.rels(name).find((r) => r.id === id);
	}

	/** Bytes of a media / embedded part (inflated on first use, cached), or null. */
	media(name: string): Uint8Array | null {
		if (this.parts[name]) return this.parts[name]!;
		if (!this.mediaCache.has(name)) {
			let bytes: Uint8Array | null = null;
			try {
				bytes = unzipSync(this.data, { filter: (f) => f.name === name })[name] ?? null;
			} catch {
				bytes = null;
			}
			this.mediaCache.set(name, bytes);
		}
		return this.mediaCache.get(name)!;
	}
}
