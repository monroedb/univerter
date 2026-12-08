/**
 * A small reader for OLE compound files (the "structured storage" in `ppt/embeddings/oleObject*.bin`): enough to read
 * one stream by name, such as an equation's "Equation Native". Read-only, bounds-checked, no dependencies.
 */

const FREE = 0xffffffff;
const END = 0xfffffffe;

export function readCfbStream(b: Uint8Array, name: string): Uint8Array | null {
	if (b.length < 512 || b[0] !== 0xd0 || b[1] !== 0xcf || b[2] !== 0x11 || b[3] !== 0xe0) return null;
	const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
	const sectorSize = 1 << dv.getUint16(30, true);
	const miniSize = 1 << dv.getUint16(32, true);
	if (sectorSize < 128 || sectorSize > 65536 || miniSize > sectorSize) return null;
	const nFat = dv.getUint32(44, true);
	const dirStart = dv.getUint32(48, true);
	const cutoff = dv.getUint32(56, true);
	const miniFatStart = dv.getUint32(60, true);
	let difatNext = dv.getUint32(68, true);
	const sectorAt = (n: number) => (n + 1) * sectorSize;
	const u32 = (o: number) => (o + 4 <= b.length ? dv.getUint32(o, true) : END);

	// FAT sector numbers: 109 in the header, then the DIFAT chain
	const fatSectors: number[] = [];
	for (let i = 0; i < 109 && fatSectors.length < nFat; i++) fatSectors.push(u32(76 + i * 4));
	let guard = 0;
	while (difatNext !== END && difatNext !== FREE && fatSectors.length < nFat && guard++ < 10_000) {
		const o = sectorAt(difatNext);
		for (let i = 0; i < sectorSize / 4 - 1 && fatSectors.length < nFat; i++) fatSectors.push(u32(o + i * 4));
		difatNext = u32(o + sectorSize - 4);
	}
	const perSector = sectorSize / 4;
	const fat = (n: number) => {
		const s = fatSectors[Math.floor(n / perSector)];
		return s === undefined ? END : u32(sectorAt(s) + (n % perSector) * 4);
	};
	const chain = (start: number, next: (n: number) => number, limit: number): number[] => {
		const out: number[] = [];
		for (let n = start; n !== END && n !== FREE && out.length < limit; n = next(n)) out.push(n);
		return out;
	};
	const maxSectors = Math.ceil(b.length / sectorSize) + 1;
	const readChain = (start: number, size: number): Uint8Array => {
		const out = new Uint8Array(size);
		let at = 0;
		for (const n of chain(start, fat, maxSectors)) {
			const o = sectorAt(n);
			const len = Math.min(sectorSize, size - at, b.length - o);
			if (len <= 0) break;
			out.set(b.subarray(o, o + len), at);
			at += len;
		}
		return at < size ? out.subarray(0, at) : out;
	};

	// directory: 128-byte entries along the directory chain
	const dir = chain(dirStart, fat, maxSectors).flatMap((n) => Array.from({ length: sectorSize / 128 }, (_, k) => sectorAt(n) + k * 128));
	let root: { start: number; size: number } | null = null;
	let found: { start: number; size: number } | null = null;
	for (const o of dir) {
		if (o + 128 > b.length) break;
		const type = b[o + 66];
		const len = Math.min(64, dv.getUint16(o + 64, true));
		let entry = '';
		for (let k = 0; k + 2 < len; k += 2) entry += String.fromCharCode(dv.getUint16(o + k, true));
		const start = dv.getUint32(o + 116, true);
		const size = dv.getUint32(o + 120, true);
		if (type === 5) root = { start, size };
		else if (type === 2 && entry === name) found = { start, size };
	}
	if (!found || found.size > 16 * 1024 * 1024) return null;
	if (found.size >= cutoff) return readChain(found.start, found.size);
	// small streams live in the mini stream (the root's data), in 64-byte mini sectors chained by the mini FAT
	if (!root) return null;
	const mini = readChain(root.start, root.size);
	const miniFatSectors = chain(miniFatStart, fat, maxSectors);
	const miniFat = (n: number) => {
		const s = miniFatSectors[Math.floor(n / perSector)];
		return s === undefined ? END : u32(sectorAt(s) + (n % perSector) * 4);
	};
	const out = new Uint8Array(found.size);
	let at = 0;
	for (const n of chain(found.start, miniFat, Math.ceil(mini.length / miniSize) + 1)) {
		const o = n * miniSize;
		const len = Math.min(miniSize, found.size - at, mini.length - o);
		if (len <= 0) break;
		out.set(mini.subarray(o, o + len), at);
		at += len;
	}
	return at < found.size ? out.subarray(0, at) : out;
}
