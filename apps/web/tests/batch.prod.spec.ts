/**
 * The headline feature on the production build, in Chrome, Firefox and WebKit: 31 mixed files (every category,
 * clashing names, one multi-page PDF set to PNG, an animated GIF that becomes a folder of frames, one deliberately
 * corrupt video) dropped at once → Convert all → Download all (.zip). The zip must hold exactly the outputs of the
 * 30 good files, named by core's NameAllocator rules (`photo.jpg`, `photo (1).jpg`, folders for multi-file outputs),
 * each one a real file of its type; the corrupt file fails on its own row and nothing else is affected.
 */
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { expect, test } from '@playwright/test';
import { NameAllocator, splitName } from '@univerter/core';
import { addFiles, openBatch, probed, row, rows, setTarget, settled, watchNetwork } from './helpers';
import { fixture, registry } from './lib/cases';
import { imageInfo, mediaInfo, unzip } from './lib/validate';

/** [fixture path, sub-folder for the copy] – the sub-folder lets two inputs share a file name. */
const FILES: [string, string?][] = [
	// images (9): four inputs whose default output is photo.jpg, and a GIF → folder of PNG frames
	['images/public/photo.png'],
	['images/public/photo.webp'],
	['images/public/photo.avif'],
	['images/public/photo.heic'],
	['images/public/photo.bmp'],
	['images/public/drawing.svg'],
	['images/public/transparent.png'],
	['images/public/transparent.webp'],
	['images/public/animated.gif'],
	// audio (5)
	['audio/public/tone-stereo-44k.wav'],
	['audio/public/tone-stereo-44k.flac'],
	['audio/public/tone-stereo-44k-vorbis.ogg'],
	['audio/public/tone-stereo-44k-aac.m4a'],
	['audio/public/tone-mono-22k.mp3'],
	// video (4); the .mp4 and .mov share a base name
	['video/public/h264-aac-360p.mp4'],
	['video/public/h264-aac-360p.mov'],
	['video/public/vp9-opus-360p.webm'],
	['video/public/vp8-vorbis-270p.webm'],
	// documents (5); the PDF is switched to PNG (3 pages → a folder); a PowerPoint deck → Markdown
	['docs/public/report.docx'],
	['pptx/public/titles-lists.pptx'],
	['docs/public/page.html'],
	['docs/public/sample.md'],
	['pdf/public/running-header-footer.pdf'],
	// data (7); two different files both named people.csv
	['data/public/people.csv'],
	['data/public/people.csv', 'copy'],
	['data/public/catalog.json'],
	['data/public/config.yaml'],
	['data/public/library.xml'],
	['data/public/workbook.xlsx'],
	['data/public/orders-semicolon-bom.csv'],
	// corrupt (1)
	['video/public/damaged-truncated.mp4']
];
const CORRUPT = 'damaged-truncated.mp4';
const MULTI: Record<string, number> = { 'animated.gif': 6, 'running-header-footer.pdf': 3 };

test('31 mixed files → Convert all → one zip with the right 30 entries; the corrupt file fails on its own row', async ({ page, context }, info) => {
	test.setTimeout(300_000);
	expect(FILES).toHaveLength(31);
	const network = watchNetwork(context);
	const dir = info.outputPath('in');
	const paths = FILES.map(([p, sub]) => {
		const to = join(dir, sub ?? '', basename(p));
		mkdirSync(join(dir, sub ?? ''), { recursive: true });
		copyFileSync(fixture(p), to);
		return to;
	});

	await openBatch(page);
	await addFiles(page, paths);
	await expect(rows(page)).toHaveCount(31);
	await setTarget(page, 'running-header-footer.pdf', 'PNG');
	await probed(page);
	await page.getByRole('button', { name: 'Convert all' }).click();
	await settled(page, 240_000);

	// Every row but the corrupt one is done; the corrupt one failed (or was refused as damaged) with a reason.
	const statuses = await rows(page).evaluateAll((rs) =>
		rs.map((r) => [r.querySelector('[title]')!.getAttribute('title')!, r.getAttribute('data-status')!, r.querySelector('select')?.value ?? ''] as const)
	);
	const bad = statuses.filter(([n, s]) => n !== CORRUPT && s !== 'done');
	expect(bad, 'rows that did not convert').toEqual([]);
	await expect(row(page, CORRUPT)).toHaveAttribute('data-status', /^(failed|unsupported)$/);
	await expect(row(page, CORRUPT)).toContainText(/damaged|can't be read/i);

	// Expected zip layout from core's naming rules, in queue order, from each row's chosen converter.
	const names = new NameAllocator();
	const expectedFiles: string[] = [];
	const expectedFolders: Record<string, number> = {};
	for (const [name, , converter] of statuses) {
		if (name === CORRUPT) continue;
		const spec = registry.require(converter);
		const base = splitName(name).base;
		if (MULTI[name]) expectedFolders[names.allocateFolder(base)] = MULTI[name]!;
		else expectedFiles.push(names.allocate(`${base}.${spec.to}`));
	}
	expect(expectedFiles).toEqual(expect.arrayContaining(['photo.jpg', 'photo (1).jpg', 'people.json', 'people (1).json']));

	const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download all (.zip)' }).click()]);
	expect(download.suggestedFilename()).toMatch(/^univerter-\d{4}-\d{2}-\d{2}\.zip$/);
	const entries = unzip(new Uint8Array(readFileSync((await download.path())!)));
	const all = Object.keys(entries).filter((n) => !n.endsWith('/'));
	const loose = all.filter((n) => !n.includes('/')).sort();
	expect(loose).toEqual([...expectedFiles].sort());
	for (const [folder, count] of Object.entries(expectedFolders)) {
		expect(all.filter((n) => n.startsWith(`${folder}/`)), `${folder}/`).toHaveLength(count);
	}
	expect(all).toHaveLength(expectedFiles.length + Object.values(expectedFolders).reduce((a, b) => a + b, 0));
	expect(expectedFiles.length + Object.keys(expectedFolders).length, 'one entry per good input').toBe(30);

	// Spot-check that the entries are real files of their type (the per-converter suite validates each deeply).
	for (const n of all) {
		const b = entries[n]!;
		expect(b.length, `${n} is not empty`).toBeGreaterThan(0);
		const ext = n.split('.').pop()!;
		if (['jpg', 'png', 'webp', 'avif', 'gif'].includes(ext)) expect(imageInfo(b).format, n).toBe(ext);
		if (['mp3', 'wav', 'ogg', 'flac', 'm4a', 'mp4', 'webm'].includes(ext)) expect((await mediaInfo(b)).duration, n).toBeGreaterThan(1);
		if (ext === 'json') expect(() => JSON.parse(new TextDecoder().decode(b)), n).not.toThrow();
		if (n === 'titles-lists.md') expect(new TextDecoder().decode(b)).toBe(readFileSync(fixture('pptx/public/titles-lists.expected.md'), 'utf8'));
	}
	expect(network, 'no request to another origin, no non-GET request').toEqual([]);
});
