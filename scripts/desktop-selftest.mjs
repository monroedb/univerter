#!/usr/bin/env node
// desktop-selftest: the desktop parity check (docs/desktop-plan.md, section 9).
//
//   node scripts/desktop-selftest.mjs [--manifest apps/desktop/selftest/public.json] [--browsers webkit,chromium]
//                                     [--release] [--intel] [--skip-build] [--skip-app] [--skip-web] [--show-diff]
//
// --release tests the universal (Apple Silicon + Intel) release build instead of the debug build; --intel runs its
// Intel half under Rosetta (`arch -x86_64`). Both are built with the self-test harness, which release builds for
// users never include. --show-diff prints the start of a diff for the first differing files (public manifests only:
// private file contents are never printed).
//
// 1. Builds the website and the app bundle with its self-test harness (`cargo tauri build --debug --bundles app
//    --features selftest`, which also runs `npm run build:desktop`). The bundle is needed for scenarios that hand files
//    over through macOS (`"via": "open"`, the same Apple Event as a Dock drop or Open With).
// 2. Runs the app: each scenario in the manifest goes through the real UI and native saving ("Save to folder…", or
//    "Save next to originals") into fixtures/desktop/local/<manifest>/app/<scenario>/. Copies of the inputs that
//    "open" scenarios place there are left out of the comparison.
// 3. Runs the same scenarios on the website build in Playwright (apps/web/tests/desktop-parity.prod.spec.ts), one
//    unpacked "Download all (.zip)" per browser in fixtures/desktop/local/<manifest>/web-<browser>/<scenario>/.
// 4. Compares every file by SHA-256. The reference is the website in WebKit (the same engine as the app); other
//    browsers are listed for information (canvas-encoded images can differ between browser engines).
// Private manifests (*.private.json) and all outputs stay in git-ignored places.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (f, d) => (args.includes(f) ? args[args.indexOf(f) + 1] : d);
const flag = (f) => args.includes(f);
const manifest = relative(ROOT, resolve(opt('--manifest', 'apps/desktop/selftest/public.json')));
const browsers = opt('--browsers', 'webkit,chromium').split(',');
const project = { webkit: 'prod-webkit', chromium: 'prod-chrome', firefox: 'prod-firefox' };
const out = join(ROOT, 'fixtures/desktop/local', basename(manifest, '.json'));
const scenarioList = JSON.parse(readFileSync(join(ROOT, manifest), 'utf8')).scenarios;
const scenarios = scenarioList.map((s) => s.name);
const inputsOf = (name) => new Set(scenarioList.find((s) => s.name === name).files.map((f) => basename(f)));
const APP_DIR = join(ROOT, 'apps/desktop/src-tauri');
// Build outside ~/Desktop: with iCloud "Desktop & Documents", the file provider tags new folders there with Finder
// attributes, and codesign refuses to sign an app that carries them.
const TARGET = process.env.CARGO_TARGET_DIR ?? join(homedir(), 'Library/Caches/univerter-desktop/target');
const env = { ...process.env, CARGO_TARGET_DIR: TARGET, PATH: `${join(homedir(), '.cargo/bin')}:${process.env.PATH}` };

function run(cmd, argv, options = {}) {
	console.log(`\n$ ${cmd} ${argv.join(' ')}`);
	const r = spawnSync(cmd, argv, { stdio: 'inherit', env, ...options });
	if (r.status !== 0) {
		console.error(`failed (${r.status ?? r.signal}): ${cmd} ${argv.join(' ')}`);
		process.exit(1);
	}
}

if (!flag('--skip-build')) {
	if (!flag('--skip-web')) run('npm', ['run', 'build'], { cwd: ROOT });
	// Test builds don't need signed updater files (bundle.createUpdaterArtifacts), so no signing key is involved.
	const profile = flag('--release') ? ['--target', 'universal-apple-darwin'] : ['--debug'];
	if (!flag('--skip-app'))
		run('cargo', ['tauri', 'build', ...profile, '--bundles', 'app', '--features', 'selftest', '--config', '{"bundle":{"createUpdaterArtifacts":false}}'], { cwd: APP_DIR });
}

if (!flag('--skip-app')) {
	rmSync(join(out, 'app'), { recursive: true, force: true });
	const bundle = flag('--release') ? 'universal-apple-darwin/release/bundle/macos' : 'debug/bundle/macos';
	const exe = join(TARGET, bundle, 'Univerter.app/Contents/MacOS/univerter-desktop');
	const started = Date.now();
	console.log(`\n$ ${flag('--intel') ? 'arch -x86_64 ' : ''}${exe}`);
	const child = spawn(flag('--intel') ? 'arch' : exe, flag('--intel') ? ['-x86_64', exe] : [], {
		cwd: ROOT,
		stdio: ['ignore', 'pipe', 'inherit'],
		env: { ...env, UNIVERTER_SELFTEST: join(ROOT, manifest), UNIVERTER_SELFTEST_OUT: join(out, 'app') }
	});
	// An app built without the harness (e.g. a release build after a failed test build) would just sit there,
	// possibly asking the first-launch update question: stop it if it doesn't announce the self-test quickly.
	let announced = false;
	child.stdout.on('data', (chunk) => {
		process.stdout.write(chunk);
		if (String(chunk).includes('SELFTEST ')) announced = true;
	});
	const guard = setTimeout(() => announced || child.kill(), 60_000);
	const limit = setTimeout(() => child.kill(), 3 * 3600_000);
	const code = await new Promise((r) => child.on('exit', (c, sig) => r(c ?? sig)));
	clearTimeout(guard);
	clearTimeout(limit);
	if (!announced) {
		console.error('The app has no self-test harness (build it with --features selftest); stopped it.');
		process.exit(1);
	}
	if (code !== 0) {
		console.error(`app self-test failed (${code})`);
		process.exit(1);
	}
	console.log(`app: ${((Date.now() - started) / 1000).toFixed(0)} s`);
}

if (!flag('--skip-web')) {
	const started = Date.now();
	run('npx', ['playwright', 'test', ...browsers.map((b) => `--project=${project[b]}`), 'desktop-parity', '--workers=1'], {
		cwd: join(ROOT, 'apps/web'),
		env: { ...env, UNIVERTER_PARITY_MANIFEST: manifest, UNIVERTER_PARITY_OUT: out }
	});
	console.log(`website: ${((Date.now() - started) / 1000).toFixed(0)} s`);
}

// ---- compare ----------------------------------------------------------------------------------------------------
function hashes(dir, skip = new Set()) {
	const map = new Map();
	const walk = (d) => {
		for (const name of readdirSync(d).sort()) {
			const p = join(d, name);
			if (statSync(p).isDirectory()) walk(p);
			else if (!skip.has(relative(dir, p))) map.set(relative(dir, p), createHash('sha256').update(readFileSync(p)).digest('hex'));
		}
	};
	if (existsSync(dir)) walk(dir);
	return map;
}

let failed = false;
let incomplete = false;
console.log(`\nParity: app vs website (${manifest})\n`);
console.log(`| Scenario | Files (app) | ${browsers.map((b) => `Identical to ${b}`).join(' | ')} |`);
console.log(`|---|---|${browsers.map(() => '---').join('|')}|`);
const details = [];
for (const s of scenarios) {
	const app = hashes(join(out, 'app', s), inputsOf(s));
	const cells = browsers.map((b) => {
		const web = hashes(join(out, `web-${b}`, s));
		if (!web.size) {
			if (b === 'webkit') incomplete = true;
			return 'not run';
		}
		const names = new Set([...app.keys(), ...web.keys()]);
		const diff = [...names].filter((n) => app.get(n) !== web.get(n));
		if (diff.length) {
			details.push(`${s} vs ${b}: ${diff.map((n) => `${n}${!app.has(n) ? ' (missing in app)' : !web.has(n) ? ' (only in app)' : ''}`).join(', ')}`);
			if (b === 'webkit' || !app.size) failed = true;
		}
		return diff.length ? `❌ ${names.size - diff.length}/${names.size}` : `✅ ${names.size}/${names.size}`;
	});
	if (!app.size) failed = true;
	console.log(`| ${s} | ${app.size} | ${cells.join(' | ')} |`);
}
if (details.length) console.log(`\nDifferences:\n${details.map((d) => `  ${d}`).join('\n')}`);
if (details.length && flag('--show-diff') && !manifest.includes('.private.')) {
	let shown = 0;
	for (const s of scenarios) {
		for (const b of browsers) {
			const app = hashes(join(out, 'app', s), inputsOf(s));
			const web = hashes(join(out, `web-${b}`, s));
			for (const n of [...app.keys()].filter((n) => web.has(n) && web.get(n) !== app.get(n))) {
				if (shown++ >= 3) break;
				const d = spawnSync('diff', ['-u', join(out, `web-${b}`, s, n), join(out, 'app', s, n)], { encoding: 'utf8' }).stdout;
				console.log(`\n--- ${s}/${n}: website (${b}) vs app ---\n${d.split('\n').slice(0, 40).join('\n')}`);
			}
		}
	}
}
if (failed) console.log('\nFAIL: the app differs from the website in WebKit (or produced nothing).');
else if (incomplete) console.log('\nINCOMPLETE: no website (WebKit) results to compare with; run without --skip-web.');
else console.log('\nPASS: the app matches the website in WebKit, byte for byte.');
process.exit(failed ? 1 : incomplete ? 2 : 0);
