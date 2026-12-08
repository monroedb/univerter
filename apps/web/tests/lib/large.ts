/**
 * Large inputs for the memory tests, generated at test time (never committed) into fixtures/large/local/, which
 * .gitignore covers (`fixtures/**\/local/`). Each generator writes once and reuses the file afterwards.
 */
import { execFileSync } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, renameSync, statSync, writeSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { deflateSync } from 'node:zlib';

export const LARGE_DIR = resolve(import.meta.dirname, '../../../../fixtures/large/local');

function once(name: string, make: (tmp: string) => void): string {
	mkdirSync(LARGE_DIR, { recursive: true });
	const path = join(LARGE_DIR, name);
	if (existsSync(path)) return path;
	const tmp = `${path}.${process.pid}.part`; // per process: parallel test workers may generate the same file
	make(tmp);
	renameSync(tmp, path);
	return path;
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
	let c = n;
	for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
	return c >>> 0;
});
function crc32(b: Uint8Array): number {
	let c = 0xffffffff;
	for (const x of b) c = crcTable[(c ^ x) & 0xff]! ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Uint8Array): Buffer {
	const head = Buffer.alloc(8);
	head.writeUInt32BE(data.length, 0);
	head.write(type, 4, 'latin1');
	const crc = Buffer.alloc(4);
	crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
	return Buffer.concat([head, data, crc]);
}

/** An RGB PNG of `size` × `size` with a busy but compressible pattern (gradients, rings and a checkerboard). */
export function largePng(size = 8000): string {
	return once(`large-${size}.png`, (tmp) => {
		const stride = size * 3 + 1;
		const raw = Buffer.alloc(stride * size);
		for (let y = 0; y < size; y++) {
			const row = y * stride;
			raw[row] = 0;
			for (let x = 0; x < size; x++) {
				const i = row + 1 + x * 3;
				const ring = ((x - size / 2) ** 2 + (y - size / 2) ** 2) >>> 9;
				raw[i] = (x * 255) / size;
				raw[i + 1] = (y * 255) / size;
				raw[i + 2] = ((ring & 0xff) ^ (((x >> 6) + (y >> 6)) & 1 ? 0x40 : 0)) & 0xff;
			}
		}
		const ihdr = Buffer.alloc(13);
		ihdr.writeUInt32BE(size, 0);
		ihdr.writeUInt32BE(size, 4);
		ihdr[8] = 8; // bit depth
		ihdr[9] = 2; // RGB
		const fd = openSync(tmp, 'w');
		writeSync(fd, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
		writeSync(fd, chunk('IHDR', ihdr));
		writeSync(fd, chunk('IDAT', deflateSync(raw, { level: 6 })));
		writeSync(fd, chunk('IEND', new Uint8Array(0)));
		closeSync(fd);
	});
}

/**
 * A tiny, well-formed PNG whose header claims `size` × `size` pixels (one IDAT row, then IEND). Browsers can't
 * allocate that many pixels, so the engine must refuse it from the header, before decoding anything.
 */
export function hugeHeaderPng(size = 40000): string {
	return once(`header-${size}.png`, (tmp) => {
		const ihdr = Buffer.alloc(13);
		ihdr.writeUInt32BE(size, 0);
		ihdr.writeUInt32BE(size, 4);
		ihdr[8] = 8;
		ihdr[9] = 2;
		const fd = openSync(tmp, 'w');
		writeSync(fd, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
		writeSync(fd, chunk('IHDR', ihdr));
		writeSync(fd, chunk('IDAT', deflateSync(Buffer.alloc(size * 3 + 1))));
		writeSync(fd, chunk('IEND', new Uint8Array(0)));
		closeSync(fd);
	});
}

/** 16-bit stereo 44.1 kHz WAV of `seconds`: a slowly sweeping tone, written in 10 s blocks. */
export function largeWav(seconds: number): string {
	return once(`tone-${seconds}s.wav`, (tmp) => {
		const rate = 44100;
		const frames = seconds * rate;
		const dataBytes = frames * 4;
		const h = Buffer.alloc(44);
		h.write('RIFF', 0);
		h.writeUInt32LE(36 + dataBytes, 4);
		h.write('WAVEfmt ', 8);
		h.writeUInt32LE(16, 16);
		h.writeUInt16LE(1, 20);
		h.writeUInt16LE(2, 22);
		h.writeUInt32LE(rate, 24);
		h.writeUInt32LE(rate * 4, 28);
		h.writeUInt16LE(4, 32);
		h.writeUInt16LE(16, 34);
		h.write('data', 36);
		h.writeUInt32LE(dataBytes, 40);
		const fd = openSync(tmp, 'w');
		writeSync(fd, h);
		const block = 10 * rate;
		const buf = Buffer.alloc(block * 4);
		let phase = 0;
		for (let start = 0; start < frames; start += block) {
			const n = Math.min(block, frames - start);
			for (let i = 0; i < n; i++) {
				const t = (start + i) / rate;
				phase += (2 * Math.PI * (300 + 200 * Math.sin(t / 30))) / rate;
				const v = Math.round(Math.sin(phase) * 12000);
				buf.writeInt16LE(v, i * 4);
				buf.writeInt16LE(v, i * 4 + 2);
			}
			writeSync(fd, buf, 0, n * 4);
		}
		closeSync(fd);
	});
}

/** A CSV of about `mb` megabytes (header + rows with text, numbers, booleans, dates and quoted fields). */
export function largeCsv(mb = 100): string {
	return once(`table-${mb}mb.csv`, (tmp) => {
		const fd = openSync(tmp, 'w');
		writeSync(fd, 'id,name,city,score,active,joined,notes\n');
		const cities = ['São Paulo', 'Oslo', '北京', '"Cork, IE"', 'Montréal', 'Lagos'];
		let bytes = 0;
		let lines: string[] = [];
		for (let i = 0; bytes < mb * 1e6; i++) {
			const line = `${String(i).padStart(8, '0')},Person ${i},${cities[i % cities.length]},${(i % 1000) / 10},${i % 3 === 0},2024-${String((i % 12) + 1).padStart(2, '0')}-${String((i % 28) + 1).padStart(2, '0')},"Note ${i}, with a comma"\n`;
			lines.push(line);
			bytes += Buffer.byteLength(line);
			if (lines.length === 10_000) {
				writeSync(fd, lines.join(''));
				lines = [];
			}
		}
		writeSync(fd, lines.join(''));
		closeSync(fd);
	});
}

/** A text PDF with `pages` Letter pages (Helvetica, a heading and a few paragraphs per page), written by hand. */
export function largePdf(pages = 200): string {
	return once(`document-${pages}p.pdf`, (tmp) => {
		const objects: string[] = [];
		const add = (body: string) => objects.push(body) && objects.length;
		const catalog = add('');
		const pagesObj = add('');
		const font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
		const kids: number[] = [];
		for (let p = 1; p <= pages; p++) {
			const text = [`BT /F1 24 Tf 72 700 Td (Chapter ${p}) Tj ET`];
			for (let l = 0; l < 30; l++) text.push(`BT /F1 11 Tf 72 ${660 - l * 18} Td (Line ${l + 1} of page ${p}: the quick brown fox jumps over the lazy dog.) Tj ET`);
			const stream = text.join('\n');
			const content = add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
			kids.push(add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${content} 0 R >>`));
		}
		objects[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`;
		objects[pagesObj - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${pages} >>`;
		let out = '%PDF-1.4\n';
		const offsets: number[] = [];
		objects.forEach((body, i) => {
			offsets.push(Buffer.byteLength(out));
			out += `${i + 1} 0 obj\n${body}\nendobj\n`;
		});
		const xref = Buffer.byteLength(out);
		out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
		out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
		const fd = openSync(tmp, 'w');
		writeSync(fd, out);
		closeSync(fd);
	});
}

/** H.264 + AAC 1080p30 MP4 of `seconds` (needs a local ffmpeg; returns undefined without one). */
export function largeVideo(seconds = 600): string | undefined {
	try {
		execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
	} catch {
		return undefined;
	}
	return once(`video-1080p-${seconds}s.mp4`, (tmp) => {
		execFileSync(
			'ffmpeg',
			['-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=size=1920x1080:rate=30:duration=${seconds}`, '-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=48000:duration=${seconds}`,
				'-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '32', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', '-f', 'mp4', tmp],
			{ stdio: 'ignore', timeout: 900_000 }
		);
	});
}

export const sizeOf = (path: string) => statSync(path).size;
