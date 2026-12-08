<!--
  QueueTable: presentational batch queue. Header (totals + batch-action snippet), a toolbar (select all, "set all
  <type> files to <format>"), then one QueueRow per file in an ARIA table. Rows turn into cards when the table's own
  width is under 44rem (container query), so it reads at 390px. Holds no business state: rows + callbacks in.
  Rendering is keyed and rows use content-visibility, so a few hundred rows stay smooth.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import Inbox from '@lucide/svelte/icons/inbox';
	import { formatBytes } from '@univerter/core/memory';
	import type { Option } from '../lib/types.js';
	import type { QueueCallbacks, QueueRowData } from './queue-types.js';
	import Button from './Button.svelte';
	import Checkbox from './Checkbox.svelte';
	import Icon from './Icon.svelte';
	import QueueRow from './QueueRow.svelte';
	import Select from './Select.svelte';

	interface Props extends QueueCallbacks {
		rows: readonly QueueRowData[];
		label?: string;
		selectable?: boolean;
		onselectall?: (selected: boolean) => void;
		/** "Set all <type> files to <target>". */
		onapplytype?: (type: string, target: string) => void;
		/** Batch buttons: Convert all, Cancel all, Download all (.zip), Save to folder… */
		actions?: Snippet;
		/** Shown instead of rows when the queue is empty. */
		empty?: Snippet;
	}
	let {
		rows,
		label = 'Conversion queue',
		selectable = true,
		onselectall,
		onapplytype,
		actions,
		empty,
		...callbacks
	}: Props = $props();

	const totals = $derived.by(() => {
		let done = 0, failed = 0, active = 0, selected = 0, bytes = 0;
		for (const r of rows) {
			if (r.status === 'done') done++;
			else if (r.status === 'failed') failed++;
			else if (r.status === 'converting') active++;
			if (r.selected) selected++;
			bytes += r.size;
		}
		return { done, failed, active, selected, bytes };
	});
	const types = $derived.by(() => {
		const map = new Map<string, { count: number; targets: readonly Option[] }>();
		for (const r of rows) {
			const t = map.get(r.type);
			if (t) t.count++;
			else if (r.targets.length) map.set(r.type, { count: 1, targets: r.targets });
		}
		return map;
	});
	const typeOptions = $derived([...types].map(([t, v]) => ({ value: t, label: `${t} (${v.count})` })));
	let applyType = $state('');
	let applyTarget = $state('');
	const currentType = $derived(types.has(applyType) ? applyType : (typeOptions[0]?.value ?? ''));
	const targetOptions = $derived(types.get(currentType)?.targets ?? []);
	const currentTarget = $derived(targetOptions.some((o) => o.value === applyTarget) ? applyTarget : (targetOptions[0]?.value ?? ''));

	const allSelected = $derived(rows.length > 0 && totals.selected === rows.length);
	const someSelected = $derived(totals.selected > 0 && !allSelected);
	const n = $derived(rows.length);
</script>

<div class="queue {selectable ? 'with-sel' : ''}">
	<header class="top">
		<div class="totals" aria-live="polite">
			<strong>{n} file{n === 1 ? '' : 's'}</strong>
			<span class="dot" aria-hidden="true">·</span><span>{formatBytes(totals.bytes)}</span>
			{#if totals.active}<span class="dot" aria-hidden="true">·</span><span>{totals.active} converting</span>{/if}
			{#if totals.done}<span class="dot" aria-hidden="true">·</span><span class="ok">{totals.done} done</span>{/if}
			{#if totals.failed}<span class="dot" aria-hidden="true">·</span><span class="bad">{totals.failed} failed</span>{/if}
		</div>
		{#if actions}<div class="actions">{@render actions()}</div>{/if}
	</header>

	{#if n}
		<div class="toolbar">
			{#if selectable}
				<Checkbox
					label={totals.selected ? `${totals.selected} selected` : 'Select all'}
					checked={allSelected}
					indeterminate={someSelected}
					oncheckedchange={(v) => onselectall?.(v)}
				/>
			{/if}
			{#if typeOptions.length}
				<div class="apply" role="group" aria-label="Set target format for a file type">
					<span class="apply-lbl">Set all</span>
					<Select label="File type" hideLabel size="sm" options={typeOptions} value={currentType} onvaluechange={(v) => (applyType = v)} />
					<span class="apply-lbl">files to</span>
					<Select label="Target format" hideLabel size="sm" options={targetOptions} value={currentTarget} onvaluechange={(v) => (applyTarget = v)} />
					<Button size="sm" variant="secondary" disabled={!currentTarget} onclick={() => onapplytype?.(currentType, currentTarget)}>Apply</Button>
				</div>
			{/if}
		</div>

		<div class="table" role="table" aria-label={label} aria-rowcount={n + 1}>
			<div class="thead" role="rowgroup">
				<div class="hrow" role="row">
					{#if selectable}<div role="columnheader"><span class="u-sr-only">Selected</span></div>{/if}
					<div role="columnheader">File</div>
					<div role="columnheader">Size</div>
					<div role="columnheader">Type</div>
					<div role="columnheader">Convert to</div>
					<div role="columnheader">Status</div>
					<div role="columnheader" class="r"><span class="u-sr-only">Actions</span></div>
				</div>
			</div>
			<div role="rowgroup">
				{#each rows as row (row.id)}
					<QueueRow {row} {selectable} {...callbacks} />
				{/each}
			</div>
		</div>
	{:else}
		<div class="empty">
			{#if empty}{@render empty()}{:else}
				<Icon icon={Inbox} size={28} />
				<p><strong>No files yet</strong></p>
				<p class="u-subtle">Files you add show up here, one row each.</p>
			{/if}
		</div>
	{/if}
</div>

<style>
	.queue {
		container: queue / inline-size;
		--q-cols: minmax(0, 2.6fr) 4.5rem 4.5rem minmax(7.5rem, 1fr) minmax(9rem, 1.5fr) 7.5rem;
		background: var(--color-surface);
		border: var(--border);
		border-radius: var(--radius-lg);
		box-shadow: var(--shadow-sm);
		overflow: hidden;
	}
	.with-sel {
		--q-cols: 1.5rem minmax(0, 2.6fr) 4.5rem 4.5rem minmax(7.5rem, 1fr) minmax(9rem, 1.5fr) 7.5rem;
	}
	.top {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3) var(--space-4);
		padding: var(--space-4) var(--space-4) var(--space-3);
	}
	.totals {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: var(--space-1) var(--space-2);
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
	}
	.totals strong {
		font-size: var(--text-lg);
		color: var(--color-ink);
		font-weight: var(--weight-display);
	}
	.dot { color: var(--color-ink-subtle); }
	.ok { color: var(--color-success); font-weight: var(--weight-semibold); }
	.bad { color: var(--color-danger); font-weight: var(--weight-semibold); }
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
		align-items: center;
	}
	.toolbar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3) var(--space-5);
		padding: var(--space-3) var(--space-4);
		background: var(--color-bg);
		border-top: var(--border);
	}
	.apply {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2);
	}
	.apply-lbl {
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
	}
	.hrow {
		display: grid;
		grid-template-columns: var(--q-cols);
		gap: var(--space-3);
		padding: var(--space-2) var(--space-4);
		border-top: var(--border);
		font-size: var(--text-xs);
		font-weight: var(--weight-bold);
		letter-spacing: var(--tracking-label);
		text-transform: uppercase;
		color: var(--color-ink-muted);
	}
	.r { text-align: right; }
	.empty {
		display: grid;
		justify-items: center;
		gap: var(--space-1);
		padding: var(--space-10) var(--space-6);
		border-top: var(--border);
		color: var(--color-ink-muted);
		text-align: center;
	}
	.empty strong { color: var(--color-ink); }

	@container queue (max-width: 44rem) {
		.thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
		.table { padding-bottom: var(--space-3); }
		.toolbar { flex-direction: column; align-items: stretch; }
		.apply { display: grid; grid-template-columns: auto minmax(0, 1fr); }
		.apply :global(.btn) { grid-column: 1 / -1; }
	}
</style>
