/**
 * What the Settings panel's controls do. With a batch in this tab, the change goes through its controller, so the
 * batch panel shows it at once (and the queue uses it); without one, only the stored settings change, and a batch
 * started later reads them. Either way the change is stored, and `watchSettings` listeners hear about it.
 */
import type { FormatId } from '@univerter/core';
import { updateSettings } from '../settings';

/** The part of the batch controller (batch.svelte.ts) these actions use. */
export interface BatchLike {
	setAutoDownload(on: boolean): void;
	setConcurrency(n: number | null): void;
	rememberTarget(format: FormatId, converterId: string | undefined): void;
	forgetTargets(): void;
	resetOptions(): void;
}

export function setAutoDownload(batch: BatchLike | undefined, on: boolean): void {
	if (batch) batch.setAutoDownload(on);
	else updateSettings((s) => void (s.autoDownload = on));
}

export function setConcurrency(batch: BatchLike | undefined, n: number | null): void {
	if (batch) batch.setConcurrency(n);
	else updateSettings((s) => void (s.concurrency = n));
}

/** Remember the output for files of `format` added later; `undefined` goes back to the default. */
export function setFormatTarget(batch: BatchLike | undefined, format: FormatId, converterId: string | undefined): void {
	if (batch) return batch.rememberTarget(format, converterId);
	updateSettings((s) => {
		if (converterId) s.defaultTargets[format] = converterId;
		else delete s.defaultTargets[format];
	});
}

export function resetConverterOptions(batch: BatchLike | undefined): void {
	if (batch) batch.resetOptions();
	else updateSettings((s) => void (s.options = {}));
}

/**
 * "Restore defaults": General (auto-download off, files at once automatic), Formats (no remembered outputs, every
 * converter's options back to defaults) and Appearance (System). Recent converters and the Mac app's update choice
 * are left alone.
 */
export function restoreDefaults(batch: BatchLike | undefined, setTheme: (pref: 'system') => void): void {
	setAutoDownload(batch, false);
	setConcurrency(batch, null);
	if (batch) batch.forgetTargets();
	else updateSettings((s) => void (s.defaultTargets = {}));
	resetConverterOptions(batch);
	setTheme('system');
}
