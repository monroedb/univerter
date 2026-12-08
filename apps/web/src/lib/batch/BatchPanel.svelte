<!--
  The batch tool: drop zone, queue, batch actions and the options panel. Used by the home page and every tool page,
  all on the one shared BatchController (store.svelte.ts), so the queue survives navigation between them.
  `preferred` (tool pages) is the converter new files default to when it accepts them; its options are always shown.
-->
<script lang="ts">
	import { onMount, type Snippet } from 'svelte';
	import Play from '@lucide/svelte/icons/play';
	import Square from '@lucide/svelte/icons/square';
	import Archive from '@lucide/svelte/icons/archive';
	import FolderDown from '@lucide/svelte/icons/folder-down';
	import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import SlidersHorizontal from '@lucide/svelte/icons/sliders-horizontal';
	import { FORMATS, type AnyConverterSpec } from '@univerter/core';
	import { Button, DropZone, Icon, OptionsForm, QueueTable, Select, Toggle, type PickedFile } from '@univerter/ui';
	import { canSaveToFolder } from '../download/save';
	import DesktopActions from '../desktop/DesktopActions.svelte';
	import OpenedFiles from '../desktop/OpenedFiles.svelte';
	import { registry } from '../registry';
	import { defaultCores } from './batch.svelte';
	import { batchStore } from './store.svelte';

	interface Props {
		/** Converter id that files added here default to (tool pages). */
		preferred?: string;
		/** Hero content above the drop zone; gets whether the queue has rows. */
		hero?: Snippet<[boolean]>;
		dropTitle?: string;
		dropHelper?: string;
		/** File picker filter; drops and pastes still take any file. */
		accept?: string;
	}
	let { preferred, hero, dropTitle = 'Drop files here', dropHelper, accept }: Props = $props();

	const batch = $derived(batchStore.current);
	let canFolder = $state(false);
	let cores = $state(1);
	// Files dropped before the controller exists (hydration) are held, then added.
	let early: PickedFile[] = [];

	onMount(() => {
		const b = batchStore.ensure();
		canFolder = canSaveToFolder();
		cores = defaultCores();
		if (early.length) b.add(early.splice(0), preferred);
	});

	const onfiles = (files: PickedFile[]) => (batch ? batch.add(files, preferred) : early.push(...files));

	const rows = $derived(batch?.rows ?? []);
	const counts = $derived(batch?.snapshot.counts);
	const running = $derived(batch?.snapshot.running ?? false);
	const nSel = $derived(batch?.selected.size ?? 0);
	const scope = $derived(batch && nSel ? batch.scope : (batch?.snapshot.rows ?? []));
	const canStart = $derived(scope.some((r) => r.target && (r.status === 'queued' || r.status === 'probing')));
	const doneInScope = $derived(scope.some((r) => r.status === 'done'));
	const failedInScope = $derived(scope.filter((r) => r.status === 'failed'));

	const allAccept = registry
		.acceptedFormats()
		.flatMap((f) => FORMATS[f].extensions.map((e) => `.${e}`))
		.join(',');

	const concurrencyOptions = $derived([
		{ value: 'auto', label: `Automatic (${cores})` },
		...Array.from({ length: Math.max(8, cores * 2) }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))
	]);

	// Options panel: one converter at a time. A tool page's own converter is always offered first.
	const pinned = $derived(preferred ? registry.get(preferred) : undefined);
	const converters = $derived.by(() => {
		const active = batch?.activeConverters ?? [];
		if (!pinned || !pinned.options.fields.length) return active;
		return [pinned, ...active.filter((s) => s.id !== pinned.id)];
	});
	let chosen = $state('');
	$effect(() => {
		void preferred; // another tool page: show its options first again
		chosen = '';
	});
	const current = $derived<AnyConverterSpec | undefined>(converters.find((c) => c.id === chosen) ?? converters[0]);
</script>

<div class="panel" data-ready={batch ? '' : undefined}>
	<section class="hero" class:has-rows={rows.length > 0} aria-label={hero ? undefined : 'Add files'}>
		{@render hero?.(rows.length > 0)}
		<DropZone
			{onfiles}
			accept={accept ?? allAccept}
			listenPaste
			compact={rows.length > 0}
			title={rows.length ? 'Add more files' : dropTitle}
			helper={dropHelper ?? 'PDFs, images, audio, video and data files. As many as you like, or a whole folder.'}
		/>
		{#if __UNIVERTER_DESKTOP__}
			<OpenedFiles {onfiles} />
		{/if}
	</section>

	{#if batch && rows.length}
		<section class="queue" aria-label="Batch">
			<QueueTable
				{rows}
				label="Files to convert"
				onselect={(id, on) => batch?.select(id, on)}
				onselectall={(on) => batch?.selectAll(on)}
				onapplytype={(type, target) => batch?.applyType(type, target)}
				ontarget={(id, target) => batch?.queue.setTarget(id, target)}
				onretry={(id) => batch?.queue.retry(id)}
				onremove={(id) => batch?.queue.remove(id)}
				oncancel={(id) => batch?.queue.cancel(id)}
				ondownload={(id) => batch?.downloadRow(id)}
				onsuggest={(id, sid) => batch?.acceptSuggestion(id, sid)}
			>
				{#snippet actions()}
					<Button variant="primary" icon={Play} disabled={!canStart} onclick={() => batch?.start()}>
						{nSel ? `Convert selected (${nSel})` : 'Convert all'}
					</Button>
					{#if running}
						<Button variant="secondary" icon={Square} onclick={() => batch?.queue.cancelAll()}>Cancel all</Button>
					{:else if failedInScope.length}
						<Button variant="secondary" icon={RotateCcw} onclick={() => failedInScope.forEach((r) => batch?.queue.retry(r.id))}>
							Retry failed
						</Button>
					{/if}
					<Button variant="secondary" icon={Archive} disabled={!doneInScope} loading={batch?.zipping} onclick={() => batch?.downloadAll()}>
						{nSel ? 'Download selected (.zip)' : 'Download all (.zip)'}
					</Button>
					{#if canFolder}
						<Button variant="secondary" icon={FolderDown} onclick={() => batch?.saveToFolder()}>Save to folder…</Button>
					{/if}
					{#if __UNIVERTER_DESKTOP__}
						<DesktopActions {scope} />
					{/if}
				{/snippet}
			</QueueTable>

			<div class="bar">
				<div class="bar-start">
					<Toggle
						label="Download each file when done"
						description={batch.folder ? 'Off while saving to a folder.' : undefined}
						checked={batch.autoDownload}
						disabled={!!batch.folder}
						onchange={(on) => batch?.setAutoDownload(on)}
					/>
					{#if batch.folder}
						<p class="saving" role="status">
							<Icon icon={FolderDown} size={16} />
							<span>Saving to <strong class="u-mono">{batch.folder.name}</strong></span>
							<button type="button" class="link" onclick={() => batch?.stopSavingToFolder()}>Stop</button>
						</p>
					{/if}
				</div>
				<div class="bar-end">
					<Select
						label="Files at once"
						size="sm"
						options={concurrencyOptions}
						value={batch.concurrency ? String(batch.concurrency) : 'auto'}
						onvaluechange={(v) => batch?.setConcurrency(v === 'auto' ? null : Number(v))}
					/>
					<Button variant="ghost" icon={Trash2} disabled={running} onclick={() => batch?.removeScope()}>
						{nSel ? 'Remove selected' : 'Clear queue'}
					</Button>
				</div>
			</div>
		</section>
	{/if}

	{#if current}
		<section class="options" aria-labelledby="opt-h">
			<header class="opt-head">
				<h2 id="opt-h"><Icon icon={SlidersHorizontal} size={20} /> Options</h2>
				{#if converters.length > 1}
					<Select
						label="Options for"
						size="sm"
						options={converters.map((c) => ({ value: c.id, label: c.label }))}
						value={current.id}
						onvaluechange={(v) => (chosen = v)}
					/>
				{:else}
					<p class="u-muted">{current.label}</p>
				{/if}
			</header>
			<p class="u-muted opt-note">
				Applies to every file set to {current.label} that hasn't started yet. Your choices are remembered on this device.
			</p>
			{#key `${current.id}:${batch ? 1 : 0}`}
				<OptionsForm
					schema={current.options}
					values={batch?.queue.optionsFor(current.id) ?? {}}
					label="{current.label} options"
					onchange={(v) => batchStore.ensure().setOptions(current.id, v)}
				/>
			{/key}
		</section>
	{/if}
</div>

<style>
	.panel {
		display: grid;
		gap: var(--space-8);
	}
	.hero {
		display: grid;
		gap: var(--space-5);
	}
	.queue {
		display: grid;
		gap: var(--space-4);
	}
	.bar {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-end;
		justify-content: space-between;
		gap: var(--space-4);
	}
	.bar-start,
	.bar-end {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-end;
		gap: var(--space-3) var(--space-5);
	}
	.saving {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		margin: 0;
		font-size: var(--text-sm);
	}
	.link {
		border: 0;
		padding: 0 var(--space-1);
		min-height: 32px;
		background: none;
		color: var(--color-accent);
		font: inherit;
		font-weight: var(--weight-semibold);
		text-decoration: underline;
		cursor: pointer;
	}
	.options {
		display: grid;
		gap: var(--space-3);
		padding: var(--space-5);
		background: var(--color-surface);
		border: var(--border);
		border-radius: var(--radius-lg);
		box-shadow: var(--shadow-sm);
	}
	.opt-head {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-end;
		justify-content: space-between;
		gap: var(--space-3);
	}
	.opt-head h2 {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		margin: 0;
		font-size: var(--text-xl);
	}
	.opt-head p,
	.opt-note {
		margin: 0;
		font-size: var(--text-sm);
	}
	@media (max-width: 47.99rem) {
		.panel {
			gap: var(--space-6);
		}
		.bar,
		.bar-start,
		.bar-end {
			align-items: stretch;
			flex-direction: column;
		}
	}
</style>
