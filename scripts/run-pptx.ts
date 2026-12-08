/**
 * Convert .pptx files with the PPTX engine in Node (same code as the app's worker) and print or write the output.
 *
 *   node scripts/run-pptx.ts <file.pptx> [--txt] [--images] [--no-notes] [--ocr off|ask|always] [--out <dir>]
 *
 * Reads only the files named; writes only under --out (default: print to stdout).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { convertPptx } from '../packages/engines/pptx/src/convert.ts';
import { nodeDecoder } from '../packages/engines/pptx/src/decode-node.ts';
import { nodeOcr } from '../packages/engines/pdf-md/src/ocr-node.ts';

const args = process.argv.slice(2);
const flag = (f: string) => args.includes(f);
const opt = (f: string) => {
	const i = args.indexOf(f);
	return i >= 0 ? args[i + 1] : undefined;
};
const files = args.filter((a, i) => a.endsWith('.pptx') && !['--out', '--ocr'].includes(args[i - 1] ?? ''));
const out = opt('--out');
for (const f of files) {
	const t0 = performance.now();
	const r = await convertPptx(new Uint8Array(readFileSync(f)), {
		target: flag('--txt') ? 'txt' : 'md',
		images: flag('--images'),
		notes: !flag('--no-notes'),
		ocr: (opt('--ocr') as 'off' | 'ask' | 'always') ?? 'off',
		ocrEngine: nodeOcr,
		decodeImage: nodeDecoder,
		onWarn: (m) => console.error(`warn: ${m}`),
		onSuggest: (s) => console.error(`suggest: ${s.message} [${s.actionLabel}]`)
	});
	const name = basename(f, '.pptx') + (flag('--txt') ? '.txt' : '.md');
	if (process.env.PPTX_REPORT) console.error(JSON.stringify({ deck: basename(f), exponents: r.report.exponents, joins: (r.report as { joins?: unknown }).joins, diagrams: (r.report as { diagrams?: unknown }).diagrams, ocr: r.report.read }));
	console.error(`${basename(f)}: ${r.slides} slides, ${r.hidden} hidden, ${r.images.length} images, metafile text ${r.report.metafileText}, OCR detected ${JSON.stringify(r.report.detected)} read ${r.report.read.length} rejected ${r.report.rejected.length}, ${Math.round(performance.now() - t0)} ms`);
	if (!out) {
		process.stdout.write(r.text);
		continue;
	}
	mkdirSync(out, { recursive: true });
	writeFileSync(join(out, name), r.text);
	for (const im of r.images) {
		const p = join(out, basename(f, '.pptx'), im.path);
		mkdirSync(dirname(p), { recursive: true });
		writeFileSync(p, im.bytes);
	}
}
