/**
 * Getting files out of the browser (docs/DECISIONS.md D7). Everything is local: Blob URLs, a streamed zip
 * (client-zip, store-only) and the File System Access API. Nothing touches the network.
 */
import { makeZip } from 'client-zip';
import { NameAllocator, planOutputs, type PlannedOutput } from '@univerter/core';
import type { QueueRow } from '@univerter/core/queue';
import { singleName } from './plan';

/** Object URLs are revoked after this long (an immediate revoke can cancel the download in some browsers). */
const REVOKE_AFTER_MS = 30_000;

type SavePicker = (opts: {
	suggestedName?: string;
	types?: { description: string; accept: Record<string, string[]> }[];
}) => Promise<FileSystemFileHandle & { createWritable(): Promise<WritableStream<Uint8Array>> }>;

type DirPicker = (opts?: { mode?: 'read' | 'readwrite'; id?: string }) => Promise<FileSystemDirectoryHandle>;

const win = () => globalThis as unknown as { showSaveFilePicker?: SavePicker; showDirectoryPicker?: DirPicker };

export const canSaveToFolder = (): boolean => typeof win().showDirectoryPicker === 'function';

const isAbort = (e: unknown) => (e as { name?: string })?.name === 'AbortError';

/** Click a temporary `<a download>` for a Blob, then revoke its URL. */
export function downloadBlob(blob: Blob, name: string): void {
	const url = URL.createObjectURL(blob);
	const a = document.createElement('a');
	a.href = url;
	a.download = name;
	a.rel = 'noopener';
	a.style.display = 'none';
	document.body.append(a);
	a.click();
	a.remove();
	setTimeout(() => URL.revokeObjectURL(url), REVOKE_AFTER_MS);
}

function zipEntries(planned: readonly PlannedOutput[]) {
	const now = new Date();
	return planned.map((p) => ({ name: p.path, input: p.file.blob, lastModified: now }));
}

export type ZipResult = 'saved' | 'downloaded' | 'aborted';

/**
 * Zip `planned` and hand it to the user. Where `showSaveFilePicker` exists the zip streams straight to disk (call
 * this directly from a click so the picker is allowed); otherwise it is built as a Blob and downloaded.
 */
export async function saveZip(planned: readonly PlannedOutput[], zipName: string): Promise<ZipResult> {
	const picker = win().showSaveFilePicker;
	if (picker) {
		let handle: Awaited<ReturnType<SavePicker>> | undefined;
		try {
			handle = await picker({ suggestedName: zipName, types: [{ description: 'Zip archive', accept: { 'application/zip': ['.zip'] } }] });
		} catch (e) {
			if (isAbort(e)) return 'aborted';
			handle = undefined; // picker refused here (e.g. inside a frame): fall back to a download
		}
		if (handle) {
			await makeZip(zipEntries(planned)).pipeTo(await handle.createWritable());
			return 'saved';
		}
	}
	const blob = await new Response(makeZip(zipEntries(planned))).blob();
	downloadBlob(new Blob([blob], { type: 'application/zip' }), zipName);
	return 'downloaded';
}

/** Download one row's result: the file itself, or a zip of its folder when it produced several files. */
export async function downloadRow(row: QueueRow): Promise<void> {
	const outputs = row.outputs ?? [];
	if (!outputs.length) return;
	const name = singleName(row);
	if (outputs.length === 1) {
		downloadBlob(outputs[0]!.blob, name);
		return;
	}
	const planned = planOutputs(row.name, outputs, new NameAllocator());
	const blob = await new Response(makeZip(zipEntries(planned))).blob();
	downloadBlob(new Blob([blob], { type: 'application/zip' }), name);
}

/** "univerter-2026-12-06.zip" (local date). */
export function batchZipName(date = new Date()): string {
	const pad = (n: number) => String(n).padStart(2, '0');
	return `univerter-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}.zip`;
}

/**
 * "Save to folder…": the user picks a folder once; every finished file is written into it as it completes.
 * Names come from one NameAllocator for the folder, and a file that already exists on disk is never overwritten
 * (the next free "name (n).ext" is used instead).
 */
export class FolderSaver {
	readonly #dir: FileSystemDirectoryHandle;
	readonly #names = new NameAllocator();
	#chain: Promise<unknown> = Promise.resolve();
	written = 0;
	readonly name: string;

	/** Use pick() for the folder picker; the desktop app also makes one for a known folder (desktop/originals.ts). */
	constructor(dir: FileSystemDirectoryHandle) {
		this.#dir = dir;
		this.name = dir.name;
	}

	/** Ask for a folder. Resolves undefined if the user cancels or the API is missing. */
	static async pick(): Promise<FolderSaver | undefined> {
		const picker = win().showDirectoryPicker;
		if (!picker) return undefined;
		try {
			return new FolderSaver(await picker({ mode: 'readwrite', id: 'univerter-output' }));
		} catch (e) {
			if (isAbort(e)) return undefined;
			throw e;
		}
	}

	/** Write one row's outputs (queued behind earlier writes so names are allocated in order). */
	writeRow(row: QueueRow, folderPrefix: string): Promise<void> {
		const task = this.#chain.then(async () => {
			const outputs = row.outputs ?? [];
			if (!outputs.length) return;
			for (const p of planOutputs(row.name, outputs, this.#names, folderPrefix)) {
				let path = p.path;
				while (await this.#exists(path)) path = this.#names.allocate(p.path);
				await this.#write(path, p.file.blob);
				this.written++;
			}
		});
		this.#chain = task.catch(() => {});
		return task;
	}

	async #dirFor(path: string, create: boolean): Promise<{ dir: FileSystemDirectoryHandle; leaf: string } | undefined> {
		const parts = path.split('/');
		const leaf = parts.pop()!;
		let dir = this.#dir;
		for (const part of parts) {
			try {
				dir = await dir.getDirectoryHandle(part, { create });
			} catch {
				return undefined;
			}
		}
		return { dir, leaf };
	}

	async #exists(path: string): Promise<boolean> {
		const at = await this.#dirFor(path, false);
		if (!at) return false;
		try {
			await at.dir.getFileHandle(at.leaf);
			return true;
		} catch {
			try {
				await at.dir.getDirectoryHandle(at.leaf);
				return true;
			} catch {
				return false;
			}
		}
	}

	async #write(path: string, blob: Blob): Promise<void> {
		const at = await this.#dirFor(path, true);
		if (!at) throw new Error(`Could not create a folder for ${path}`);
		const handle = await at.dir.getFileHandle(at.leaf, { create: true });
		const writable = await (handle as FileSystemFileHandle & { createWritable(): Promise<WritableStream<Uint8Array>> }).createWritable();
		await blob.stream().pipeTo(writable);
	}
}
