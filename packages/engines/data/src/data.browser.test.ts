/// <reference types="vite/client" />
import { type OutputFile, type SerializedError } from '@univerter/core';
import { afterAll, describe, expect, it } from 'vitest';
import type { DataTarget } from './engine.ts';
import peopleCsvUrl from '../../../../fixtures/data/public/people.csv?url';
import peopleXmlUrl from '../../../../fixtures/data/public/expected/people.xml?url';
import workbookUrl from '../../../../fixtures/data/public/workbook.xlsx?url';
import workbookJsonUrl from '../../../../fixtures/data/public/expected/workbook-all.json?url';
import utf16Url from '../../../../fixtures/data/public/people-utf16le.csv?url';

const worker = new Worker(new URL('./test-worker.ts', import.meta.url), { type: 'module' });
afterAll(() => worker.terminate());
let nextId = 1;

interface Result {
	outputs?: OutputFile[];
	error?: SerializedError;
	progress: number[];
}

function run(target: DataTarget, name: string, format: string, blob: Blob, options: Record<string, unknown>, cancelAt?: number): Promise<Result> {
	const id = nextId++;
	const progress: number[] = [];
	return new Promise((resolve) => {
		const onMessage = (ev: MessageEvent) => {
			if (ev.data.id !== id) return;
			if (typeof ev.data.progress === 'number') {
				progress.push(ev.data.progress);
				if (cancelAt !== undefined && ev.data.progress >= cancelAt) worker.postMessage({ cancel: id });
				return;
			}
			worker.removeEventListener('message', onMessage);
			resolve({ ...ev.data, progress });
		};
		worker.addEventListener('message', onMessage);
		worker.postMessage({ id, target, name, format, blob, options });
	});
}

const fetchBlob = async (url: string) => (await fetch(url)).blob();

function bigCsv(rows: number): Blob {
	const parts: string[] = ['id,name,city,amount,flag,notes\n'];
	for (let i = 0; i < rows; i++) {
		parts.push(`${String(i).padStart(7, '0')},Name ${i},"City, ${i % 50}",${(i * 1.25).toFixed(2)},${i % 2 ? 'true' : 'false'},"note ""${i}"" é"\n`);
	}
	return new Blob(parts, { type: 'text/csv' });
}

describe('data engine in a Web Worker', () => {
	it('CSV → XML', async () => {
		const r = await run('xml', 'people.csv', 'csv', await fetchBlob(peopleCsvUrl), { root: 'root', item: 'item', header: true });
		expect(r.error).toBeUndefined();
		expect(await r.outputs![0]!.blob.text()).toBe(await (await fetchBlob(peopleXmlUrl)).text());
	});

	it('XLSX (all sheets) → JSON', async () => {
		const r = await run('json', 'workbook.xlsx', 'xlsx', await fetchBlob(workbookUrl), { indent: '2', header: true, sheets: 'all' });
		expect(r.error).toBeUndefined();
		expect(await r.outputs![0]!.blob.text()).toBe(await (await fetchBlob(workbookJsonUrl)).text());
	});

	it('UTF-16 CSV → YAML', async () => {
		const r = await run('yaml', 'people-utf16le.csv', 'csv', await fetchBlob(utf16Url), { header: true });
		expect(await r.outputs![0]!.blob.text()).toContain('city: 北京');
	});

	it('a ~50 MB CSV → JSON streams without freezing (progress keeps coming)', async () => {
		const blob = bigCsv(800_000);
		const t0 = performance.now();
		const r = await run('json', 'big.csv', 'csv', blob, { indent: '2', header: true });
		const seconds = (performance.now() - t0) / 1000;
		expect(r.error).toBeUndefined();
		const out = r.outputs![0]!.blob;
		console.log(`[bench] ${(blob.size / 2 ** 20).toFixed(0)} MB CSV → ${(out.size / 2 ** 20).toFixed(0)} MB JSON in ${seconds.toFixed(1)} s (worker, ${r.progress.length} progress events)`);
		expect(r.progress.length).toBeGreaterThan(20);
		const tail = await out.slice(out.size - 200).text();
		expect(tail).toMatch(/"id": "0799999"[\s\S]*\]\n$/);
	}, 120_000);

	it('cancel stops a large conversion with a "cancelled" error', async () => {
		const r = await run('xml', 'big.csv', 'csv', bigCsv(400_000), { root: 'root', item: 'item', header: true }, 0.1);
		expect(r.outputs).toBeUndefined();
		expect(r.error?.code).toBe('cancelled');
	}, 60_000);

	it('invalid JSON fails with a line number, not a crash', async () => {
		const r = await run('csv', 'bad.json', 'json', new Blob(['{\n  "a": 1,\n  oops\n}']), { delimiter: ',' });
		expect(r.error?.code).toBe('corrupt-input');
		expect(r.error?.message).toMatch(/line 3/);
	});
});
