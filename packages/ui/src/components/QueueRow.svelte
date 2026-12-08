<!--
  QueueRow: one file in the batch queue (ARIA table row). Name is mono and middle-truncated (full name in title).
  Status is always icon + text (+ progress bar while converting), never colour alone. Light per-row work only.
  A done row can carry suggestions (a sentence + a one-click re-run button) and warnings; they sit on a line of their
  own under the row (desktop) or at the bottom of the card (narrow), so the status column stays compact.
-->
<script lang="ts">
	import Clock from '@lucide/svelte/icons/clock';
	import CircleCheck from '@lucide/svelte/icons/circle-check';
	import CircleAlert from '@lucide/svelte/icons/circle-alert';
	import Ban from '@lucide/svelte/icons/ban';
	import CircleOff from '@lucide/svelte/icons/circle-off';
	import PackageOpen from '@lucide/svelte/icons/package-open';
	import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
	import Download from '@lucide/svelte/icons/download';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import X from '@lucide/svelte/icons/x';
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
	import FileExclamation from '@lucide/svelte/icons/file-exclamation-point';
	import FileX from '@lucide/svelte/icons/file-x';
	import MonitorX from '@lucide/svelte/icons/monitor-x';
	import Lightbulb from '@lucide/svelte/icons/lightbulb';
	import { formatBytes } from '@univerter/core/memory';
	import { splitForMiddleTruncate } from '../lib/format.js';
	import type { QueueCallbacks, QueueRowData, UnsupportedKind } from './queue-types.js';
	import Button from './Button.svelte';
	import Checkbox from './Checkbox.svelte';
	import Chip from './Chip.svelte';
	import Icon from './Icon.svelte';
	import IconButton from './IconButton.svelte';
	import ProgressBar from './ProgressBar.svelte';
	import Select from './Select.svelte';
	import Spinner from './Spinner.svelte';

	interface Props extends QueueCallbacks {
		row: QueueRowData;
		selectable?: boolean;
	}
	let { row, selectable = true, ontarget, onselect, onretry, onremove, ondownload, oncancel, onfallback, onsuggest }: Props = $props();

	const UNSUPPORTED: Record<UnsupportedKind, { title: string; icon: typeof CircleOff; tone: string }> = {
		damaged: { title: 'Damaged file', icon: FileExclamation, tone: 'bad-icon' },
		empty: { title: 'Empty file', icon: FileExclamation, tone: 'bad-icon' },
		format: { title: "Can't convert this kind of file", icon: FileX, tone: 'muted' },
		browser: { title: 'Not supported in this browser', icon: MonitorX, tone: 'muted' }
	};

	const parts = $derived(splitForMiddleTruncate(row.name));
	const busy = $derived(row.status === 'converting');
	// An unsupported row can still be pointed at another converter (that one may take it).
	const locked = $derived(busy || row.status === 'done');
	const pct = $derived(typeof row.progress === 'number' ? Math.round(row.progress * 100) : null);
	const unsupported = $derived(UNSUPPORTED[row.unsupportedKind ?? 'browser']);
	const notes = $derived(row.status === 'done' ? (row.notes ?? []) : []);
	const suggestions = $derived(row.status === 'done' ? (row.suggestions ?? []) : []);
	const extra = $derived(notes.length > 0 || suggestions.length > 0);
</script>

<div class="row" role="row" class:selected={row.selected} class:has-extra={extra} class:sel={selectable} data-status={row.status} data-cat={row.cat}>
	{#if selectable}
		<div class="c-sel" role="cell">
			<Checkbox
				label="Select {row.name}"
				hideLabel
				checked={!!row.selected}
				oncheckedchange={(v) => onselect?.(row.id, v)}
			/>
		</div>
	{/if}
	<div class="c-name" role="cell">
		<span class="name" title={row.name}><span class="head">{parts[0]}</span><span class="tail">{parts[1]}</span></span>
		<span class="meta-sm">{formatBytes(row.size)}</span>
	</div>
	<div class="c-size" role="cell">{formatBytes(row.size)}</div>
	<div class="c-type" role="cell"><Chip tone={row.cat ? 'cat' : 'neutral'} cat={row.cat} size="sm" mono>{row.type}</Chip></div>
	<div class="c-target {row.targets.length ? '' : 'none'}" role="cell">
		{#if row.targets.length}
			<Select
				label="Convert {row.name} to"
				hideLabel
				size="sm"
				options={row.targets}
				value={row.target}
				placeholder="Choose…"
				disabled={locked}
				onvaluechange={(v) => ontarget?.(row.id, v)}
			/>
		{:else}
			<span class="u-subtle">–</span>
		{/if}
	</div>
	<div class="c-status" role="cell">
		{#if row.status === 'queued'}
			<span class="st"><Icon icon={Clock} size={16} />Queued</span>
			{#if row.note}<span class="reason">{row.note}</span>{/if}
		{:else if row.status === 'probing'}
			<span class="st muted"><Spinner size={14} />Checking…</span>
		{:else if row.status === 'converting'}
			<div class="conv">
				<ProgressBar size="sm" value={row.progress ?? null} label="Converting {row.name}" />
				<span class="pct">{pct === null ? 'Working…' : `${pct}%`}</span>
			</div>
			{#if row.label}<span class="reason">{row.label}</span>{/if}
		{:else if row.status === 'done'}
			<span class="st ok"><Icon icon={CircleCheck} size={16} />Done</span>
			{#if row.outputSize !== undefined}<span class="reason">Output {formatBytes(row.outputSize)}</span>{/if}
		{:else if row.status === 'failed'}
			<span class="st bad"><Icon icon={CircleAlert} size={16} />{row.failTitle ?? 'Failed'}</span>
			{#if row.error}<span class="reason err" title={row.errorDetail}>{row.error}</span>{/if}
		{:else if row.status === 'cancelled'}
			<span class="st muted"><Icon icon={Ban} size={16} />Cancelled</span>
		{:else if row.status === 'needs-fallback'}
			<span class="st warn"><Icon icon={PackageOpen} size={16} />Needs fallback engine</span>
			<span class="reason">{row.fallbackBytes ? `~${formatBytes(row.fallbackBytes)} one-time download` : 'One-time download'}</span>
		{:else if row.status === 'unsupported'}
			<span class="st {unsupported.tone}" data-kind={row.unsupportedKind ?? 'browser'}><Icon icon={unsupported.icon} size={16} />{unsupported.title}</span>
			{#if row.error}<span class="reason" class:err={unsupported.tone !== 'muted'}>{row.error}</span>{/if}
		{/if}
		{#if row.warning && row.status !== 'done' && row.status !== 'unsupported'}
			<span class="reason warnline"><Icon icon={TriangleAlert} size={14} />{row.warning}</span>
		{/if}
	</div>
	<div class="c-actions" role="cell">
		{#if row.status === 'needs-fallback'}
			<button type="button" class="load" onclick={() => onfallback?.(row.id)}>Load engine</button>
		{/if}
		{#if busy}
			<IconButton icon={X} label="Cancel {row.name}" size="sm" onclick={() => oncancel?.(row.id)} />
		{/if}
		{#if row.status === 'failed' || row.status === 'cancelled'}
			<IconButton icon={RotateCcw} label="Retry {row.name}" size="sm" onclick={() => onretry?.(row.id)} />
		{/if}
		{#if row.status === 'done'}
			<IconButton icon={Download} label="Download {row.name}" size="sm" variant="secondary" onclick={() => ondownload?.(row.id)} />
		{/if}
		{#if !busy}
			<IconButton icon={Trash2} label="Remove {row.name}" size="sm" variant="danger" onclick={() => onremove?.(row.id)} />
		{/if}
	</div>
	{#if extra}
		<div class="c-extra" role="cell">
			{#each suggestions as s (s.id)}
				<div class="sug" data-suggestion={s.id}>
					<span class="sug-msg"><Icon icon={Lightbulb} size={16} />{s.message}</span>
					<Button size="sm" variant="secondary" aria-label="{s.actionLabel}: {row.name}" onclick={() => onsuggest?.(row.id, s.id)}>
						{s.actionLabel}
					</Button>
				</div>
			{/each}
			{#if notes.length > 2}
				<details class="notes">
					<summary><Icon icon={TriangleAlert} size={14} />{notes.length} warnings</summary>
					<ul>
						{#each notes as n, i (i)}<li>{n}</li>{/each}
					</ul>
				</details>
			{:else if notes.length}
				<ul class="notes" aria-label="Warnings for {row.name}">
					{#each notes as n, i (i)}<li><Icon icon={TriangleAlert} size={14} />{n}</li>{/each}
				</ul>
			{/if}
		</div>
	{/if}
</div>

<style>
	.row {
		display: grid;
		grid-template-columns: var(--q-cols);
		align-items: center;
		gap: var(--space-3);
		min-height: 56px;
		padding: var(--space-2) var(--space-4);
		border-top: var(--border);
		content-visibility: auto;
		contain-intrinsic-size: auto 56px;
	}
	.row.selected {
		background: var(--color-cat-tint);
	}
	.row:hover {
		background: color-mix(in srgb, var(--color-bg-2) 60%, transparent);
	}
	.row.selected:hover {
		background: var(--color-cat-tint-strong);
	}
	.c-sel {
		display: grid;
		place-items: center;
	}
	.c-name {
		min-width: 0;
	}
	.name {
		display: flex;
		min-width: 0;
		font-family: var(--font-mono);
		font-size: var(--text-sm);
		font-weight: var(--weight-medium);
		white-space: nowrap;
	}
	.head {
		overflow: hidden;
		text-overflow: ellipsis;
		min-width: 1ch;
	}
	.tail {
		flex: none;
	}
	.meta-sm {
		display: none;
	}
	.c-size,
	.meta-sm,
	.pct {
		font-family: var(--font-mono);
		font-size: var(--text-xs);
		color: var(--color-ink-muted);
		white-space: nowrap;
	}
	.c-status {
		display: grid;
		gap: 2px;
		min-width: 0;
		font-size: var(--text-sm);
	}
	.st {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		font-weight: var(--weight-semibold);
	}
	.ok :global(svg) { color: var(--color-success); }
	.bad { color: var(--color-danger); }
	.bad-icon :global(svg) { color: var(--color-danger); }
	.warn :global(svg) { color: var(--color-warning); }
	.muted { color: var(--color-ink-muted); }
	.reason {
		font-size: var(--text-xs);
		color: var(--color-ink-muted);
		line-height: var(--leading-snug);
	}
	.warnline {
		display: inline-flex;
		align-items: flex-start;
		gap: 4px;
		color: var(--color-ink);
	}
	.warnline :global(svg) {
		flex: none;
		margin-top: 1px;
		color: var(--color-warning);
	}
	.err {
		color: var(--color-ink);
	}
	.conv {
		display: grid;
		grid-template-columns: 1fr auto;
		align-items: center;
		gap: var(--space-2);
	}
	.c-actions {
		display: flex;
		align-items: center;
		justify-content: flex-end;
		gap: 2px;
	}
	.load {
		height: 32px;
		padding: 0 var(--space-3);
		border: var(--border-width) solid var(--color-line-strong);
		border-radius: var(--radius-sm);
		background: var(--color-warning-soft);
		color: var(--color-ink);
		font-size: var(--text-xs);
		font-weight: var(--weight-bold);
		white-space: nowrap;
	}
	.load:hover {
		border-color: var(--color-control);
	}

	/* ---- suggestions and warnings on a done row ---- */
	.c-extra {
		grid-column: 1 / -1;
		display: grid;
		gap: var(--space-2);
		min-width: 0;
		padding-bottom: var(--space-1);
	}
	.sel .c-extra {
		grid-column: 2 / -1;
	}
	.sug {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2) var(--space-3);
		padding: var(--space-2) var(--space-2) var(--space-2) var(--space-3);
		border: var(--border-width) solid var(--color-line-strong);
		border-radius: var(--radius);
		background: var(--color-accent-tint);
	}
	.sug-msg {
		display: inline-flex;
		align-items: flex-start;
		gap: var(--space-2);
		flex: 1 1 16rem;
		min-width: 0;
		font-size: var(--text-sm);
		font-weight: var(--weight-medium);
		line-height: var(--leading-snug);
	}
	.sug-msg :global(svg) {
		flex: none;
		margin-top: 2px;
		color: var(--color-accent);
	}
	.notes {
		margin: 0;
		padding: 0;
		list-style: none;
		font-size: var(--text-xs);
		line-height: var(--leading-snug);
		color: var(--color-ink);
	}
	ul.notes {
		display: grid;
		gap: 2px;
	}
	.notes li {
		display: flex;
		align-items: flex-start;
		gap: 6px;
	}
	.notes :global(svg) {
		flex: none;
		margin-top: 1px;
		color: var(--color-warning);
	}
	details.notes ul {
		display: grid;
		gap: 2px;
		margin: var(--space-1) 0 0;
		padding-left: calc(14px + 6px + 1.1em);
	}
	details.notes li {
		display: list-item;
		list-style: disc;
	}
	details.notes summary {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		min-height: 32px;
		font-weight: var(--weight-semibold);
		cursor: pointer;
	}
	details.notes summary::after {
		content: '▸';
		color: var(--color-ink-muted);
	}
	details.notes[open] summary::after {
		content: '▾';
	}

	/* ---- narrow container: each row becomes a card ---- */
	@container queue (max-width: 44rem) {
		.row {
			grid-template-columns: auto minmax(0, 1fr) auto;
			grid-template-areas:
				'sel name type'
				'sel target target'
				'sel status status'
				'sel actions actions';
			gap: var(--space-2) var(--space-3);
			align-items: start;
			margin: var(--space-2) var(--space-3) 0;
			padding: var(--space-3);
			border: var(--border);
			border-radius: var(--radius);
			background: var(--color-surface);
			box-shadow: var(--shadow-xs);
			contain-intrinsic-size: auto 180px;
		}
		.row:hover { background: var(--color-surface); }
		.row.selected, .row.selected:hover { background: var(--color-cat-tint); }
		.c-sel { grid-area: sel; padding-top: 2px; }
		.c-name { grid-area: name; display: grid; gap: 2px; }
		.c-size { display: none; }
		.meta-sm { display: block; }
		.c-type { grid-area: type; }
		.c-target { grid-area: target; }
		.c-target.none { display: none; }
		.c-status { grid-area: status; }
		.c-actions {
			grid-area: actions;
			justify-content: flex-start;
			flex-wrap: wrap;
			gap: var(--space-1);
			margin-left: -6px;
		}
		.c-actions:empty { display: none; }
		.load { height: 40px; }
		.row.has-extra {
			grid-template-areas:
				'sel name type'
				'sel target target'
				'sel status status'
				'sel extra extra'
				'sel actions actions';
		}
		.c-extra, .sel .c-extra { grid-area: extra; }
	}
</style>
