import type { Category } from '@univerter/core';
import type { Option } from '../lib/types.js';

export type QueueStatus =
	| 'queued'
	| 'probing'
	| 'converting'
	| 'done'
	| 'failed'
	| 'cancelled'
	| 'needs-fallback'
	| 'unsupported';

/** One row of the batch queue. Plain data: the queue store owns it, QueueTable only renders it. */
export interface QueueRowData {
	id: string;
	name: string;
	/** Bytes. */
	size: number;
	/** Detected type label, e.g. "PDF", "PNG". Also the key for "apply to all <type> files". */
	type: string;
	cat?: Category;
	/** Selected target format value ("" when none chosen). */
	target: string;
	/** Target formats this file can convert to. */
	targets: readonly Option[];
	status: QueueStatus;
	/** 0..1 while converting; omit for indeterminate. */
	progress?: number;
	/** Short engine label while converting ("Page 3 of 40"). */
	label?: string;
	/** Readable reason for failed / unsupported. */
	error?: string;
	/** Technical detail for a failure (shown as a tooltip, never file contents). */
	errorDetail?: string;
	/** Heading for a failed row instead of "Failed", e.g. "Stopped responding" (the stall watchdog gave up). */
	failTitle?: string;
	/** Support info for a waiting row, e.g. "Needs the fallback engine (~12 MB download)". */
	note?: string;
	/** Warning shown with an icon on any status but done, e.g. a memory warning. */
	warning?: string;
	/** Size of the fallback engine to download, in bytes (needs-fallback). */
	fallbackBytes?: number;
	/** Output size once done. */
	outputSize?: number;
	/**
	 * Why an unsupported row can't run, so the heading says what to do about it: the file is damaged or empty, this
	 * tool can't take this kind of file, or this browser can't. Defaults to 'browser'.
	 */
	unsupportedKind?: UnsupportedKind;
	/** Non-fatal warnings on a done row ("Page 4 was scaled down."). Shown as a list; collapsed when more than 2. */
	notes?: readonly string[];
	/** One-click follow-ups on a done row ("4 slides are pictures of text." + "Read 4 slides with OCR"). */
	suggestions?: readonly QueueSuggestion[];
	selected?: boolean;
}

export type UnsupportedKind = 'damaged' | 'empty' | 'format' | 'browser';

export interface QueueSuggestion {
	id: string;
	message: string;
	actionLabel: string;
}

export interface QueueCallbacks {
	ontarget?: (id: string, target: string) => void;
	onselect?: (id: string, selected: boolean) => void;
	onretry?: (id: string) => void;
	onremove?: (id: string) => void;
	ondownload?: (id: string) => void;
	oncancel?: (id: string) => void;
	/** "Load engine" on a needs-fallback row. */
	onfallback?: (id: string) => void;
	/** A suggestion's button: re-run this row with the suggestion's options. */
	onsuggest?: (id: string, suggestionId: string) => void;
}
