// Shell budget check: gzipped bytes of what a page needs before any interaction (its HTML, stylesheets, entry
// scripts and modulepreloads, plus static imports they pull in). Usage: node scripts/measure-shell.mjs [path ...]
import { readFileSync, existsSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { join, dirname, resolve, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

const BUILD = resolve(dirname(fileURLToPath(import.meta.url)), '../build');
const BUDGET = 150 * 1024;
const gz = (buf) => gzipSync(buf, { level: 9 }).length;

function htmlFor(path) {
	const p = path.replace(/^\//, '');
	return join(BUILD, p.endsWith('.html') ? p : posix.join(p, 'index.html'));
}

/** Static `import ... from "./x.js"` / `import "./x.js"` targets of a JS chunk (dynamic imports are excluded). */
function staticImports(code) {
	const out = [];
	for (const m of code.matchAll(/(?:^|[;}\n])\s*import\s*(?:[\w*{}\s,$]+from\s*)?["']([^"']+)["']/g)) out.push(m[1]);
	for (const m of code.matchAll(/\bexport\s*(?:\*|\{[^}]*\})\s*from\s*["']([^"']+)["']/g)) out.push(m[1]);
	return out;
}

function measure(path) {
	const file = htmlFor(path);
	const html = readFileSync(file);
	const text = html.toString();
	const files = new Set();
	for (const m of text.matchAll(/<link[^>]+href="([^"]+\.(?:js|css))"/g)) files.add(m[1]);
	for (const m of text.matchAll(/import\(["']([^"']+\.js)["']\)/g)) files.add(m[1]);
	for (const m of text.matchAll(/<script[^>]+src="([^"]+\.js)"/g)) files.add(m[1]);
	const abs = (u, from = '/') => (u.startsWith('/') ? u : posix.resolve(posix.dirname(from), u));
	const queue = [...files].map((u) => abs(u, '/' + posix.relative(BUILD, file)));
	const seen = new Set();
	let js = 0, css = 0;
	while (queue.length) {
		const url = queue.shift();
		if (seen.has(url)) continue;
		seen.add(url);
		const f = join(BUILD, url);
		if (!existsSync(f)) continue;
		const buf = readFileSync(f);
		if (url.endsWith('.css')) css += gz(buf);
		else {
			js += gz(buf);
			for (const dep of staticImports(buf.toString())) if (dep.endsWith('.js')) queue.push(abs(dep, url));
		}
	}
	const h = gz(html);
	return { path, html: h, js, css, total: h + js + css, files: seen.size };
}

const kb = (n) => (n / 1024).toFixed(1).padStart(6) + ' KB';
const paths = process.argv.slice(2);
let fail = false;
for (const p of paths.length ? paths : ['/', '/convert/heic-to-jpg/', '/images/']) {
	const r = measure(p);
	if (r.total > BUDGET) fail = true;
	console.log(`${p.padEnd(28)} html ${kb(r.html)}  js ${kb(r.js)}  css ${kb(r.css)}  total ${kb(r.total)}  (${r.files} files)${r.total > BUDGET ? '  OVER BUDGET' : ''}`);
}
process.exit(fail ? 1 : 0);
