#!/usr/bin/env node
// desktop-release: build the macOS app for release and prepare the files of a GitHub Release (docs/desktop-plan.md,
// section 6). It never creates or publishes a release itself: the release workflow makes a *draft*
// (.github/workflows/desktop-release.yml), and only the owner publishes it.
//
//   node scripts/desktop-release.mjs [--out <dir>] [--notes <file>] [--base-url <url>] [--skip-build]
//
// 1. `cargo tauri build --target universal-apple-darwin` (Apple Silicon + Intel): Univerter.app, the .dmg, and the
//    updater archive Univerter.app.tar.gz signed with the update key (signature bound to the app version).
// 2. Collects the release files in <out> (default: <cargo target dir>/desktop-release/<version>/):
//    Univerter_<v>_universal.dmg, the same disk image as Univerter.dmg (a version-free name, so the website's
//    /releases/latest/download/Univerter.dmg link always gets the newest published version),
//    Univerter_<v>_universal.app.tar.gz (+ .sig), latest.json, SHA256SUMS.txt.
//    The .dmg must have its install window (background, icon layout): scripts/check-dmg.mjs, run here.
//    latest.json points the updater at <base-url>/Univerter_<v>_universal.app.tar.gz; the default base URL is the
//    GitHub Release for tag desktop-v<version>.
//
// The update signing key: TAURI_SIGNING_PRIVATE_KEY (+ _PASSWORD) when set (the release workflow's secrets);
// otherwise ~/.tauri/univerter-updater.key with its password from the login Keychain (item "Univerter updater
// signing key"). The key is never copied into the repository or the output folder.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const APP_DIR = join(ROOT, 'apps/desktop/src-tauri');
const args = process.argv.slice(2);
const opt = (f, d) => (args.includes(f) ? args[args.indexOf(f) + 1] : d);
const conf = JSON.parse(readFileSync(join(APP_DIR, 'tauri.conf.json'), 'utf8'));
const version = conf.version;
const tag = `desktop-v${version}`;
// Outside ~/Desktop: iCloud's file provider tags folders there with Finder attributes that codesign refuses.
const TARGET = process.env.CARGO_TARGET_DIR ?? join(homedir(), 'Library/Caches/univerter-desktop/target');
const out = resolve(opt('--out', join(TARGET, 'desktop-release', version)));
const baseUrl = opt('--base-url', `https://github.com/monroedb/univerter/releases/download/${tag}`).replace(/\/$/, '');
const env = { ...process.env, CARGO_TARGET_DIR: TARGET, PATH: `${join(homedir(), '.cargo/bin')}:${process.env.PATH}` };

if (!args.includes('--skip-build')) {
	if (!env.TAURI_SIGNING_PRIVATE_KEY) {
		const key = join(homedir(), '.tauri/univerter-updater.key');
		if (!existsSync(key)) throw new Error(`No update signing key: set TAURI_SIGNING_PRIVATE_KEY or create ${key}`);
		env.TAURI_SIGNING_PRIVATE_KEY = key; // a path works as well as the key's contents
		env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD ??= execFileSync('security', ['find-generic-password', '-s', 'Univerter updater signing key', '-w'], {
			encoding: 'utf8'
		}).trim();
	}
	// CI=true keeps the build non-interactive; TAURI_BUNDLER_DMG_IGNORE_CI=true still lets Tauri script Finder to lay
	// out the .dmg window (background, icon positions). Locally, macOS may ask once to let the terminal control Finder.
	const r = spawnSync('cargo', ['tauri', 'build', '--target', 'universal-apple-darwin', '--ci'], {
		cwd: APP_DIR,
		stdio: 'inherit',
		env: { ...env, CI: 'true', TAURI_BUNDLER_DMG_IGNORE_CI: 'true' }
	});
	if (r.status !== 0) process.exit(r.status ?? 1);
}

const bundle = join(TARGET, 'universal-apple-darwin/release/bundle');
const files = {
	dmg: [join(bundle, `dmg/Univerter_${version}_universal.dmg`), `Univerter_${version}_universal.dmg`],
	archive: [join(bundle, 'macos/Univerter.app.tar.gz'), `Univerter_${version}_universal.app.tar.gz`],
	signature: [join(bundle, 'macos/Univerter.app.tar.gz.sig'), `Univerter_${version}_universal.app.tar.gz.sig`]
};
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const [from, name] of Object.values(files)) {
	if (!existsSync(from)) throw new Error(`missing build output: ${from}`);
	copyFileSync(from, join(out, name));
}
const check = spawnSync(process.execPath, [join(ROOT, 'scripts/check-dmg.mjs'), join(out, files.dmg[1])], { stdio: 'inherit' });
if (check.status !== 0) process.exit(check.status ?? 1);
copyFileSync(join(out, files.dmg[1]), join(out, 'Univerter.dmg'));

const signature = readFileSync(files.signature[0], 'utf8').trim();
const notesFile = opt('--notes');
const entry = { signature, url: `${baseUrl}/${files.archive[1]}` };
const latest = {
	version,
	notes: notesFile ? readFileSync(notesFile, 'utf8').trim() : `Univerter ${version}`,
	pub_date: new Date().toISOString(),
	// One universal archive serves both kinds of Mac.
	platforms: { 'darwin-aarch64': entry, 'darwin-x86_64': entry }
};
writeFileSync(join(out, 'latest.json'), JSON.stringify(latest, null, 2) + '\n');

const sums = [files.dmg[1], 'Univerter.dmg', files.archive[1]].map((n) => `${createHash('sha256').update(readFileSync(join(out, n))).digest('hex')}  ${n}`);
writeFileSync(join(out, 'SHA256SUMS.txt'), sums.join('\n') + '\n');
console.log(`\nRelease files for ${tag} in ${out}:`);
console.log(execFileSync('ls', ['-la', out], { encoding: 'utf8' }));
