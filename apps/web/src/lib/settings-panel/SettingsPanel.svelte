<!--
  Settings: one panel for the website and the Mac app, loaded on first use (Shell.svelte). A native modal <dialog>
  (the page behind is inert and dimmed; Esc, × or a click outside closes it; focus stays inside and returns to where it
  was). A search box and the sections on the left (a compact menu on small screens, where the panel is full screen);
  rounded cards of rows on the right: name and one grey line, the control on the right. Changes apply at once.

  General and Formats go through the batch controller when this tab has one (actions.ts), so the batch panel and
  Settings always show the same values, also during a batch. Opening Settings never creates a batch.
-->
<script lang="ts">
	import { onMount, tick, type Component } from 'svelte';
	import SlidersHorizontal from '@lucide/svelte/icons/sliders-horizontal';
	import FileType from '@lucide/svelte/icons/file-type';
	import Palette from '@lucide/svelte/icons/palette';
	import ShieldCheck from '@lucide/svelte/icons/shield-check';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import Info from '@lucide/svelte/icons/info';
	import Search from '@lucide/svelte/icons/search';
	import X from '@lucide/svelte/icons/x';
	import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
	import ExternalLink from '@lucide/svelte/icons/external-link';
	import { FORMATS, type FormatId } from '@univerter/core';
	import { Button, Icon, IconButton, Modal, Select, ThemeToggle, Toggle, setThemePreference, wrapTab } from '@univerter/ui';
	import { batchStore } from '../batch/store.svelte';
	import { concurrencyOptions, defaultCores, targetOptions } from '../batch/choices';
	import { registry } from '../registry';
	import { loadSettings, watchSettings } from '../settings';
	import { clearRecent, loadRecent } from '../recent';
	import { DONATE_URL, REPO_URL, SITE_URL } from '../site';
	import { entries, formatGroups, search, sectionsFor, type Entry, type SectionId } from './model';
	import * as act from './actions';

	let { open = $bindable(false) }: { open?: boolean } = $props();

	const desktop = __UNIVERTER_DESKTOP__;
	const uid = $props.id();
	const ICONS: Record<SectionId, Component> = {
		general: SlidersHorizontal,
		formats: FileType,
		appearance: Palette,
		privacy: ShieldCheck,
		updates: RefreshCw,
		about: Info
	};
	const sections = sectionsFor(desktop);
	const groups = formatGroups((f) => registry.convertersFor(f), registry.acceptedFormats());
	const all = entries({ desktop, groups });

	let section = $state<SectionId>('general');
	let query = $state('');
	let confirming = $state(false);
	let dialog = $state<HTMLDialogElement>();
	let searchBox = $state<HTMLInputElement>();
	let body = $state<HTMLElement>();
	let opener: HTMLElement | null = null;

	// ---- values ----
	const batch = $derived(batchStore.current);
	let stored = $state(loadSettings());
	let recentCount = $state(0);
	const cores = defaultCores();
	const autoDownload = $derived(batch ? batch.autoDownload : stored.autoDownload);
	const concurrency = $derived(batch ? batch.concurrency : stored.concurrency);
	const savingToFolder = $derived(!!batch?.folder);
	const hasOptions = $derived(Object.keys(stored.options).length > 0);

	// Mac app only: the update setting and the version, from the app (src-tauri/src/settings.rs).
	let autoUpdates = $state(false);
	let version = $state('');
	let invoke: (<T>(cmd: string, args?: Record<string, unknown>) => Promise<T>) | undefined;
	async function refreshApp() {
		if (!__UNIVERTER_DESKTOP__) return;
		invoke ??= (await import('../desktop/app')).appInvoke;
		const v = await invoke<{ autoUpdates: boolean | null; version: string }>('settings_get').catch(() => null);
		if (v) {
			autoUpdates = v.autoUpdates === true;
			version = v.version;
		}
	}

	onMount(() => {
		const stop = watchSettings((s) => (stored = s));
		// the Univerter menu's checkbox (or the first-launch question) changed the update setting
		const onSync = () => void refreshApp();
		if (__UNIVERTER_DESKTOP__) window.addEventListener('univerter:settings-sync', onSync);
		return () => {
			stop();
			if (__UNIVERTER_DESKTOP__) window.removeEventListener('univerter:settings-sync', onSync);
		};
	});

	// ---- open / close ----
	$effect(() => {
		if (!dialog) return;
		if (open && !dialog.open) {
			opener = document.activeElement as HTMLElement | null;
			stored = loadSettings();
			recentCount = loadRecent().length;
			void refreshApp();
			dialog.showModal();
			// a keyboard and mouse: straight into search; touch: no keyboard popping up, focus the panel itself
			if (matchMedia('(pointer: fine)').matches) searchBox?.focus();
			else dialog.querySelector<HTMLElement>('.frame')?.focus();
		} else if (!open && dialog.open) {
			dialog.close();
		}
	});

	function onclose() {
		open = false;
		confirming = false;
		query = ''; // a new visit starts on the section, not on old results
		const el = opener;
		opener = null;
		if (el?.isConnected) el.focus();
	}

	function backdrop(e: MouseEvent) {
		if (e.target === dialog) open = false;
	}

	async function show(id: SectionId) {
		section = id;
		query = '';
		await tick();
		body?.scrollTo({ top: 0 });
	}

	// ---- what the right side shows ----
	const searching = $derived(query.trim().length > 0);
	const results = $derived(search(all, query));
	const label = (id: SectionId) => sections.find((s) => s.id === id)!.label;
	/** Cards to show: [heading, rows]. A section's rows grouped by `group`; search results grouped by section. */
	const cards = $derived.by(() => {
		const rows = searching ? results : all.filter((e) => e.section === section);
		const out = new Map<string, Entry[]>();
		for (const e of rows) {
			const key = searching ? label(e.section) : (e.group ?? '');
			out.set(key, [...(out.get(key) ?? []), e]);
		}
		return [...out];
	});
	const sectionOptions = sections.map((s) => ({ value: s.id, label: s.label }));

	// ---- per-row text that depends on state ----
	function describe(e: Entry): string {
		switch (e.id) {
			case 'auto-download':
				return savingToFolder ? 'Off while saving to a folder.' : e.description;
			case 'reset-options':
				return hasOptions ? e.description : 'Every converter uses its default options.';
			case 'recent':
				return recentCount ? e.description : 'None yet. Only converter names are kept, never file names.';
			case 'check-now':
				return version ? `You have version ${version}.` : e.description;
			case 'about':
				return desktop && version ? `Version ${version}. ${e.description}` : e.description;
			default:
				return e.description;
		}
	}

	const formatOf = (e: Entry) => e.id.slice('format:'.length) as FormatId;
	const domId = (e: Entry) => `${uid}-${e.id.replace(/[^a-z0-9-]/gi, '-')}`;

	function formatChoices(f: FormatId) {
		const opts = targetOptions(f);
		return [{ value: '', label: `Default (${opts[0]?.label ?? FORMATS[f].label})` }, ...opts];
	}

	function restore() {
		act.restoreDefaults(batchStore.current, setThemePreference);
		confirming = false;
	}

	function clearRecents() {
		clearRecent();
		recentCount = 0;
	}

	async function checkNow() {
		await invoke?.('settings_check_updates').catch(() => {});
	}

	async function setAutoUpdates(on: boolean) {
		autoUpdates = on;
		await invoke?.('settings_set_auto_updates', { on }).catch(() => {});
	}
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions (Esc is native) -->
<dialog
	bind:this={dialog}
	class="sp"
	aria-labelledby="{uid}-title"
	{onclose}
	onclick={backdrop}
	onkeydown={(e) => {
		if (dialog && !confirming) wrapTab(e, dialog);
	}}
>
	<div class="frame" tabindex="-1">
		<aside class="side">
			<label class="search">
				<Icon icon={Search} size={16} />
				<span class="u-sr-only">Search settings</span>
				<input bind:this={searchBox} bind:value={query} type="search" placeholder="Search" autocomplete="off" spellcheck="false" />
			</label>
			<nav class="nav" aria-label="Settings sections">
				<ul>
					{#each sections as s (s.id)}
						<li>
							<button type="button" class="nav-item" aria-current={!searching && section === s.id ? 'page' : undefined} onclick={() => show(s.id)}>
								<Icon icon={ICONS[s.id]} size={18} />
								<span>{s.label}</span>
							</button>
						</li>
					{/each}
				</ul>
			</nav>
			<div class="menu">
				<Select label="Section" hideLabel size="sm" options={sectionOptions} value={section} onvaluechange={(v) => show(v as SectionId)} />
			</div>
		</aside>

		<div class="main">
			<header class="head">
				<h2 id="{uid}-title" class="crumbs">
					<span class="crumb">Settings</span>
					<span class="sep" aria-hidden="true">/</span>
					<span class="here">{searching ? 'Search' : label(section)}</span>
				</h2>
				<div class="head-actions">
					<span class="restore-wide"><Button variant="ghost" size="sm" icon={RotateCcw} onclick={() => (confirming = true)}>Restore defaults</Button></span>
					<span class="restore-narrow"><IconButton icon={RotateCcw} label="Restore defaults" onclick={() => (confirming = true)} /></span>
					<IconButton icon={X} label="Close settings" onclick={() => (open = false)} />
				</div>
			</header>

			<div class="body" bind:this={body}>
				{#if searching && !results.length}
					<p class="empty" role="status">No settings match “{query.trim()}”.</p>
				{:else}
					{#if searching}<p class="u-sr-only" role="status">{results.length} {results.length === 1 ? 'setting' : 'settings'} found</p>{/if}
					{#each cards as [heading, rows] (heading)}
						<section class="group" aria-label={heading || undefined}>
							{#if heading}<h3>{heading}</h3>{/if}
							<div class="card">
								{#each rows as e (e.id)}{@render row(e)}{/each}
							</div>
						</section>
					{/each}
				{/if}
			</div>
		</div>
	</div>
</dialog>

<Modal
	bind:open={confirming}
	size="sm"
	title="Restore defaults?"
	description={desktop
		? 'General, Formats and Appearance go back to their defaults. Recent converters and update checks stay as they are.'
		: 'General, Formats and Appearance go back to their defaults. Recent converters stay as they are.'}
>
	{#snippet footer()}
		<Button variant="secondary" onclick={() => (confirming = false)}>Cancel</Button>
		<Button variant="primary" onclick={restore}>Restore defaults</Button>
	{/snippet}
</Modal>

{#snippet row(e: Entry)}
	{@const id = domId(e)}
	<div class="row" class:switch={e.id === 'auto-download' || e.id === 'auto-updates'} data-row={e.id}>
		<div class="text">
			<span class="name" id="{id}-n">{e.name}</span>
			<span class="desc" id="{id}-d" aria-live={e.id === 'reset-options' || e.id === 'recent' ? 'polite' : undefined}>{describe(e)}</span>
		</div>
		<div class="ctl">{@render control(e, id)}</div>
	</div>
{/snippet}

{#snippet control(e: Entry, id: string)}
	{#if e.id === 'auto-download'}
		<Toggle
			label={e.name}
			labelledby="{id}-n"
			describedby="{id}-d"
			checked={autoDownload && !savingToFolder}
			disabled={savingToFolder}
			onchange={(on) => act.setAutoDownload(batchStore.current, on)}
		/>
	{:else if e.id === 'concurrency'}
		<Select
			label={e.name}
			hideLabel
			size="sm"
			aria-labelledby="{id}-n"
			aria-describedby="{id}-d"
			options={concurrencyOptions(cores)}
			value={concurrency ? String(concurrency) : 'auto'}
			onvaluechange={(v) => act.setConcurrency(batchStore.current, v === 'auto' ? null : Number(v))}
		/>
	{:else if e.id.startsWith('format:')}
		{@const f = formatOf(e)}
		{@const chosen = stored.defaultTargets[f] ?? ''}
		{#if chosen}
			<IconButton icon={RotateCcw} size="sm" label="Reset {e.name} to the default" onclick={() => act.setFormatTarget(batchStore.current, f, undefined)} />
		{/if}
		<Select
			label="Output for {e.name}"
			hideLabel
			size="sm"
			aria-labelledby="{id}-n"
			aria-describedby="{id}-d"
			options={formatChoices(f)}
			value={chosen}
			onvaluechange={(v) => act.setFormatTarget(batchStore.current, f, v || undefined)}
		/>
	{:else if e.id === 'reset-options'}
		<Button variant="secondary" size="sm" disabled={!hasOptions} aria-describedby="{id}-d" onclick={() => act.resetConverterOptions(batchStore.current)}>
			Reset converter options
		</Button>
	{:else if e.id === 'theme'}
		<ThemeToggle compact={false} />
	{:else if e.id === 'recent'}
		<Button variant="secondary" size="sm" disabled={!recentCount} aria-describedby="{id}-d" onclick={clearRecents}>Clear recent converters</Button>
	{:else if e.id === 'privacy-page'}
		<Button variant="secondary" size="sm" href="/privacy/" onclick={() => (open = false)}>Read the privacy page</Button>
	{:else if e.id === 'auto-updates'}
		<Toggle label={e.name} labelledby="{id}-n" describedby="{id}-d" checked={autoUpdates} onchange={setAutoUpdates} />
	{:else if e.id === 'check-now'}
		<Button variant="secondary" size="sm" icon={RefreshCw} onclick={checkNow}>Check now</Button>
	{:else if e.id === 'website'}
		{#if desktop}
			<Button variant="secondary" size="sm" href={SITE_URL} iconRight={ExternalLink} rel="noopener noreferrer">univerter.app</Button>
		{:else}
			<Button variant="secondary" size="sm" href="/" onclick={() => (open = false)}>Home page</Button>
		{/if}
	{:else if e.id === 'source'}
		<Button variant="secondary" size="sm" href={REPO_URL} iconRight={ExternalLink} rel="noopener noreferrer">GitHub</Button>
	{:else if e.id === 'coffee'}
		<Button variant="secondary" size="sm" href={DONATE_URL} iconRight={ExternalLink} rel="noopener noreferrer">Buy Me a Coffee</Button>
	{:else if e.id === 'mac-app'}
		<Button variant="secondary" size="sm" href="/download/" onclick={() => (open = false)}>Get the Mac app</Button>
	{/if}
{/snippet}

<style>
	.sp {
		width: min(100% - 2 * var(--space-6), 68rem);
		height: min(100% - 2 * var(--space-8), 48rem);
		max-width: none;
		max-height: none;
		margin: auto;
		padding: 0;
		border: 0;
		background: transparent;
		color: var(--color-ink);
		overflow: visible;
	}
	.sp::backdrop {
		background: var(--color-overlay);
	}
	.sp[open] .frame {
		animation: rise var(--dur-slow) var(--ease-out);
	}
	.sp[open]::backdrop {
		animation: fade var(--dur-slow) var(--ease-out);
	}
	.frame {
		display: grid;
		grid-template-columns: 15.5rem minmax(0, 1fr);
		height: 100%;
		overflow: hidden;
		background: var(--color-bg);
		border: var(--border);
		border-radius: var(--radius-lg);
		box-shadow: var(--shadow-xl);
	}
	.frame:focus {
		outline: none;
	}

	/* ---- left: search and sections ---- */
	.side {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		min-height: 0;
		padding: var(--space-4) var(--space-3);
		border-right: var(--border);
		background: var(--color-bg-2);
		overflow: auto;
	}
	.search {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		height: 40px;
		padding: 0 var(--space-3);
		border: var(--border-control);
		border-radius: var(--radius);
		background: var(--color-field);
		color: var(--color-ink-subtle);
	}
	.search:focus-within {
		outline: var(--focus-ring-width) solid var(--color-focus);
		outline-offset: var(--focus-ring-offset);
	}
	.search input {
		flex: 1;
		min-width: 0;
		height: 100%;
		border: 0;
		padding: 0;
		background: none;
		color: var(--color-ink);
		font: inherit;
		font-size: var(--text-sm);
	}
	.search input:focus {
		outline: none;
	}
	.search input::placeholder {
		color: var(--color-ink-subtle);
	}
	.nav ul {
		display: grid;
		gap: 2px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.nav-item {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		width: 100%;
		min-height: 40px;
		padding: 0 var(--space-3);
		border: 0;
		border-radius: var(--radius);
		background: none;
		color: var(--color-ink-muted);
		font: inherit;
		font-size: var(--text-sm);
		font-weight: var(--weight-semibold);
		text-align: left;
		cursor: pointer;
	}
	.nav-item:hover {
		color: var(--color-ink);
		background: var(--color-surface);
	}
	.nav-item[aria-current] {
		color: var(--color-ink);
		background: var(--color-surface);
		box-shadow: var(--shadow-sm), inset 0 0 0 1px var(--color-line);
	}
	.nav-item:focus-visible {
		outline: var(--focus-ring-width) solid var(--color-focus);
		outline-offset: -2px;
	}
	.menu {
		display: none;
	}

	/* ---- right: header and cards ---- */
	.main {
		display: flex;
		flex-direction: column;
		min-width: 0;
		min-height: 0;
	}
	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
		min-height: 60px;
		padding: var(--space-2) var(--space-3) var(--space-2) var(--space-6);
		border-bottom: var(--border);
		background: var(--color-surface);
	}
	.crumbs {
		display: flex;
		align-items: baseline;
		gap: var(--space-2);
		min-width: 0;
		margin: 0;
		font-size: var(--text-md, 1rem);
		font-weight: var(--weight-semibold);
		white-space: nowrap;
	}
	.crumb,
	.sep {
		color: var(--color-ink-muted);
		font-weight: var(--weight-regular, 400);
	}
	.here {
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.head-actions {
		display: flex;
		align-items: center;
		gap: var(--space-1);
		flex: none;
	}
	.body {
		flex: 1;
		min-height: 0;
		overflow: auto;
		padding: var(--space-6) var(--space-6) var(--space-10);
	}
	.group {
		max-width: 46rem;
		margin: 0 auto var(--space-8);
	}
	.group h3 {
		margin: 0 0 var(--space-3) var(--space-1);
		font-size: var(--text-lg);
		font-weight: var(--weight-display);
		letter-spacing: var(--tracking-heading);
	}
	.card {
		border: var(--border);
		border-radius: var(--radius-lg);
		background: var(--color-surface);
		box-shadow: var(--shadow-sm);
	}
	.row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3) var(--space-6);
		min-height: 64px;
		padding: var(--space-3) var(--space-5);
	}
	.row + .row {
		border-top: var(--border);
	}
	.text {
		display: grid;
		gap: 2px;
		min-width: 0;
	}
	.name {
		font-size: var(--text-sm);
		font-weight: var(--weight-semibold);
	}
	.desc {
		font-size: var(--text-sm);
		color: var(--color-ink-subtle);
	}
	.ctl {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		flex: none;
	}
	.ctl :global(.field) {
		width: 13rem;
	}
	.empty {
		margin: var(--space-10) auto;
		text-align: center;
		color: var(--color-ink-muted);
	}

	@keyframes rise {
		from {
			opacity: 0;
			transform: translateY(8px) scale(0.99);
		}
	}
	@keyframes fade {
		from {
			opacity: 0;
		}
	}

	.restore-narrow {
		display: none;
	}

	/* Small screens: full screen. The header stays on top, then search and the sections as a compact menu, then the
	   cards; rows stack their control under the text. */
	@media (max-width: 47.99rem) {
		.sp {
			width: 100%;
			height: 100%;
		}
		.frame {
			grid-template-columns: minmax(0, 1fr);
			grid-template-rows: auto auto minmax(0, 1fr);
			grid-template-areas: 'head' 'side' 'body';
			border: 0;
			border-radius: 0;
		}
		.main {
			display: contents;
		}
		.head {
			grid-area: head;
			padding-left: var(--space-4);
		}
		.side {
			grid-area: side;
			display: grid;
			grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
			padding: var(--space-3);
			border-right: 0;
			border-bottom: var(--border);
			overflow: visible;
		}
		.body {
			grid-area: body;
			padding: var(--space-4) var(--space-3) var(--space-8);
		}
		.nav {
			display: none;
		}
		.menu {
			display: block;
		}
		/* the same height as the section menu beside it (a small Select: 36px, 40px on touch screens) */
		.search {
			height: 36px;
		}
		@media (pointer: coarse) {
			.search {
				height: 40px;
			}
		}
		.row {
			flex-direction: column;
			align-items: stretch;
			padding: var(--space-3) var(--space-4);
		}
		/* a switch stays beside its text */
		.row.switch {
			flex-direction: row;
			align-items: center;
		}
		.ctl {
			flex-wrap: wrap;
		}
		.ctl :global(.field) {
			flex: 1;
			width: auto;
		}
	}
	@media (max-width: 29.99rem) {
		.restore-wide {
			display: none;
		}
		.restore-narrow {
			display: inline-flex;
		}
	}
</style>
