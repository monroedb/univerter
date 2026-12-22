<!--
  TopBar: logo slot, a search trigger showing ⌘K / Ctrl K keycaps (calls `onsearch`), the OnDeviceBadge and the
  ThemeToggle, plus optional `actions` (before the badge) and `trailing` (after the theme) snippets. Sticky; the
  search trigger shrinks to an icon on phones, where the theme toggle is hidden (`trailing` usually holds a Settings
  button that has it).
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import Search from '@lucide/svelte/icons/search';
	import { isApplePlatform } from '../lib/platform.js';
	import Icon from './Icon.svelte';
	import Kbd from './Kbd.svelte';
	import OnDeviceBadge from './OnDeviceBadge.svelte';
	import ThemeToggle from './ThemeToggle.svelte';

	interface Props {
		logo?: Snippet;
		onsearch?: () => void;
		searchLabel?: string;
		showTheme?: boolean;
		actions?: Snippet;
		trailing?: Snippet;
	}
	let { logo, onsearch, searchLabel = 'Search converters', showTheme = true, actions, trailing }: Props = $props();
	let mac = $state(true);
	$effect(() => {
		mac = isApplePlatform();
	});
</script>

<header class="tb">
	{#if logo}<div class="logo">{@render logo()}</div>{/if}
	{#if onsearch}
		<button type="button" class="search" onclick={onsearch} aria-keyshortcuts={mac ? 'Meta+K' : 'Control+K'}>
			<Icon icon={Search} size={16} />
			<span class="slabel">{searchLabel}</span>
			<span class="keys" aria-hidden="true"><Kbd>{mac ? '⌘' : 'Ctrl'}</Kbd><Kbd>K</Kbd></span>
		</button>
	{/if}
	<div class="end">
		{#if actions}{@render actions()}{/if}
		<OnDeviceBadge />
		{#if showTheme}<span class="theme"><ThemeToggle /></span>{/if}
		{#if trailing}{@render trailing()}{/if}
	</div>
</header>

<style>
	.tb {
		position: sticky;
		top: 0;
		z-index: var(--z-sticky);
		display: flex;
		align-items: center;
		gap: var(--space-4);
		height: var(--layout-header);
		padding: 0 var(--layout-gutter);
		background: color-mix(in srgb, var(--color-surface) 88%, transparent);
		backdrop-filter: blur(10px);
		border-bottom: var(--border);
	}
	.logo {
		display: flex;
		align-items: center;
		flex: none;
	}
	.search {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		width: min(100%, 22rem);
		min-width: 0; /* shrinks before the actions overflow the page */
		height: 40px;
		padding: 0 var(--space-2) 0 var(--space-3);
		border: var(--border-control);
		border-radius: var(--radius);
		background: var(--color-field);
		color: var(--color-ink-subtle);
		font-size: var(--text-sm);
		text-align: left;
		transition: border-color var(--dur-fast) var(--ease), box-shadow var(--dur-fast) var(--ease);
	}
	.search:hover {
		border-color: var(--color-ink-subtle);
		box-shadow: var(--shadow-sm);
	}
	.slabel {
		flex: 1;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.keys {
		display: inline-flex;
		gap: 2px;
	}
	.end {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		margin-left: auto;
	}
	@media (max-width: 47.99rem) {
		.tb { gap: var(--space-2); }
		.search {
			width: 40px;
			padding: 0;
			justify-content: center;
			color: var(--color-ink);
		}
		.slabel { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
		.keys { display: none; }
		.end { gap: var(--space-2); }
		.theme { display: none; }
	}
</style>
