#!/usr/bin/env node
// check-deps: the release check for installed dependencies (docs/DECISIONS.md, "Supply chain").
//
//   node scripts/check-deps.mjs [--days 14] [--snapshot <earlier --write output>] [--write <file>]
//
// For every package version in package-lock.json, from the npm registry:
//   - published less than --days ago → prints the newest same-major release that is old enough (a root `overrides` pin);
//   - deprecated, or no longer on the registry (unpublished) → listed;
// then `npm audit` for advisories ("flagged"). --snapshot also re-checks the packages recorded at the freeze.
// --write saves the current under-N-days list as JSON. Exit code 1 when anything needs attention.
// Network: registry.npmjs.org metadata only (package names, never app data).
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const opt = (f, d) => (args.includes(f) ? args[args.indexOf(f) + 1] : d);
const days = Number(opt('--days', '14'));
const cutoff = Date.now() - days * 864e5;
const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'));

const installed = new Map();
for (const [path, info] of Object.entries(lock.packages)) {
	if (!path.includes('node_modules/') || !info.version || info.link) continue;
	const name = path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length);
	installed.set(`${name}@${info.version}`, { name, version: info.version, dev: !!info.dev, resolved: info.resolved ?? '' });
}
const snapshot = opt('--snapshot') ? JSON.parse(readFileSync(opt('--snapshot'), 'utf8')) : [];
for (const s of snapshot) if (!installed.has(`${s.name}@${s.version}`)) installed.set(`${s.name}@${s.version}`, { ...s, fromSnapshot: true });

const docs = new Map();
async function packument(name) {
	if (!docs.has(name)) {
		docs.set(name, (async () => {
			for (let attempt = 0; attempt < 3; attempt++) {
				const res = await fetch(`https://registry.npmjs.org/${name.replace('/', '%2f')}`).catch(() => null);
				if (res?.status === 404) return null;
				if (res?.ok) return res.json();
				await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
			}
			throw new Error(`registry lookup failed: ${name}`);
		})());
	}
	return docs.get(name);
}

const pkgs = [...installed.values()].filter((p) => p.resolved.startsWith('https://registry.npmjs.org/') || p.fromSnapshot || !p.resolved);
const fresh = [], deprecated = [], gone = [], skipped = [];
for (let i = 0; i < pkgs.length; i += 24) {
	await Promise.all(pkgs.slice(i, i + 24).map(async (p) => {
		const doc = await packument(p.name);
		const meta = doc?.versions?.[p.version];
		if (!doc || !meta) return void gone.push(p);
		if (meta.deprecated) deprecated.push({ ...p, message: meta.deprecated });
		const published = Date.parse(doc.time?.[p.version] ?? '');
		if (!Number.isFinite(published)) return void skipped.push(p);
		if (published < cutoff) return;
		const major = p.version.split('.')[0];
		const pin = Object.entries(doc.time)
			.filter(([v, t]) => /^\d+\.\d+\.\d+$/.test(v) && v.split('.')[0] === major && Date.parse(t) < cutoff && !doc.versions[v]?.deprecated)
			.sort((a, b) => Date.parse(b[1]) - Date.parse(a[1]))[0];
		fresh.push({ ...p, published: doc.time[p.version].slice(0, 10), pin: pin ? `${pin[0]} (${pin[1].slice(0, 10)})` : 'none old enough in this major' });
	}));
}

const by = (a, b) => a.name.localeCompare(b.name);
console.log(`${installed.size} package versions checked (${pkgs.length} from the npm registry).`);
console.log(`\nPublished in the last ${days} days: ${fresh.length}`);
for (const p of fresh.sort(by)) console.log(`  ${p.dev ? 'dev ' : 'app '} ${p.name}@${p.version} (${p.published}) → pin ${p.pin}`);
console.log(`\nDeprecated: ${deprecated.length}`);
for (const p of deprecated.sort(by)) console.log(`  ${p.name}@${p.version}: ${p.message}`);
console.log(`\nNo longer on the registry (unpublished): ${gone.length}`);
for (const p of gone.sort(by)) console.log(`  ${p.name}@${p.version}${p.fromSnapshot ? ' (from the freeze snapshot)' : ''}`);
if (skipped.length) console.log(`\nNo publish date (not checked for age): ${skipped.map((p) => `${p.name}@${p.version}`).join(', ')}`);

let advisories = 0;
try {
	execFileSync('npm', ['audit', '--json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
} catch (e) {
	const report = JSON.parse(e.stdout || '{}');
	advisories = Object.keys(report.vulnerabilities ?? {}).length;
	console.log(`\nnpm audit: ${advisories} package(s) with advisories`);
	for (const [name, v] of Object.entries(report.vulnerabilities ?? {})) console.log(`  ${name} (${v.severity}): ${[].concat(v.via).map((x) => x.title ?? x).join('; ')}`);
}
if (!advisories) console.log('\nnpm audit: no advisories');

if (opt('--write')) {
	writeFileSync(opt('--write'), JSON.stringify(fresh.map(({ name, version, dev, published }) => ({ name, version, dev, published })), null, 2) + '\n');
	console.log(`\nwrote ${opt('--write')}`);
}
process.exit(fresh.length || deprecated.length || gone.length || advisories ? 1 : 0);
