#!/usr/bin/env node
// Licence check (D11): every third-party package whose code ships in apps/web/build must have a row in
// THIRD_PARTY.md. Bundled packages are found from sourcemaps (a `vite build --sourcemap`, followed by a normal
// rebuild so build/ ends without .map files); /engines/** assets from each engine's engine-assets.json. LGPL
// packages must ship as separate files with their licence text next to them.
//
//   node scripts/licences.mjs            # builds with sourcemaps, checks, restores a normal build
//   node scripts/licences.mjs --no-build # analyse an existing sourcemapped build in build/
//
// Prints every shipped package with its declared licence and whether THIRD_PARTY.md mentions it; exits 1 when a
// package is missing from THIRD_PARTY.md or an LGPL package is bundled into a shared chunk.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = resolve(WEB, '../..');
const BUILD = join(WEB, 'build');
const build = !process.argv.includes('--no-build');

if (build) execFileSync('npx', ['vite', 'build', '--sourcemap', 'true', '--logLevel', 'error'], { cwd: WEB, stdio: 'inherit' });

function* walk(dir) {
	for (const e of readdirSync(dir)) {
		const p = join(dir, e);
		if (statSync(p).isDirectory()) yield* walk(p);
		else yield p;
	}
}
const pkgOf = (source) => {
	const i = source.lastIndexOf('node_modules/');
	if (i < 0) return undefined;
	const rest = source.slice(i + 'node_modules/'.length).split('/');
	return rest[0].startsWith('@') ? `${rest[0]}/${rest[1]}` : rest[0];
};

/** package -> Set of shipped files that contain its code */
const shipped = new Map();
const add = (pkg, file) => shipped.set(pkg, (shipped.get(pkg) ?? new Set()).add(relative(BUILD, file)));
let maps = 0;
for (const f of walk(BUILD)) {
	if (!f.endsWith('.map')) continue;
	maps++;
	const { sources = [] } = JSON.parse(readFileSync(f, 'utf8'));
	for (const s of sources) {
		const pkg = pkgOf(s);
		if (pkg) add(pkg, f.replace(/\.map$/, ''));
	}
}
if (!maps) {
	console.error('No sourcemaps in build/: run without --no-build.');
	process.exit(2);
}
// Engine assets copied by copy-engine-assets.mjs.
for (const eng of readdirSync(join(ROOT, 'packages/engines'))) {
	const manifest = join(ROOT, 'packages/engines', eng, 'engine-assets.json');
	if (!existsSync(manifest)) continue;
	for (const { from, to } of JSON.parse(readFileSync(manifest, 'utf8'))) {
		const [a, b] = from.split('/');
		add(a.startsWith('@') ? `${a}/${b}` : a, join(BUILD, 'engines', to));
	}
}

const thirdParty = readFileSync(join(ROOT, 'THIRD_PARTY.md'), 'utf8');
const shippedSection = thirdParty.split(/^## Development only/m)[0];
function licenceOf(pkg) {
	for (const base of [ROOT, ...readdirSync(join(ROOT, 'packages/engines')).map((e) => join(ROOT, 'packages/engines', e)), join(ROOT, 'packages/ui')]) {
		try {
			const p = createRequire(join(base, 'package.json')).resolve(`${pkg}/package.json`);
			const j = JSON.parse(readFileSync(p, 'utf8'));
			return { version: j.version, licence: j.license ?? j.licenses?.map((l) => l.type).join(' OR ') ?? '?' };
		} catch {
			/* next base */
		}
	}
	for (const dir of [join(ROOT, 'node_modules', pkg), ...readdirSync(join(ROOT, 'packages/engines')).map((e) => join(ROOT, 'packages/engines', e, 'node_modules', pkg))]) {
		if (existsSync(join(dir, 'package.json'))) {
			const j = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
			return { version: j.version, licence: j.license ?? '?' };
		}
	}
	return { version: '?', licence: '?' };
}
const mentioned = (pkg) => {
	const bare = pkg.replace(/^@[^/]+\//, '');
	const re = (s) => new RegExp(`(^|[\\s|,(\`/])${s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([\\s|,)\`]|$)`, 'm');
	return re(pkg).test(shippedSection) || (pkg.startsWith('@') && re(bare).test(shippedSection) && shippedSection.includes(pkg.split('/')[0]));
};

let problems = 0;
const rows = [...shipped.keys()].sort().map((pkg) => {
	const { version, licence } = licenceOf(pkg);
	const ok = mentioned(pkg);
	const files = [...shipped.get(pkg)];
	const lgpl = /LGPL/i.test(licence);
	// LGPL code must be its own file (no other package's code in it).
	const shared = lgpl ? files.filter((f) => [...shipped].some(([other, fs]) => other !== pkg && fs.has(f))) : [];
	if (!ok || shared.length) problems++;
	return { pkg, version, licence, ok, files: files.length, shared };
});
const pad = (s, n) => String(s).padEnd(n);
console.log(`${pad('Package', 40)} ${pad('Version', 12)} ${pad('Licence', 28)} THIRD_PARTY.md`);
for (const r of rows) {
	console.log(`${pad(r.pkg, 40)} ${pad(r.version, 12)} ${pad(r.licence, 28)} ${r.ok ? 'listed' : 'MISSING'}${r.shared.length ? `  LGPL code shares a file: ${r.shared.join(', ')}` : ''}`);
}
console.log(`\n${rows.length} third-party packages ship in the build. ${problems ? `${problems} problem(s).` : 'All listed.'}`);
if (build) execFileSync('npx', ['vite', 'build', '--logLevel', 'error'], { cwd: WEB, stdio: 'inherit' }); // restore a build without .map files
process.exit(problems ? 1 : 0);
