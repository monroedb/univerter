/**
 * Desktop app only (docs/desktop.md, "Native features"): files handed over by macOS (Dock, Open With, File → Open…)
 * arrive through the app's injected glue (apps/desktop/src-tauri/src/desktop.js), and "Save next to originals"
 * writes results beside them with the same FolderSaver as "Save to folder…" (never overwriting anything).
 * Only reached behind `__UNIVERTER_DESKTOP__`, so the website build doesn't include it.
 */
import type { QueueRow } from '@univerter/core/queue';
import { toaster, type PickedFile } from '@univerter/ui';
import { FolderSaver } from '../download/save';

interface DesktopGlue {
	attach(add: (files: PickedFile[]) => void): () => void;
	hasSource(file: Blob): boolean;
	sourceFolder(file: Blob): Promise<FileSystemDirectoryHandle & { rootId: number }>;
}

const glue = () => (globalThis as { __univerterDesktop?: DesktopGlue }).__univerterDesktop;

/** Receive files opened through macOS while a batch panel is mounted. Returns the detach function. */
export const attachOpenedFiles = (add: (files: PickedFile[]) => void): (() => void) => glue()?.attach(add) ?? (() => {});

/** A done row whose input came from a known place on disk. */
export const hasOriginal = (row: QueueRow): boolean => row.status === 'done' && !!glue()?.hasSource(row.file);

const files = (n: number) => `${n} ${n === 1 ? 'file' : 'files'}`;

export async function saveNextToOriginals(rows: readonly QueueRow[]): Promise<void> {
	const desktop = glue();
	if (!desktop) return;
	const savers = new Map<number, FolderSaver>(); // one per folder, so names are allocated per folder
	let failed = 0;
	for (const row of rows.filter(hasOriginal)) {
		try {
			const dir = await desktop.sourceFolder(row.file);
			let saver = savers.get(dir.rootId);
			if (!saver) savers.set(dir.rootId, (saver = new FolderSaver(dir)));
			await saver.writeRow(row, '');
		} catch {
			failed++;
			toaster.error(`Couldn't save ${row.name} next to the original.`);
		}
	}
	const written = [...savers.values()].reduce((n, s) => n + s.written, 0);
	if (written) toaster.success(`Saved ${files(written)} next to the originals.`);
	else if (!failed) toaster.info('Nothing to save: only files opened from Finder, the Dock or File → Open… have an original folder.');
}
