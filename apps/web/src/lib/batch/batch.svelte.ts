/**
 * The batch controller: wraps the UI-free BatchQueue (`@univerter/core/queue`) in Svelte state and adds the
 * browser-only parts (settings, executor, downloads, toasts, selection, recents). Created in the browser only (never
 * during prerendering), once per tab: see `store.svelte.ts`, which shares it across pages.
 */
import { extensionFor, extensionOf, formatBytes, FORMATS, type AnyConverterSpec, type FormatId, type OptionValues, type OutputFile } from '@univerter/core';
import { BatchQueue, type QueueEvent, type QueueRow, type QueueSnapshot, type StallPolicy } from '@univerter/core/queue';
import { toaster, type Option, type PickedFile, type QueueRowData, type UnsupportedKind } from '@univerter/ui';
import { getExecutor, setConcurrency } from '../engine/executor';
import { registry } from '../registry';
import { loadSettings, updateSettings, upgradeOptions } from '../settings';
import { folderOf, planBatch } from '../download/plan';
import { batchZipName, downloadRow, FolderSaver, saveZip } from '../download/save';
import { pushRecent } from '../recent';
import { defaultCores, targetOptions } from './choices';

export { defaultCores };

const EMPTY: QueueSnapshot = {
	rows: [],
	counts: { total: 0, queued: 0, probing: 0, converting: 0, done: 0, failed: 0, cancelled: 0, unsupported: 0, pending: 0, bytes: 0 },
	running: false
};

/** Short type label for chips and "Set all <type> files": the canonical extension, e.g. "PDF". */
export const typeLabel = (format: FormatId) => extensionFor(format).toUpperCase();

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export class BatchController {
	snapshot = $state.raw<QueueSnapshot>(EMPTY);
	autoDownload = $state(false);
	/** null = automatic. */
	concurrency = $state<number | null>(null);
	folder = $state.raw<FolderSaver | undefined>(undefined);
	zipping = $state(false);
	/** Selected row ids (QueueTable checkboxes). Batch actions apply to the selection when it isn't empty. */
	selected = $state.raw<ReadonlySet<string>>(new Set());
	/** Bumped when the options are reset from Settings, so the options panel shows the new values. */
	optionsVersion = $state(0);

	readonly queue: BatchQueue;
	readonly #ui = new WeakMap<QueueRow, { ui: QueueRowData; selected: boolean }>();
	readonly #targets = new Map<FormatId, Option[]>();
	readonly #stop: (() => void)[] = [];

	constructor() {
		const settings = loadSettings();
		this.autoDownload = settings.autoDownload;
		this.concurrency = settings.concurrency;
		if (settings.concurrency) setConcurrency(settings.concurrency);
		this.queue = new BatchQueue({
			registry,
			executor: getExecutor(),
			defaultTarget: (f) => loadSettings().defaultTargets[f],
			onDefaultTargetChange: (f, id) => updateSettings((s) => void (s.defaultTargets[f] = id)),
			initialOptions: (id) => {
				const spec = registry.get(id);
				return spec ? upgradeOptions(spec.options, loadSettings().options[id]) : undefined;
			},
			...(devStall() ? { stall: devStall() } : {})
		});
		this.#stop.push(
			this.queue.subscribe((s) => {
				this.snapshot = s;
				if ([...this.selected].some((id) => !this.queue.get(id))) this.selected = new Set([...this.selected].filter((id) => this.queue.get(id)));
			}),
			this.queue.on((e) => this.#onEvent(e))
		);
	}

	destroy(): void {
		this.#stop.forEach((f) => f());
		this.queue.dispose();
	}

	/** Rows mapped for QueueTable. Unchanged rows keep their object, so Svelte skips them. */
	get rows(): QueueRowData[] {
		const selected = this.selected;
		return this.snapshot.rows.map((r) => {
			const sel = selected.has(r.id);
			let cached = this.#ui.get(r);
			if (!cached || cached.selected !== sel) this.#ui.set(r, (cached = { ui: { ...this.#toUi(r), selected: sel }, selected: sel }));
			return cached.ui;
		});
	}

	/** Rows the batch buttons act on: the selection, or every row when nothing is selected. */
	get scope(): readonly QueueRow[] {
		const rows = this.snapshot.rows;
		return this.selected.size ? rows.filter((r) => this.selected.has(r.id)) : rows;
	}

	/** Every converter some row is set to, for the options panel. */
	get activeConverters(): AnyConverterSpec[] {
		const ids = new Set(this.snapshot.rows.map((r) => r.target).filter((t): t is string => !!t));
		return [...ids].map((id) => registry.get(id)!).filter((s) => s && s.options.fields.length > 0);
	}

	// ---- actions --------------------------------------------------------------------------------------------------

	/** Add files. `preferred` is the converter of the tool page they were added on (used for files it accepts). */
	add(files: readonly PickedFile[], preferred?: string): void {
		if (!files.length) return;
		this.queue.add(files.map((f) => ({ file: f.file, relativePath: f.relativePath, ...(preferred ? { preferredTarget: preferred } : {}) })));
		toaster.info(`Added ${plural(files.length, 'file')} to the queue.`, { duration: 3000 });
	}

	/** Convert the selection (or everything queued), and remember the converters used for the palette's "Recent". */
	start(): void {
		const rows = this.scope.filter((r) => r.target && (r.status === 'queued' || r.status === 'probing'));
		if (!rows.length) return;
		this.queue.start(rows.map((r) => r.id));
		const routes = registry.routes();
		const slugs = rows.map((r) => routes.find((x) => x.converterId === r.target && x.from === r.format)?.slug).filter((s): s is string => !!s);
		pushRecent(...new Set(slugs));
	}

	select(id: string, on: boolean): void {
		const next = new Set(this.selected);
		if (on) next.add(id);
		else next.delete(id);
		this.selected = next;
	}

	selectAll(on: boolean): void {
		this.selected = on ? new Set(this.snapshot.rows.map((r) => r.id)) : new Set();
	}

	/** Remove the selection (or clear the queue when nothing is selected). */
	removeScope(): void {
		if (!this.selected.size) return this.queue.clear();
		for (const id of this.selected) this.queue.remove(id);
		this.selected = new Set();
	}

	/** QueueTable's "Set all <type> files to <converter>". */
	applyType(type: string, converterId: string): void {
		const format = this.snapshot.rows.find((r) => r.format && typeLabel(r.format) === type)?.format;
		if (format) this.queue.setTargetForFormat(format, converterId);
	}

	/**
	 * A suggestion's button: re-run just this row with the suggestion's options. Row-only: nothing is persisted and the
	 * converter's options (and the options panel) don't change.
	 */
	acceptSuggestion(rowId: string, suggestionId: string): void {
		const row = this.queue.get(rowId);
		const s = row && primaryOf(row)?.suggestions?.find((x) => x.id === suggestionId);
		if (s) this.queue.rerun(rowId, s.options);
	}

	setOptions(converterId: string, values: OptionValues): void {
		const resolved = this.queue.setOptions(converterId, values);
		updateSettings((s) => void (s.options[converterId] = resolved));
	}

	/**
	 * Settings → Formats: the output remembered for files of `format` added later (`undefined` forgets it). Rows
	 * already in the queue keep their target.
	 */
	rememberTarget(format: FormatId, converterId: string | undefined): void {
		updateSettings((s) => {
			if (converterId) s.defaultTargets[format] = converterId;
			else delete s.defaultTargets[format];
		});
		this.queue.rememberTarget(format, converterId);
	}

	/** Settings → Restore defaults: forget every remembered output format. */
	forgetTargets(): void {
		updateSettings((s) => void (s.defaultTargets = {}));
		for (const f of Object.keys(FORMATS) as FormatId[]) this.queue.rememberTarget(f, undefined);
	}

	/** Settings → "Reset converter options": every converter back to its defaults, for files that haven't started. */
	resetOptions(): void {
		updateSettings((s) => void (s.options = {}));
		for (const spec of registry.allIncludingHidden()) if (spec.options.fields.length) this.queue.setOptions(spec.id, {});
		this.optionsVersion++;
	}

	setAutoDownload(on: boolean): void {
		this.autoDownload = on;
		updateSettings((s) => void (s.autoDownload = on));
	}

	setConcurrency(n: number | null): void {
		this.concurrency = n;
		setConcurrency(n ?? defaultCores());
		updateSettings((s) => void (s.concurrency = n));
		this.queue.start([]); // lets the queue fill any new slots
	}

	async downloadRow(id: string): Promise<void> {
		const row = this.queue.get(id);
		if (row) await downloadRow(row);
	}

	async downloadAll(): Promise<void> {
		const planned = planBatch(this.scope);
		if (!planned.length) return;
		this.zipping = true;
		try {
			const result = await saveZip(planned, batchZipName());
			if (result === 'saved') toaster.success(`Saved ${plural(planned.length, 'file')} as a zip.`);
		} catch {
			toaster.error("The zip couldn't be saved. Try again, or download files one by one.");
		} finally {
			this.zipping = false;
		}
	}

	async saveToFolder(): Promise<void> {
		let saver: FolderSaver | undefined;
		try {
			saver = await FolderSaver.pick();
		} catch {
			toaster.error("That folder can't be used. Pick another one.");
			return;
		}
		if (!saver) return;
		this.folder = saver;
		const done = this.snapshot.rows.filter((r) => r.status === 'done');
		await Promise.all(done.map((r) => this.#writeToFolder(saver, r)));
		toaster.success(
			done.length
				? `Saved ${plural(done.length, 'file')} to “${saver.name}”. New results will be saved there too.`
				: `Results will be saved to “${saver.name}” as they finish.`
		);
	}

	stopSavingToFolder(): void {
		this.folder = undefined;
	}

	// ---- internals --------------------------------------------------------------------------------------------------

	#onEvent(e: QueueEvent): void {
		if (e.type === 'row-done') {
			if (this.folder) void this.#writeToFolder(this.folder, e.row);
			else if (this.autoDownload) void downloadRow(e.row);
		} else if (e.type === 'batch-finished') {
			const { done, failed, cancelled } = e;
			if (failed) toaster.error(`${plural(done, 'file')} converted, ${failed} failed.`, { title: 'Batch finished' });
			else if (done) toaster.success(`${plural(done, 'file')} converted.`, { title: 'Batch finished' });
			else if (cancelled) toaster.info(`Cancelled ${plural(cancelled, 'file')}.`);
		}
	}

	async #writeToFolder(saver: FolderSaver, row: QueueRow): Promise<void> {
		try {
			await saver.writeRow(row, folderOf(row.relativePath));
		} catch {
			toaster.error(`Couldn't save ${row.name} to “${saver.name}”.`);
		}
	}

	#toUi(r: QueueRow): QueueRowData {
		const format = r.format;
		let targets: Option[] = [];
		if (format) {
			targets = this.#targets.get(format) ?? targetOptions(format);
			this.#targets.set(format, targets);
		}
		const status = r.status;
		const primary = status === 'done' ? primaryOf(r) : undefined;
		// Hide a suggestion whose options this row already runs with (an engine that repeats itself).
		const opts = primary?.suggestions?.length ? this.queue.rowOptions(r.id) : {};
		const suggestions = (primary?.suggestions ?? [])
			.filter((s) => !Object.entries(s.options).every(([k, v]) => JSON.stringify(opts[k]) === JSON.stringify(v)))
			.map(({ id, message, actionLabel }) => ({ id, message, actionLabel }));
		let note: string | undefined;
		if (r.support?.kind === 'fallback') note = `Needs the fallback engine (~${formatBytes(r.support.downloadBytes)} download)`;
		else if (r.support?.kind === 'native' && r.support.note) note = r.support.note;
		return {
			id: r.id,
			name: r.relativePath || r.name,
			size: r.size,
			type: format ? typeLabel(format) : extensionOf(r.name).toUpperCase() || '?',
			...(format ? { cat: FORMATS[format].category } : {}),
			target: r.target ?? '',
			targets,
			status,
			...(r.progress !== undefined ? { progress: r.progress } : {}),
			...(r.label ? { label: r.label } : {}),
			...(r.error ? { error: r.error.message } : {}),
			...(r.error?.detail ? { errorDetail: r.error.detail } : {}),
			...(status === 'failed' && r.error?.code === 'stalled' ? { failTitle: 'Stopped responding' } : {}),
			...(note ? { note } : {}),
			...(r.memory ? { warning: r.memory.message } : {}),
			...(r.outputBytes !== undefined ? { outputSize: r.outputBytes } : {}),
			...(status === 'unsupported' ? { unsupportedKind: unsupportedKind(r.error?.code) } : {}),
			...(primary?.notes?.length ? { notes: primary.notes } : {}),
			...(suggestions.length ? { suggestions } : {})
		};
	}
}

/** The output "Open" and notes refer to: the one marked primary, else the first. */
function primaryOf(row: QueueRow): OutputFile | undefined {
	return row.outputs?.find((o) => o.primary) ?? row.outputs?.[0];
}

/** What an unsupported row's heading says, from the probe's code (or the queue's own format checks). */
/**
 * Dev builds only: a short stall limit for e2e tests of the watchdog (localStorage "univerter.dev.stallMs"). Production
 * always uses the queue's measured defaults (core queue.ts DEFAULT_STALL).
 */
function devStall(): Partial<StallPolicy> | undefined {
	if (!import.meta.env.DEV) return undefined;
	try {
		const ms = Number(globalThis.localStorage?.getItem('univerter.dev.stallMs'));
		return ms > 0 ? { baseMs: ms, perMbMs: 0, firstProgressExtraMs: ms } : undefined;
	} catch {
		return undefined;
	}
}

function unsupportedKind(code: string | undefined): UnsupportedKind {
	switch (code) {
		case 'corrupt-input':
			return 'damaged';
		case 'empty-input':
			return 'empty';
		case 'unsupported-input':
		case 'unknown-format':
		case 'no-converter':
			return 'format';
		default:
			return 'browser';
	}
}

