#!/usr/bin/env node
// run-pdf-md: run the PDF→Markdown engine pipeline (same code as the app's worker engine) over the fixtures in Node
// (fixtures/pdf/public/ plus your own PDFs in fixtures/pdf/local/),
// write fixtures/pdf/out/engine/<name>.md, then score them.
//
//   node scripts/run-pdf-md.ts [--no-score] [--label "engine iteration 3 (OCR off)"] [--txt] [--images]
//                              [--ocr off|ask|always] [--ocr-lang eng] [--disable tableOcr,renderRegions,ocrCleanup,blockOrder,creditLines,textlessPages,wrappedTables]
//                              [name-filter ...]
//
// --images also writes fixtures/pdf/out/engine-images/<name>/<name>.md + images/ ("Include images" on).
// --ocr: picture-of-text detection and OCR (default off). "ask" prints the suggestion the app would show;
// "always" OCRs the detected regions with tesseract.js from node_modules and writes fixtures/pdf/out/engine-ocr/.
//
// --disable switches features off (each then behaves as before it): tableOcr, renderRegions, ocrCleanup (iteration 4),
// blockOrder, creditLines (iteration 4.1), textlessPages, wrappedTables (iteration 4.3). All on by default; --enable is kept.
//
// Uses pdfjs-dist's legacy build with local cmaps / standard fonts / wasm. No network.
import { mkdirSync, readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { convertPdf } from '../packages/engines/pdf-md/src/convert.ts';
import type { PdfjsLib } from '../packages/engines/pdf-md/src/extract.ts';
import { nodeOcr } from '../packages/engines/pdf-md/src/ocr-node.ts';
import { nodeCanvas } from '../packages/engines/pdf-md/src/render-node.ts';
import type { OcrMode } from '../packages/engines/pdf-md/src/ocr.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (f: string) => args.includes(f);
const opt = (f: string) => {
	const i = args.indexOf(f);
	return i >= 0 ? args[i + 1] : undefined;
};
const ocr = (opt('--ocr') ?? 'off') as OcrMode;
if (!['off', 'ask', 'always'].includes(ocr)) throw new Error(`--ocr must be off, ask or always (got ${ocr})`);
const ocrLanguage = opt('--ocr-lang') ?? 'eng';
const label = opt('--label') ?? `engine iteration 4 (OCR ${ocr === 'always' ? 'always' : 'off'})`;
const FEATURES = ['tableOcr', 'renderRegions', 'ocrCleanup', 'blockOrder', 'creditLines', 'textlessPages', 'wrappedTables'] as const;
const switches = (name: string) => (opt(name) ?? '').split(',').filter(Boolean);
const disabled = switches('--disable');
const enabled = switches('--enable');
for (const d of [...disabled, ...enabled]) if (!(FEATURES as readonly string[]).includes(d)) throw new Error(`--disable/--enable: unknown feature ${d} (${FEATURES.join(', ')})`);
const features = { ...Object.fromEntries(enabled.map((d) => [d, true])), ...Object.fromEntries(disabled.map((d) => [d, false])) };
const txt = flag('--txt');
const withImages = flag('--images');
const filters = args.filter((a, i) => !a.startsWith('--') && !['--label', '--ocr', '--ocr-lang', '--disable', '--enable'].includes(args[i - 1] ?? ''));

const pdfjsDir = join(ROOT, 'node_modules/pdfjs-dist');
const pdfjs = (await import(join(pdfjsDir, 'legacy/build/pdf.mjs'))) as unknown as PdfjsLib;
const assets = {
	cMapUrl: join(pdfjsDir, 'cmaps') + '/',
	standardFontDataUrl: join(pdfjsDir, 'standard_fonts') + '/',
	wasmUrl: join(pdfjsDir, 'wasm') + '/',
	iccUrl: join(pdfjsDir, 'iccs') + '/'
};

const files: string[] = [];
const pdfDir = join(ROOT, 'fixtures/pdf');
// your own PDFs (fixtures/pdf/local/, gitignored), then the public fixtures
const localDir = join(pdfDir, 'local');
if (existsSync(localDir)) for (const f of readdirSync(localDir)) if (f.endsWith('.pdf')) files.push(join(localDir, f));
for (const f of readdirSync(join(pdfDir, 'public'))) if (f.endsWith('.pdf')) files.push(join(pdfDir, 'public', f));
const selected = files.filter((f) => !filters.length || filters.some((x) => basename(f).includes(x)));

const outName = (txt ? 'engine-txt' : 'engine') + (ocr === 'always' ? '-ocr' : '');
const outDir = join(ROOT, 'fixtures/pdf/out', outName);
mkdirSync(outDir, { recursive: true });
let total = 0;
for (const f of selected) {
	const name = basename(f, '.pdf');
	const t0 = performance.now();
	try {
		let suggestion = '';
		const r = await convertPdf(pdfjs, new Uint8Array(readFileSync(f)), {
			target: txt ? 'txt' : 'md',
			assets,
			ocr,
			ocrLanguage,
			ocrEngine: nodeOcr,
			features,
			onSuggest: (s) => (suggestion = `  suggest: "${s.message}" [${s.actionLabel}] (pages ${s.pages.join(', ')})`),
			onWarn: (m) => console.log(`  warning: ${m}`)
		});
		writeFileSync(join(outDir, `${name}.${txt ? 'txt' : 'md'}`), r.text);
		const ms = performance.now() - t0;
		total += ms;
		let extra = '';
		if (withImages && !txt) {
			const t1 = performance.now();
			const ri = await convertPdf(pdfjs, new Uint8Array(readFileSync(f)), { target: 'md', assets, images: true, canvas: nodeCanvas, features });
			const dir = join(ROOT, 'fixtures/pdf/out/engine-images', name);
			mkdirSync(join(dir, 'images'), { recursive: true });
			writeFileSync(join(dir, `${name}.md`), ri.text);
			for (const im of ri.images) writeFileSync(join(dir, im.path), im.bytes);
			const kb = ri.images.reduce((n, im) => n + im.bytes.length, 0) / 1024;
			const eqs = ri.images.filter((im) => im.path.includes('equation-')).length;
			const drawn = (ri.text.match(/!\[Figure/g) ?? []).length;
			extra = `  images: ${ri.images.length} (${drawn} figures, ${eqs} equations; ${kb.toFixed(0)} KB, ${(performance.now() - t1).toFixed(0)} ms)`;
		}
		console.log(`${name.padEnd(40)} ${String(r.pages).padStart(3)} pages ${r.info.deck ? 'deck' : 'doc '} ${ms.toFixed(0).padStart(6)} ms${extra}${suggestion}`);
		if (r.ocr && ocr === 'always' && (r.ocr.read.length || r.ocr.rejected.length)) {
			const per = r.ocr.read.map((x) => `p${x.page} ${x.ms.toFixed(0)} ms conf ${x.conf.toFixed(0)}${x.tables ? ` (${x.tables} table${x.tables > 1 ? 's' : ''})` : ''}`).join('; ');
			const rej = r.ocr.rejected.map((x) => `p${x.page} ${x.reason ? `table (${x.reason})` : `conf ${x.conf.toFixed(0)}`}`).join('; ');
			console.log(`  ocr: init ${r.ocr.initMs?.toFixed(0)} ms; read ${r.ocr.read.length}: ${per}${rej ? `; rejected: ${rej}` : ''}`);
			for (const c of r.ocr.corrections ?? []) console.log(`  ocr fix p${c.page}: "${c.before}" → "${c.after}" (conf ${c.conf.toFixed(0)})`);
		}
	} catch (e) {
		console.log(`${name.padEnd(40)} FAILED: ${(e as Error).message} ${(e as { detail?: string }).detail ?? ''}`);
	}
}
console.log(`total ${total.toFixed(0)} ms`);

if (!txt && !flag('--no-score') && existsSync(join(ROOT, 'scripts/score-md.ts'))) {
	const scoreArgs = ['scripts/score-md.ts', '--candidates', `fixtures/pdf/out/${outName}`];
	if (!filters.length) scoreArgs.push('--write', 'fixtures/pdf/out/scoreboard.md', '--label', label);
	console.log(execFileSync(process.execPath, scoreArgs, { cwd: ROOT, encoding: 'utf8' }));
}
