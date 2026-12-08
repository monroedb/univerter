/**
 * Where each converted file goes in a download (a zip or a chosen folder). One NameAllocator per destination, so
 * collisions become `report (1).md`, several outputs from one input become a folder, and a dropped folder's
 * structure is mirrored (`photos/2024/a.jpg`).
 */
import { NameAllocator, planOutputs, splitName, type PlannedOutput } from '@univerter/core';
import type { QueueRow } from '@univerter/core/queue';

/** "photos/2024/a.heic" → "photos/2024"; "" for loose files. */
export function folderOf(relativePath: string): string {
	const i = relativePath.replace(/\\/g, '/').lastIndexOf('/');
	return i > 0 ? relativePath.slice(0, i) : '';
}

/** Plan one done row into an existing namespace. */
export function planRow(row: QueueRow, names: NameAllocator): PlannedOutput[] {
	if (row.status !== 'done' || !row.outputs?.length) return [];
	return planOutputs(row.name, row.outputs, names, folderOf(row.relativePath));
}

/** Plan every done row, in queue order, into one namespace (one zip). Failed and cancelled rows are skipped. */
export function planBatch(rows: readonly QueueRow[]): PlannedOutput[] {
	const names = new NameAllocator();
	return rows.flatMap((r) => planRow(r, names));
}

/** Download name for one row on its own: the output itself, or `<base>.zip` when there are several outputs. */
export function singleName(row: QueueRow): string {
	const outputs = row.outputs ?? [];
	if (outputs.length === 1) return planOutputs(row.name, outputs, new NameAllocator())[0]!.path;
	return `${splitName(row.name).base || 'converted'}.zip`;
}
