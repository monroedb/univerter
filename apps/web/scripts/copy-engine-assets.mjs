#!/usr/bin/env node
/**
 * Copies engine runtime assets (WASM, workers, cmaps, fonts, models) from node_modules into
 * apps/web/static/engines/, so they are served from our own origin (docs/DECISIONS.md D5/D6) and cached by the
 * service worker on first use. Each engine package declares what it needs in `engine-assets.json`:
 *
 *   [{ "from": "pdfjs-dist/cmaps", "to": "pdfjs/cmaps" }, { "from": "pdfjs-dist/legacy/build/pdf.worker.min.mjs", "to": "pdfjs/pdf.worker.min.mjs" }]
 *
 * `from` is resolved from that package's directory (node module resolution), `to` is relative to static/engines/.
 * Runs before `dev` and `build`. The output folder is generated and gitignored.
 */
import { cpSync, existsSync, readdirSync, readFileSync, rmSync, mkdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');
const outDir = resolve(here, '../static/engines');
const enginesDir = join(root, 'packages/engines');

/**
 * A package's folder. Packages whose `exports` hide `package.json` (e.g. @mediabunny/*-encoder) can't be resolved
 * with `require.resolve('<pkg>/package.json')`, so fall back to walking up node_modules folders.
 */
function packageDir(require, pkgName, fromDir) {
	try {
		return dirname(require.resolve(`${pkgName}/package.json`));
	} catch {
		for (let dir = fromDir; ; dir = dirname(dir)) {
			const candidate = join(dir, 'node_modules', pkgName);
			if (existsSync(join(candidate, 'package.json'))) return candidate;
			if (dirname(dir) === dir) throw new Error(`[engine-assets] cannot find package "${pkgName}" from ${fromDir}`);
		}
	}
}

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

let copied = 0;
/** destination -> resolved source; two engines may share an asset (pdf.js) but must resolve to the same files. */
const owners = new Map();
for (const pkg of readdirSync(enginesDir)) {
	const manifest = join(enginesDir, pkg, 'engine-assets.json');
	if (!existsSync(manifest)) continue;
	const require = createRequire(join(enginesDir, pkg, 'package.json'));
	for (const { from, to } of JSON.parse(readFileSync(manifest, 'utf8'))) {
		const [scopeOrName, ...rest] = from.split('/');
		const pkgName = scopeOrName.startsWith('@') ? `${scopeOrName}/${rest.shift()}` : scopeOrName;
		const pkgDir = packageDir(require, pkgName, join(enginesDir, pkg));
		const src = join(pkgDir, ...rest);
		const dest = join(outDir, to);
		if (!existsSync(src)) throw new Error(`[engine-assets] ${pkg}: "${from}" not found (${src})`);
		const prev = owners.get(to);
		if (prev && prev.src !== src) {
			throw new Error(`[engine-assets] "${to}" comes from two different places: ${prev.src} (${prev.pkg}) and ${src} (${pkg}). Align the versions.`);
		}
		if (prev) continue; // identical shared asset already copied
		owners.set(to, { src, pkg });
		mkdirSync(dirname(dest), { recursive: true });
		cpSync(src, dest, { recursive: true });
		copied++;
		console.log(`[engine-assets] ${pkg}: ${from} -> static/engines/${to}${statSync(src).isDirectory() ? '/' : ''}`);
	}
}
console.log(`[engine-assets] ${copied} asset group(s) copied`);
