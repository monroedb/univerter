#!/usr/bin/env node
// desktop-update-test: the updater, end to end, without GitHub (docs/desktop-plan.md, section 6).
//
//   node scripts/desktop-update-test.mjs [--skip-build]
//
// Builds two test versions of the app (0.0.1 and 0.0.2; debug, this Mac's architecture, with the test hooks of
// `--features selftest` and plain-HTTP updates allowed for 127.0.0.1 only in these builds), signs 0.0.2's update
// archive with the real update key (as scripts/desktop-release.mjs does), serves it from a local server, and checks:
//   1. update:            0.0.1 finds 0.0.2, verifies it, installs it over itself, restarts as 0.0.2, which is current;
//   2. tampered archive:  one byte changed → the signature check fails, nothing is installed;
//   3. version mismatch:  the manifest announces 0.0.3 for 0.0.2's signed archive → refused (requireSignedVersion).
// Nothing leaves the machine: the test builds only ever talk to 127.0.0.1.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const APP_DIR = join(ROOT, 'apps/desktop/src-tauri');
const TARGET = process.env.CARGO_TARGET_DIR ?? join(homedir(), 'Library/Caches/univerter-desktop/target');
const WORK = join(TARGET, 'update-test');
const env = { ...process.env, CARGO_TARGET_DIR: TARGET, PATH: `${join(homedir(), '.cargo/bin')}:${process.env.PATH}` };
if (!env.TAURI_SIGNING_PRIVATE_KEY) {
	env.TAURI_SIGNING_PRIVATE_KEY = join(homedir(), '.tauri/univerter-updater.key');
	env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD ??= execFileSync('security', ['find-generic-password', '-s', 'Univerter updater signing key', '-w'], {
		encoding: 'utf8'
	}).trim();
}
const bundleDir = join(TARGET, 'debug/bundle/macos');
const plistVersion = (app) => execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleShortVersionString', join(app, 'Contents/Info.plist')], { encoding: 'utf8' }).trim();

function build(version, first) {
	const config = { version, plugins: { updater: { dangerousInsecureTransportProtocol: true } }, ...(first ? {} : { build: { beforeBuildCommand: '' } }) };
	const r = spawnSync('cargo', ['tauri', 'build', '--debug', '--bundles', 'app', '--features', 'selftest', '--ci', '--config', JSON.stringify(config)], {
		cwd: APP_DIR,
		stdio: 'inherit',
		env
	});
	if (r.status !== 0) process.exit(1);
	const dir = join(WORK, version);
	rmSync(dir, { recursive: true, force: true });
	mkdirSync(dir, { recursive: true });
	cpSync(join(bundleDir, 'Univerter.app'), join(dir, 'Univerter.app'), { recursive: true, verbatimSymlinks: true });
	cpSync(join(bundleDir, 'Univerter.app.tar.gz'), join(dir, 'Univerter.app.tar.gz'));
	cpSync(join(bundleDir, 'Univerter.app.tar.gz.sig'), join(dir, 'Univerter.app.tar.gz.sig'));
}

if (!process.argv.includes('--skip-build')) {
	mkdirSync(WORK, { recursive: true });
	build('0.0.1', true);
	build('0.0.2', false);
}

// Local update server: /latest.json (per case) and the archive.
let manifest = {};
let archive = Buffer.alloc(0);
const server = createServer((req, res) => {
	if (req.url === '/latest.json') return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(manifest));
	if (req.url === '/Univerter.app.tar.gz') return res.writeHead(200, { 'content-type': 'application/gzip' }).end(archive);
	res.writeHead(404).end();
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

async function runCase(name, { announce, tamper }) {
	const install = join(WORK, 'installed');
	rmSync(install, { recursive: true, force: true });
	mkdirSync(install, { recursive: true });
	cpSync(join(WORK, '0.0.1/Univerter.app'), join(install, 'Univerter.app'), { recursive: true, verbatimSymlinks: true });
	archive = readFileSync(join(WORK, '0.0.2/Univerter.app.tar.gz'));
	if (tamper) (archive = Buffer.from(archive))[archive.length >> 1] ^= 0xff;
	const signature = readFileSync(join(WORK, '0.0.2/Univerter.app.tar.gz.sig'), 'utf8').trim();
	const entry = { signature, url: `${base}/Univerter.app.tar.gz` };
	manifest = { version: announce, notes: 'test', pub_date: new Date().toISOString(), platforms: { 'darwin-aarch64': entry, 'darwin-x86_64': entry } };
	const report = join(WORK, `${name}.report.txt`);
	rmSync(report, { force: true });
	const child = spawn(join(install, 'Univerter.app/Contents/MacOS/univerter-desktop'), [], {
		stdio: 'ignore',
		env: { ...env, UNIVERTER_UPDATE_TEST: '1', UNIVERTER_UPDATE_ENDPOINT: `${base}/latest.json`, UNIVERTER_UPDATE_TEST_REPORT: report }
	});
	child.unref();
	const end = Date.now() + 180_000;
	let lines = [];
	while (Date.now() < end) {
		lines = existsSync(report) ? readFileSync(report, 'utf8').trim().split('\n') : [];
		if (lines.some((l) => l.startsWith('up-to-date') || l.startsWith('error'))) break;
		await new Promise((r) => setTimeout(r, 500));
	}
	// The app exits by itself after reporting; make sure no test copy is left running either way.
	await new Promise((r) => setTimeout(r, 1500));
	const left = spawnSync('pgrep', ['-f', join(install, 'Univerter.app')], { encoding: 'utf8' }).stdout.trim();
	if (left) {
		spawnSync('pkill', ['-f', join(install, 'Univerter.app')]);
		lines.push('(still running: stopped by the test)');
	}
	return { lines, installed: plistVersion(join(install, 'Univerter.app')) };
}

const results = [];
const check = (name, ok, detail) => {
	results.push({ name, ok });
	console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}: ${detail}`);
};

let r = await runCase('update', { announce: '0.0.2' });
check('update', r.lines.join('|') === 'start 0.0.1|found 0.0.2|installed 0.0.2|start 0.0.2|up-to-date 0.0.2' && r.installed === '0.0.2', `${r.lines.join(' → ')}; installed ${r.installed}`);
const sig = spawnSync('codesign', ['--verify', '--deep', '--strict', join(WORK, 'installed/Univerter.app')], { encoding: 'utf8' });
check('updated app signature intact', sig.status === 0, sig.status === 0 ? 'codesign --verify passes' : sig.stderr.trim());

r = await runCase('tampered', { announce: '0.0.2', tamper: true });
check('tampered archive refused', r.lines.some((l) => l.startsWith('error')) && !r.lines.some((l) => l.startsWith('installed') || l.startsWith('(still')) && r.installed === '0.0.1', `${r.lines.join(' → ')}; installed ${r.installed}`);

r = await runCase('mismatch', { announce: '0.0.3' });
check('version mismatch refused', r.lines.some((l) => l.startsWith('error')) && !r.lines.some((l) => l.startsWith('installed') || l.startsWith('(still')) && r.installed === '0.0.1', `${r.lines.join(' → ')}; installed ${r.installed}`);

server.close();
const failed = results.filter((x) => !x.ok).length;
console.log(failed ? `\n${failed} update test(s) FAILED` : '\nAll update tests passed.');
process.exit(failed ? 1 : 0);
