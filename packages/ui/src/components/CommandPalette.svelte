<!--
  CommandPalette (⌘K / Ctrl+K): a modal <dialog> holding an ARIA 1.2 combobox (the search input) that controls a
  grouped listbox. Focus stays in the input; arrows move aria-activedescendant, Enter chooses, Esc closes, Home/End
  jump. Data and the filter come in via props (default: fuzzyFilter). Purely presentational: `onselect` does the work.
-->
<script lang="ts" module>
	import type { Category } from '@univerter/core';
	import type { IconComponent } from '../lib/types.js';
	export interface PaletteItem {
		id: string;
		label: string;
		group: string;
		description?: string;
		keywords?: string[];
		cat?: Category;
		icon?: IconComponent;
		/** Small right-aligned hint, e.g. "PDF → MD". */
		meta?: string;
	}
</script>

<script lang="ts">
	import Search from '@lucide/svelte/icons/search';
	import CornerDownLeft from '@lucide/svelte/icons/corner-down-left';
	import SearchX from '@lucide/svelte/icons/search-x';
	import { fuzzyFilter } from '../lib/fuzzy.js';
	import { wrapTab } from '../lib/focus.js';
	import { isApplePlatform } from '../lib/platform.js';
	import Icon from './Icon.svelte';
	import IconTile from './IconTile.svelte';
	import Kbd from './Kbd.svelte';

	interface Props {
		open?: boolean;
		items: readonly PaletteItem[];
		/** Group display order; groups not listed follow in first-seen order. */
		groups?: readonly string[];
		filter?: (items: readonly PaletteItem[], query: string) => PaletteItem[];
		onselect?: (item: PaletteItem) => void;
		placeholder?: string;
		label?: string;
		/** Listen for ⌘K / Ctrl+K on the window and toggle. */
		hotkey?: boolean;
		/** Max results per group while a query is typed. */
		limit?: number;
		footerNote?: string;
	}
	let {
		open = $bindable(false),
		items,
		groups = [],
		filter = fuzzyFilter,
		onselect,
		placeholder = 'Search converters and formats…',
		label = 'Search',
		hotkey = true,
		limit = 8,
		footerNote
	}: Props = $props();

	const uid = $props.id();
	let dialog: HTMLDialogElement | undefined = $state();
	let input: HTMLInputElement | undefined = $state();
	let query = $state('');
	let active = $state(0);
	let opener: HTMLElement | null = null;
	let mac = $state(false);

	const grouped = $derived.by(() => {
		const results = filter(items, query);
		const order = [...groups];
		const map = new Map<string, PaletteItem[]>();
		for (const it of results) {
			if (!map.has(it.group)) {
				map.set(it.group, []);
				if (!order.includes(it.group)) order.push(it.group);
			}
			const list = map.get(it.group)!;
			if (!query.trim() || list.length < limit) list.push(it);
		}
		let index = 0;
		return order
			.filter((g) => map.get(g)?.length)
			.map((g) => ({ name: g, items: map.get(g)!.map((item) => ({ item, index: index++ })) }));
	});
	const flat = $derived(grouped.flatMap((g) => g.items.map((x) => x.item)));
	const activeItem = $derived(flat[active]);
	const optId = (i: number) => `cp-${uid}-o${i}`;

	$effect(() => {
		// reset the highlight whenever the result list changes
		void query;
		active = 0;
	});

	$effect(() => {
		if (!dialog) return;
		if (open && !dialog.open) {
			opener = document.activeElement as HTMLElement | null;
			query = '';
			active = 0;
			dialog.showModal();
			input?.focus();
		} else if (!open && dialog.open) dialog.close();
	});

	$effect(() => {
		mac = isApplePlatform();
		if (!hotkey) return;
		const onKey = (e: KeyboardEvent) => {
			if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
				e.preventDefault();
				open = !open;
			}
		};
		window.addEventListener('keydown', onKey);
		return () => window.removeEventListener('keydown', onKey);
	});

	function scrollActive() {
		queueMicrotask(() => document.getElementById(optId(active))?.scrollIntoView({ block: 'nearest' }));
	}

	function choose(item: PaletteItem | undefined) {
		if (!item) return;
		open = false;
		onselect?.(item);
	}

	function onkeydown(e: KeyboardEvent) {
		const n = flat.length;
		if (e.key === 'ArrowDown') {
			e.preventDefault();
			if (n) active = (active + 1) % n;
			scrollActive();
		} else if (e.key === 'ArrowUp') {
			e.preventDefault();
			if (n) active = (active - 1 + n) % n;
			scrollActive();
		} else if (e.key === 'Home' && e.ctrlKey) {
			e.preventDefault();
			active = 0;
			scrollActive();
		} else if (e.key === 'End' && e.ctrlKey) {
			e.preventDefault();
			active = Math.max(0, n - 1);
			scrollActive();
		} else if (e.key === 'Enter') {
			e.preventDefault();
			choose(activeItem);
		}
	}

	function handleClose() {
		open = false;
		const el = opener;
		opener = null;
		if (el?.isConnected) el.focus();
	}
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions (Esc is native) -->
<dialog
	bind:this={dialog}
	class="palette"
	aria-label={label}
	onclose={handleClose}
	onclick={(e) => {
		if (e.target === dialog) open = false;
	}}
	onkeydown={(e) => dialog && wrapTab(e, dialog)}
>
	<div class="panel">
		<div class="search">
			<Icon icon={Search} size={20} />
			<input
				bind:this={input}
				bind:value={query}
				{onkeydown}
				type="text"
				class="input"
				role="combobox"
				aria-label={label}
				aria-expanded="true"
				aria-controls="cp-{uid}-list"
				aria-autocomplete="list"
				aria-activedescendant={activeItem ? optId(active) : undefined}
				autocomplete="off"
				autocapitalize="off"
				spellcheck="false"
				{placeholder}
			/>
			<Kbd>Esc</Kbd>
		</div>

		<div id="cp-{uid}-list" class="list" role="listbox" aria-label="Results">
			{#each grouped as g, gi (g.name)}
				<div role="group" aria-labelledby="cp-{uid}-g{gi}" class="group">
					<div id="cp-{uid}-g{gi}" class="u-label glabel" role="presentation">{g.name}</div>
					{#each g.items as { item, index } (item.id)}
						<!-- svelte-ignore a11y_click_events_have_key_events (keyboard handled on the combobox input) -->
						<div
							id={optId(index)}
							role="option"
							tabindex="-1"
							aria-selected={index === active}
							class="opt"
							data-cat={item.cat}
							onmousemove={() => (active = index)}
							onmousedown={(e) => e.preventDefault()}
							onclick={() => choose(item)}
						>
							{#if item.icon}<IconTile icon={item.icon} cat={item.cat} size="md" />{/if}
							<span class="txt">
								<span class="olabel">{item.label}</span>
								{#if item.description}<span class="odesc">{item.description}</span>{/if}
							</span>
							{#if item.meta}<span class="meta">{item.meta}</span>{/if}
							<span class="enter" aria-hidden="true"><Icon icon={CornerDownLeft} size={16} /></span>
						</div>
					{/each}
				</div>
			{/each}
		</div>
		{#if !flat.length}
			<div class="empty">
				<Icon icon={SearchX} size={28} />
				<p><strong>No matches for “{query}”</strong></p>
				<p class="u-subtle">Try a format like “pdf” or “png to webp”.</p>
			</div>
		{/if}

		<div class="u-sr-only" role="status">{open && query ? `${flat.length} result${flat.length === 1 ? '' : 's'}` : ''}</div>

		<footer class="foot">
			<span><Kbd label="Up arrow">↑</Kbd><Kbd label="Down arrow">↓</Kbd> to move</span>
			<span><Kbd label="Enter">↵</Kbd> to open</span>
			<span class="hide-sm"><Kbd label={mac ? 'Command' : 'Control'}>{mac ? '⌘' : 'Ctrl'}</Kbd><Kbd>K</Kbd> to toggle</span>
			{#if footerNote}<span class="note">{footerNote}</span>{/if}
		</footer>
	</div>
</dialog>

<style>
	.palette {
		width: min(100% - 2 * var(--space-4), 44rem);
		max-height: min(100% - 2 * var(--space-6), 36rem);
		margin: 12vh auto auto;
		padding: 0;
		border: 0;
		background: transparent;
		color: var(--color-ink);
		overflow: visible;
	}
	.palette::backdrop {
		background: rgb(30 27 22 / 0.32);
		background: var(--color-overlay);
	}
	.palette[open] .panel {
		animation: rise var(--dur) var(--ease-out);
	}
	.panel {
		display: flex;
		flex-direction: column;
		max-height: min(100vh - 12vh - 2rem, 36rem);
		background: var(--color-surface);
		border: var(--border);
		border-radius: var(--radius-lg);
		box-shadow: var(--shadow-xl);
		overflow: hidden;
	}
	.search {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		padding: 0 var(--space-5);
		border-bottom: var(--border);
		color: var(--color-ink-muted);
	}
	.input {
		flex: 1;
		min-width: 0;
		height: 60px;
		border: 0;
		background: transparent;
		color: var(--color-ink);
		font-size: var(--text-lg);
		font-weight: var(--weight-medium);
	}
	.input::placeholder {
		color: var(--color-ink-subtle);
	}
	.input:focus-visible {
		outline: none; /* the open palette itself is the focus context; the active row is highlighted */
	}
	.search:focus-within {
		box-shadow: inset 0 -2px 0 var(--color-focus);
	}
	.list {
		flex: 1;
		overflow-y: auto;
		padding: var(--space-2);
		overscroll-behavior: contain;
	}
	.list:empty {
		display: none;
	}
	.glabel {
		padding: var(--space-3) var(--space-3) var(--space-1);
	}
	.opt {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		min-height: 52px;
		padding: var(--space-2) var(--space-3);
		border-radius: var(--radius);
		cursor: pointer;
	}
	.opt[aria-selected='true'] {
		background: var(--color-cat-tint-strong);
		box-shadow: inset 0 0 0 1px var(--color-line-strong);
	}
	.txt {
		display: grid;
		flex: 1;
		min-width: 0;
	}
	.olabel {
		font-weight: var(--weight-bold);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.odesc {
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.meta {
		font-family: var(--font-mono);
		font-size: var(--text-xs);
		color: var(--color-ink-muted);
		white-space: nowrap;
	}
	.enter {
		display: grid;
		visibility: hidden;
		color: var(--color-ink-muted);
	}
	.opt[aria-selected='true'] .enter {
		visibility: visible;
	}
	.empty {
		display: grid;
		justify-items: center;
		gap: var(--space-1);
		padding: var(--space-10) var(--space-6);
		text-align: center;
		color: var(--color-ink-muted);
	}
	.empty strong {
		color: var(--color-ink);
	}
	.foot {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2) var(--space-5);
		padding: var(--space-3) var(--space-5);
		border-top: var(--border);
		background: var(--color-bg);
		font-size: var(--text-xs);
		color: var(--color-ink-muted);
	}
	.foot > span {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
	}
	.note {
		margin-left: auto;
	}
	@keyframes rise {
		from { opacity: 0; transform: translateY(-6px) scale(0.985); }
	}
	@media (max-width: 40rem) {
		.palette { margin-top: var(--space-4); }
		.hide-sm { display: none !important; }
	}
</style>
