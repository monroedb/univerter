#!/usr/bin/env node
// Renders the converter × browser matrix in docs/browser-support.md (between the matrix markers) from the results
// the converter suite writes: test-results/matrix/prod-{chrome,firefox,webkit}.jsonl.
//
//   npx playwright test --project=prod-chrome --project=prod-firefox --project=prod-webkit converters
//   node scripts/browser-matrix.mjs
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DOC = resolve(WEB, '../../docs/browser-support.md');
const BROWSERS = [
	['prod-chrome', 'Chrome'],
	['prod-firefox', 'Firefox'],
	['prod-webkit', 'WebKit (Safari proxy)']
];
const START = '<!-- matrix:start -->';
const END = '<!-- matrix:end -->';

const results = new Map(); // id -> { converter, [project]: {outcome, detail, ms} }
for (const [project] of BROWSERS) {
	const file = join(WEB, 'test-results/matrix', `${project}.jsonl`);
	if (!existsSync(file)) {
		console.error(`missing ${file}: run the converter suite for ${project} first`);
		process.exit(1);
	}
	for (const line of readFileSync(file, 'utf8').split('\n').filter(Boolean)) {
		const r = JSON.parse(line);
		const entry = results.get(r.slug) ?? { converter: r.converter };
		entry[project] = r;
		results.set(r.slug, entry);
	}
}

const ICON = { pass: '✅ pass', 'clear-error': '✅ clear error', unsupported: '🟡 clear unsupported', fail: '❌ FAIL', 'no-fixture': '❌ no fixture', deferred: '⏸ deferred' };
const esc = (s) => String(s).replace(/\|/g, '\\|');
const cell = (r) => {
	if (!r) return '–';
	const head = ICON[r.outcome] ?? r.outcome;
	if (r.outcome === 'pass') return `${head} · ${esc(r.detail)}`;
	if (r.outcome === 'deferred') return head;
	return `${head}: ${esc(r.detail.replace(/^(failed|unsupported|needs-fallback): (Failed|Not supported in this browser|Damaged file) ?/, ''))}`;
};

const rows = [...results.entries()].sort(([a, x], [b, y]) => x.converter.localeCompare(y.converter) || a.localeCompare(b));
const counts = Object.fromEntries(BROWSERS.map(([p]) => [p, {}]));
for (const [, e] of rows) for (const [p] of BROWSERS) if (e[p]) counts[p][e[p].outcome] = (counts[p][e[p].outcome] ?? 0) + 1;

const out = [START, '', `| Route (converter) | ${BROWSERS.map(([, n]) => n).join(' | ')} |`, `|---|${BROWSERS.map(() => '---').join('|')}|`];
for (const [id, e] of rows) out.push(`| \`${id}\` (${e.converter}) | ${BROWSERS.map(([p]) => cell(e[p])).join(' | ')} |`);
out.push('', '**Totals:** ' + BROWSERS.map(([p, n]) => `${n}: ${Object.entries(counts[p]).map(([k, v]) => `${v} ${k}`).join(', ')}`).join(' · '), '', END);

let doc = readFileSync(DOC, 'utf8');
const splice = (text, start, end, lines) => {
	const a = text.indexOf(start);
	const b = text.indexOf(end);
	if (a < 0 || b < 0) throw new Error(`markers ${start} not found in ${DOC}`);
	return text.slice(0, a) + lines.join('\n') + text.slice(b + end.length);
};
doc = splice(doc, START, END, out);

// PDF → Markdown / Text: fixture × mode, one cell per mode (condensed when all three browsers agree), from
// test-results/pdf-matrix/<project>.jsonl written by tests/pdf.prod.spec.ts.
const PDF_START = '<!-- pdf-matrix:start -->';
const PDF_END = '<!-- pdf-matrix:end -->';
const pdf = new Map(); // name -> mode -> project -> {outcome, detail}
const modes = [];
for (const [project] of BROWSERS) {
	const file = join(WEB, 'test-results/pdf-matrix', `${project}.jsonl`);
	if (!existsSync(file)) continue;
	for (const line of readFileSync(file, 'utf8').split('\n').filter(Boolean)) {
		const r = JSON.parse(line);
		if (!modes.includes(r.mode)) modes.push(r.mode);
		const m = pdf.get(r.name) ?? new Map();
		const c = m.get(r.mode) ?? {};
		c[project] = r;
		m.set(r.mode, c);
		pdf.set(r.name, m);
	}
}
if (pdf.size) {
	const MAIN = ['md', 'md-ocr', 'txt', 'md-images'];
	const TITLE = { md: 'Markdown, defaults (OCR Ask)', 'md-ocr': 'Markdown, OCR Always', txt: 'Text, defaults', 'md-images': 'Markdown, Include images' };
	const PICON = { exact: '✅ exact', engine: '🟠 = engine, ≠ truth', 'n/a': '✅ = engine', differs: '❌ app ≠ engine', 'clear-error': '✅ clear error', valid: '✅ valid', placeholder: '🟡 placeholder' };
	const pcell = (c) => {
		if (!c) return '–';
		const vals = BROWSERS.map(([p]) => c[p]).filter(Boolean);
		const label = (r) => `${PICON[r.outcome] ?? r.outcome}${r.detail && !/^engine output|^app ≠/.test(r.detail) ? ` (${esc(r.detail)})` : ''}`;
		const same = vals.every((v) => label(v) === label(vals[0]));
		return same ? `${label(vals[0])}${vals.length === BROWSERS.length ? '' : ` [${vals.length}/3 browsers]`}` : BROWSERS.map(([p, n]) => `${n}: ${c[p] ? label(c[p]) : '–'}`).join('<br>');
	};
	const lines = [PDF_START, '', `| Fixture | ${MAIN.map((m) => TITLE[m]).join(' | ')} |`, `|---|${MAIN.map(() => '---').join('|')}|`];
	for (const name of [...pdf.keys()].sort()) {
		const m = pdf.get(name);
		if (!MAIN.some((k) => m.has(k))) continue;
		lines.push(`| \`${name}\` | ${MAIN.map((k) => pcell(m.get(k))).join(' | ')} |`);
	}
	lines.push('', '| Other PDF checks | Result (Chrome / Firefox / WebKit) |', '|---|---|');
	for (const name of [...pdf.keys()].sort())
		for (const [mode, c] of pdf.get(name)) if (!MAIN.includes(mode)) lines.push(`| \`${name}\`: ${esc(mode)} | ${pcell(c)} |`);
	lines.push('', PDF_END);
	doc = splice(doc, PDF_START, PDF_END, lines);
}
writeFileSync(DOC, doc);
console.log(`wrote ${rows.length} rows to ${DOC}`);
for (const [p, n] of BROWSERS) console.log(`${n}: ${JSON.stringify(counts[p])}`);
