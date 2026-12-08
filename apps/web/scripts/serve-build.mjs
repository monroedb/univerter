#!/usr/bin/env node
// serve-build: serve a production build the way the static host will (docs/DECISIONS.md D5), for previews,
// Lighthouse and offline checks. Unlike `vite preview` it applies static/_headers (copied into the build) rule by
// rule, gzips text like the CDN does, and falls back to 404.html with a 404 status.
//
//   node apps/web/scripts/serve-build.mjs [build-dir] [--port 4400] [--host localhost]
//
// No dependencies. Not used in production.
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGzip } from 'node:zlib';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
	const i = args.indexOf(name);
	return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const positional = args.filter((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'));
const root = resolve(positional[0] ?? fileURLToPath(new URL('../build', import.meta.url)));
const port = Number(opt('--port', '4400'));
const host = opt('--host', 'localhost');

if (!existsSync(join(root, 'index.html'))) {
	console.error(`serve-build: no index.html in ${root} (run npm run build -w @univerter/web first)`);
	process.exit(1);
}

const TYPES = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.mjs': 'text/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.json': 'application/json',
	'.webmanifest': 'application/manifest+json',
	'.wasm': 'application/wasm',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.webp': 'image/webp',
	'.avif': 'image/avif',
	'.gif': 'image/gif',
	'.ico': 'image/x-icon',
	'.woff2': 'font/woff2',
	'.woff': 'font/woff',
	'.ttf': 'font/ttf',
	'.txt': 'text/plain; charset=utf-8',
	'.md': 'text/markdown; charset=utf-8',
	'.xml': 'application/xml',
	'.gz': 'application/gzip'
};
const COMPRESSIBLE = /^(text\/|application\/(json|wasm|xml|manifest\+json)|image\/svg\+xml)/;

/** Parse Cloudflare Pages / Netlify `_headers`: a path pattern line, then indented `Name: value` lines. */
function parseHeaders(file) {
	if (!existsSync(file)) return [];
	const rules = [];
	let current;
	for (const raw of readFileSync(file, 'utf8').split(/\r?\n/)) {
		if (!raw.trim() || raw.trim().startsWith('#')) continue;
		if (!/^\s/.test(raw)) {
			const pattern = raw.trim();
			const re = new RegExp('^' + pattern.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$');
			current = { pattern, re, headers: [] };
			rules.push(current);
		} else if (current) {
			const i = raw.indexOf(':');
			if (i > 0) current.headers.push([raw.slice(0, i).trim(), raw.slice(i + 1).trim()]);
		}
	}
	return rules;
}
const rules = parseHeaders(join(root, '_headers'));

/** Every matching rule applies; a header set by several rules is sent several times (CSP: all policies enforced). */
function headersFor(pathname) {
	const out = new Map();
	for (const r of rules) {
		if (!r.re.test(pathname)) continue;
		for (const [k, v] of r.headers) {
			const key = k.toLowerCase();
			out.set(key, [...(out.get(key) ?? []), v]);
		}
	}
	return out;
}

function resolveFile(pathname) {
	const rel = normalize(decodeURIComponent(pathname)).replace(/^([/\\])+/, '');
	const abs = join(root, rel);
	if (abs !== root && !abs.startsWith(root + sep)) return undefined;
	const candidates = [abs, abs + '.html', join(abs, 'index.html')];
	for (const c of candidates) {
		try {
			if (statSync(c).isFile()) return c;
		} catch {
			/* next */
		}
	}
	return undefined;
}

const server = createServer((req, res) => {
	const url = new URL(req.url ?? '/', `http://${host}`);
	if (req.method !== 'GET' && req.method !== 'HEAD') {
		res.writeHead(405, { Allow: 'GET, HEAD' }).end();
		return;
	}
	let file = resolveFile(url.pathname);
	let status = 200;
	if (!file || url.pathname.endsWith('/_headers') || url.pathname.endsWith('/_redirects')) {
		file = join(root, '404.html');
		status = 404;
	}
	const type = TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream';
	for (const [k, v] of headersFor(url.pathname)) res.setHeader(k, v.length === 1 ? v[0] : v);
	res.setHeader('Content-Type', type);
	if (status === 404) res.setHeader('Cache-Control', 'no-cache');
	const gzip = COMPRESSIBLE.test(type) && /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''));
	res.setHeader('Vary', 'Accept-Encoding');
	if (gzip) res.setHeader('Content-Encoding', 'gzip');
	else res.setHeader('Content-Length', statSync(file).size);
	res.writeHead(status);
	if (req.method === 'HEAD') {
		res.end();
		return;
	}
	const stream = createReadStream(file);
	(gzip ? stream.pipe(createGzip({ level: 6 })) : stream).pipe(res);
});

server.listen(port, host, () => {
	console.log(`serve-build: ${root}`);
	console.log(`serve-build: http://${host}:${port}/ (${rules.length} _headers rules)`);
});
