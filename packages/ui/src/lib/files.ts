import type { PickedFile } from './types.js';

// Minimal typings for the (non-standard but universal) File and Directory Entries API.
interface FsEntry {
	isFile: boolean;
	isDirectory: boolean;
	name: string;
	fullPath: string;
}
interface FsFileEntry extends FsEntry {
	file(ok: (f: File) => void, err: (e: unknown) => void): void;
}
interface FsDirEntry extends FsEntry {
	createReader(): { readEntries(ok: (e: FsEntry[]) => void, err: (e: unknown) => void): void };
}

function entryFile(entry: FsFileEntry): Promise<File | null> {
	return new Promise((resolve) => entry.file(resolve, () => resolve(null)));
}

async function walk(entry: FsEntry, out: PickedFile[]): Promise<void> {
	if (entry.isFile) {
		const file = await entryFile(entry as FsFileEntry);
		if (file) out.push({ file, relativePath: entry.fullPath.replace(/^\//, '') });
		return;
	}
	if (!entry.isDirectory) return;
	const reader = (entry as FsDirEntry).createReader();
	// readEntries returns at most ~100 entries per call; keep reading until it returns an empty batch.
	for (;;) {
		const batch = await new Promise<FsEntry[]>((resolve) => reader.readEntries(resolve, () => resolve([])));
		if (!batch.length) break;
		for (const child of batch) await walk(child, out);
	}
}

/**
 * Collects every file from a drop, walking dropped folders. Must be called synchronously inside the drop handler
 * (DataTransfer items are only readable during the event); the returned promise resolves later.
 * Loose files get relativePath ""; files inside a dropped folder get "folder/sub/file.ext".
 */
export function filesFromDataTransfer(dt: DataTransfer | null): Promise<PickedFile[]> {
	if (!dt) return Promise.resolve([]);
	const entries: FsEntry[] = [];
	const loose: File[] = [];
	for (const item of Array.from(dt.items ?? [])) {
		if (item.kind !== 'file') continue;
		const entry = (item as DataTransferItem & { webkitGetAsEntry?: () => FsEntry | null }).webkitGetAsEntry?.();
		if (entry?.isDirectory) entries.push(entry);
		else {
			const f = item.getAsFile();
			if (f) loose.push(f);
		}
	}
	if (!entries.length && !loose.length && dt.files?.length) loose.push(...Array.from(dt.files));
	const out: PickedFile[] = loose.map((file) => ({ file, relativePath: '' }));
	if (!entries.length) return Promise.resolve(out);
	return (async () => {
		for (const e of entries) await walk(e, out);
		return out;
	})();
}

/** Files from an <input type=file>; folder pickers (webkitdirectory) fill webkitRelativePath. */
export function filesFromInput(input: HTMLInputElement): PickedFile[] {
	return Array.from(input.files ?? []).map((file) => ({ file, relativePath: file.webkitRelativePath ?? '' }));
}

/** Files from a paste event (⌘V / Ctrl+V of copied files or a screenshot). */
export function filesFromClipboard(event: ClipboardEvent): PickedFile[] {
	return Array.from(event.clipboardData?.files ?? []).map((file) => ({ file, relativePath: '' }));
}

/** True while a drag carries files (not text or links). */
export function dragHasFiles(event: DragEvent): boolean {
	return Array.from(event.dataTransfer?.types ?? []).includes('Files');
}
