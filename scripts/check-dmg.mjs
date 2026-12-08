#!/usr/bin/env node
// check-dmg: fail unless a built .dmg has its install window: the background picture, and Finder's layout file
// (.DS_Store) placing Univerter.app and the Applications link where tauri.conf.json says. Tauri skips this styling on
// CI unless TAURI_BUNDLER_DMG_IGNORE_CI=true, and the .dmg would still build, only plain; this catches that.
//
//   node scripts/check-dmg.mjs <path/to/Univerter_x.y.z_universal.dmg>
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

const dmg = process.argv[2];
if (!dmg || !existsSync(dmg)) throw new Error(`usage: check-dmg.mjs <dmg> (got ${dmg})`);
const conf = JSON.parse(readFileSync(new URL('../apps/desktop/src-tauri/tauri.conf.json', import.meta.url), 'utf8'));
const want = conf.bundle.macOS.dmg;
const mnt = mkdtempSync(join(tmpdir(), 'univerter-dmg-'));
execFileSync('hdiutil', ['attach', '-nobrowse', '-readonly', '-noautoopen', '-mountpoint', mnt, dmg], { stdio: 'ignore' });
const problems = [];
try {
	if (!existsSync(join(mnt, 'Univerter.app/Contents/Info.plist'))) problems.push('Univerter.app is missing');
	if (!existsSync(join(mnt, 'Applications')) || !lstatSync(join(mnt, 'Applications')).isSymbolicLink()) problems.push('the Applications link is missing');
	const bg = join(mnt, '.background', basename(want.background));
	if (!existsSync(bg)) problems.push(`the background picture is missing (.background/${basename(want.background)})`);
	const store = join(mnt, '.DS_Store');
	if (!existsSync(store)) problems.push('no .DS_Store: Finder styling did not run (TAURI_BUNDLER_DMG_IGNORE_CI=true on CI?)');
	else {
		const ds = readFileSync(store);
		if (!ds.includes(Buffer.from('icvp'))) problems.push('.DS_Store has no icon-view settings (background)');
		// An "Iloc" record: UTF-16BE name, "Iloc", "blob", length 16, then x and y (big-endian int32).
		const position = (name) => {
			const key = Buffer.concat([Buffer.from(name, 'utf16le').swap16(), Buffer.from('Ilocblob')]);
			const at = ds.indexOf(key);
			return at < 0 ? null : { x: ds.readInt32BE(at + key.length + 4), y: ds.readInt32BE(at + key.length + 8) };
		};
		for (const [name, p] of [['Univerter.app', want.appPosition], ['Applications', want.applicationFolderPosition]]) {
			const got = position(name);
			if (!got) problems.push(`no position stored for ${name}`);
			else if (got.x !== p.x || got.y !== p.y) problems.push(`${name} is at ${got.x},${got.y}, expected ${p.x},${p.y}`);
		}
	}
} finally {
	execFileSync('hdiutil', ['detach', mnt, '-quiet'], { stdio: 'ignore' });
	rmSync(mnt, { recursive: true, force: true });
}
if (problems.length) {
	console.error(`check-dmg: ${basename(dmg)} is not styled:\n- ${problems.join('\n- ')}`);
	process.exit(1);
}
console.log(`check-dmg: ${basename(dmg)} has its background and icon layout (app ${want.appPosition.x},${want.appPosition.y}; Applications ${want.applicationFolderPosition.x},${want.applicationFolderPosition.y})`);
