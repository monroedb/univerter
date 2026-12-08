#!/usr/bin/env node
// check-crates: the 14-day rule for Rust crates (docs/desktop-plan.md, section 8). The npm counterpart is check-deps.mjs.
//
//   node scripts/check-crates.mjs [--lock apps/desktop/src-tauri/Cargo.lock] [--days 14] [--fix]
//   node scripts/check-crates.mjs --latest tauri tauri-build ...   newest release of each crate that is old enough
//
// For every crates.io package in Cargo.lock: flags versions published less than --days ago and prints the newest
// semver-compatible release that is old enough. --fix pins each one back with `cargo update -p <crate>@<v> --precise`,
// then checks again (a pin-back can change other packages). Yanked crates and advisories are cargo-deny's job (deny.toml).
//
// Network: crates.io API metadata only (crate names, never app data), one request per second as crates.io asks, with a
// generic User-Agent naming this repository. Publish dates never change, so the lockfile's are cached in
// scripts/crates-published.json and repeat runs only ask about crates they haven't seen.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = join(ROOT, 'scripts', 'crates-published.json');
const UA = 'univerter-check-crates (+https://github.com/monroedb/univerter)';
const args = process.argv.slice(2);
const opt = (f, d) => (args.includes(f) ? args[args.indexOf(f) + 1] : d);
const days = Number(opt('--days', '14'));
const cutoff = Date.now() - days * 864e5;
const lockPath = resolve(opt('--lock', join(ROOT, 'apps/desktop/src-tauri/Cargo.lock')));

const cache = existsSync(CACHE) ? JSON.parse(readFileSync(CACHE, 'utf8')) : {};
const crates = new Map();
let lastRequest = 0;
async function versionsOf(name) {
	if (crates.has(name)) return crates.get(name);
	for (let attempt = 0; attempt < 3; attempt++) {
		const wait = lastRequest + 1000 - Date.now();
		if (wait > 0) await new Promise((r) => setTimeout(r, wait));
		lastRequest = Date.now();
		const res = await fetch(`https://crates.io/api/v1/crates/${encodeURIComponent(name)}`, { headers: { 'User-Agent': UA } }).catch(() => null);
		if (res?.status === 404) return crates.set(name, null).get(name);
		if (res?.ok) {
			const doc = await res.json();
			const list = doc.versions.map((v) => ({ num: v.num, created: v.created_at, yanked: v.yanked }));
			for (const v of list) cache[`${name}@${v.num}`] = v.created;
			return crates.set(name, list).get(name);
		}
		await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
	}
	throw new Error(`crates.io lookup failed: ${name}`);
}

const semver = (v) => v.split(/[.+-]/).slice(0, 3).map(Number);
const prerelease = (v) => v.split('+')[0].includes('-'); // build metadata (+spec-1.1.0) isn't a pre-release
// Cargo's default (caret) compatibility: same major, or same minor for 0.x, or same patch for 0.0.x.
function compatible(a, b) {
	const [A, B] = [semver(a), semver(b)];
	if (A[0] !== B[0]) return false;
	if (A[0] > 0) return true;
	if (A[1] !== B[1]) return false;
	return A[1] > 0 || A[2] === B[2];
}
const newer = (a, b) => {
	const [A, B] = [semver(a), semver(b)];
	for (let i = 0; i < 3; i++) if (A[i] !== B[i]) return A[i] - B[i];
	return 0;
};
async function pinFor(name, version) {
	const list = (await versionsOf(name)) ?? [];
	return list
		.filter((v) => !v.yanked && !prerelease(v.num) && Date.parse(v.created) < cutoff && compatible(v.num, version) && newer(v.num, version) <= 0)
		.sort((a, b) => newer(b.num, a.num))[0];
}

function lockPackages() {
	const text = readFileSync(lockPath, 'utf8');
	const out = [];
	for (const block of text.split('[[package]]').slice(1)) {
		const field = (k) => block.match(new RegExp(`^${k} = "([^"]*)"`, 'm'))?.[1];
		const source = field('source') ?? '';
		out.push({ name: field('name'), version: field('version'), registry: source.startsWith('registry+https://github.com/rust-lang/crates.io-index') || source === 'sparse+https://index.crates.io/', source });
	}
	return out;
}

async function check() {
	const pkgs = lockPackages();
	const registry = pkgs.filter((p) => p.registry);
	const fresh = [];
	for (const p of registry) {
		let published = cache[`${p.name}@${p.version}`];
		if (!published) {
			await versionsOf(p.name);
			published = cache[`${p.name}@${p.version}`];
		}
		if (!published) throw new Error(`${p.name}@${p.version} is not on crates.io`);
		if (Date.parse(published) >= cutoff) fresh.push({ ...p, published: published.slice(0, 10), pin: await pinFor(p.name, p.version) });
	}
	// Keep only what the lockfile uses: other versions are looked up again when a pin-back needs them.
	const used = Object.fromEntries(registry.map((p) => `${p.name}@${p.version}`).sort().map((k) => [k, cache[k]]));
	writeFileSync(CACHE, JSON.stringify(used, null, '\t') + '\n');
	const other = pkgs.filter((p) => !p.registry && p.source);
	return { total: pkgs.length, registry: registry.length, other, fresh };
}

if (args.includes('--latest')) {
	for (const name of args.slice(args.indexOf('--latest') + 1).filter((a) => !a.startsWith('--'))) {
		const list = ((await versionsOf(name)) ?? []).filter((v) => !v.yanked && !prerelease(v.num));
		const ok = list.filter((v) => Date.parse(v.created) < cutoff).sort((a, b) => newer(b.num, a.num))[0];
		const newest = list.sort((a, b) => newer(b.num, a.num))[0];
		console.log(`${name}: newest ${newest?.num} (${newest?.created.slice(0, 10)}); newest over ${days} days old: ${ok ? `${ok.num} (${ok.created.slice(0, 10)})` : 'none'}`);
	}
	process.exit(0);
}

let result = await check();
for (let round = 0; args.includes('--fix') && result.fresh.length && round < 10; round++) {
	let changed = false;
	for (const p of result.fresh) {
		if (!p.pin) continue;
		try {
			execFileSync('cargo', ['update', '-p', `${p.name}@${p.version}`, '--precise', p.pin.num], { cwd: dirname(lockPath), stdio: ['ignore', 'ignore', 'pipe'] });
			console.log(`pinned ${p.name} ${p.version} → ${p.pin.num}`);
			changed = true;
		} catch (e) {
			console.log(`could not pin ${p.name} ${p.version} → ${p.pin.num}: ${String(e.stderr).trim().split('\n').slice(-3).join(' | ')}`);
		}
	}
	if (!changed) break;
	result = await check();
}

console.log(`${result.total} packages in ${lockPath.replace(ROOT + '/', '')} (${result.registry} from crates.io).`);
if (result.other.length) console.log(`Not from crates.io (not allowed, see deny.toml): ${result.other.map((p) => `${p.name}@${p.version} ${p.source}`).join(', ')}`);
console.log(`\nPublished in the last ${days} days: ${result.fresh.length}`);
for (const p of result.fresh.sort((a, b) => a.name.localeCompare(b.name)))
	console.log(`  ${p.name}@${p.version} (${p.published}) → pin ${p.pin ? `${p.pin.num} (${p.pin.created.slice(0, 10)})` : 'none old enough in this range: pin the crate that requires it'}`);
process.exit(result.fresh.length || result.other.length ? 1 : 0);
