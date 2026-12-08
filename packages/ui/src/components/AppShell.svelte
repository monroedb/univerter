<!--
  AppShell: layout only. Skip link, a sticky left sidebar column (>= 768px; the Sidebar turns itself into a bottom tab
  bar below that), a top bar, the main region (#main, focus target of the skip link) and an optional page footer
  (rendered as the contentinfo landmark after main). Pass `cat` to tint the page.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { Category } from '@univerter/core';
	import SkipLink from './SkipLink.svelte';

	interface Props {
		sidebar?: Snippet;
		topbar?: Snippet;
		children: Snippet;
		footer?: Snippet;
		cat?: Category;
	}
	let { sidebar, topbar, children, footer, cat }: Props = $props();
</script>

<SkipLink href="#main" />
<div class="shell {sidebar ? 'has-sb' : ''}" data-cat={cat}>
	{#if sidebar}<aside class="side">{@render sidebar()}</aside>{/if}
	<div class="col">
		{#if topbar}{@render topbar()}{/if}
		<main id="main" class="main" tabindex="-1">{@render children()}</main>
		{#if footer}<footer class="foot">{@render footer()}</footer>{/if}
	</div>
</div>

<style>
	.shell {
		min-height: 100vh;
		min-height: 100dvh;
	}
	.has-sb {
		display: grid;
		grid-template-columns: var(--layout-sidebar) minmax(0, 1fr);
		/* The sidebar is sticky and one screen tall; its column is painted to the page's full height too (same colour
		   and right border as Sidebar's .sb), so long pages, full-page captures and print never show a gap below it. */
		background:
			linear-gradient(to right, transparent calc(var(--layout-sidebar) - 1px), var(--color-line) 0 var(--layout-sidebar), transparent 0),
			linear-gradient(to right, var(--color-bg-2) var(--layout-sidebar), transparent 0);
	}
	.side {
		position: sticky;
		top: 0;
		height: 100vh;
		height: 100dvh;
		overflow-y: auto;
	}
	.col {
		min-width: 0;
		display: flex;
		flex-direction: column;
	}
	.main {
		flex: 1;
		min-width: 0;
	}
	.main:focus {
		outline: none;
	}
	.foot {
		border-top: var(--border);
	}
	@media (max-width: 47.99rem) {
		.has-sb { display: block; background: none; }
		.side { position: static; height: auto; overflow: visible; }
		.has-sb .col { padding-bottom: calc(72px + env(safe-area-inset-bottom)); }
	}
</style>
