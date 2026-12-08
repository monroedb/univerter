<!--
  Sidebar: category navigation with pastel icon tiles. Current item = category fill + bold + aria-current="page".
  An item's `children` (e.g. a category's tools) are listed under it while it is current, on desktop only; the current
  child gets aria-current="page" and the parent then gets aria-current="true".
  Below 768px it becomes a fixed bottom tab bar (icons + short labels, scrolls sideways if crowded).
  `header` / `footer` snippets show only in the desktop sidebar.
-->
<script lang="ts" module>
	import type { Category } from '@univerter/core';
	import type { IconComponent } from '../lib/types.js';
	export interface NavItem {
		id: string;
		label: string;
		href: string;
		icon: IconComponent;
		cat?: Category;
		count?: number;
		/** Shorter label for the mobile tab bar. */
		short?: string;
		/** Sub-links shown under the item while it is current (desktop only). */
		children?: readonly NavChild[];
	}
	export interface NavChild {
		id: string;
		label: string;
		href: string;
	}
</script>

<script lang="ts">
	import type { Snippet } from 'svelte';
	import IconTile from './IconTile.svelte';

	interface Props {
		items: readonly NavItem[];
		current?: string;
		/** Id of the current child of the current item, if the page is one of its sub-links. */
		currentChild?: string;
		label?: string;
		/** Small section label above the list (desktop). */
		heading?: string;
		header?: Snippet;
		footer?: Snippet;
	}
	let { items, current, currentChild, label = 'Categories', heading, header, footer }: Props = $props();
</script>

<nav class="sb" aria-label={label}>
	{#if header}<div class="sb-head">{@render header()}</div>{/if}
	{#if heading}<p class="u-label heading">{heading}</p>{/if}
	<ul class="list">
		{#each items as it (it.id)}
			{@const here = it.id === current}
			{@const sub = here && currentChild && it.children?.some((c) => c.id === currentChild)}
			<li>
				<a
					href={it.href}
					class="item"
					data-cat={it.cat}
					aria-current={here ? (sub ? 'true' : 'page') : undefined}
				>
					<IconTile icon={it.icon} cat={it.cat} size="sm" class="tile" />
					<span class="lbl"><span class="long">{it.label}</span><span class="short">{it.short ?? it.label}</span></span>
					{#if it.count !== undefined}<span class="count" aria-label="{it.count} tools">{it.count}</span>{/if}
				</a>
				{#if here && it.children?.length}
					<ul class="sub" aria-label="{it.label} tools" data-cat={it.cat}>
						{#each it.children as c (c.id)}
							<li>
								<a href={c.href} class="subitem" aria-current={c.id === currentChild ? 'page' : undefined}>{c.label}</a>
							</li>
						{/each}
					</ul>
				{/if}
			</li>
		{/each}
	</ul>
	{#if footer}<div class="sb-foot">{@render footer()}</div>{/if}
</nav>

<style>
	.sb {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		height: 100%;
		padding: var(--space-4) var(--space-3);
		background: var(--color-bg-2);
		border-right: var(--border);
	}
	.sb-head {
		padding: 0 var(--space-2) var(--space-3);
	}
	.heading {
		padding: var(--space-2) var(--space-3) 0;
	}
	.list {
		display: grid;
		gap: 2px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.item {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		min-height: 40px;
		padding: var(--space-1) var(--space-3) var(--space-1) var(--space-2);
		border-radius: var(--radius);
		color: var(--color-ink);
		font-size: var(--text-sm);
		font-weight: var(--weight-semibold);
		text-decoration: none;
		transition: background-color var(--dur-fast) var(--ease);
	}
	.item:hover {
		background: var(--color-surface);
		box-shadow: var(--shadow-xs);
	}
	.item[aria-current] {
		background: var(--color-cat);
		color: var(--color-on-cat);
		font-weight: var(--weight-display);
		box-shadow: var(--shadow-sm);
	}
	.item[aria-current]:focus-visible {
		outline-color: var(--color-focus-on-cat);
	}
	.item[aria-current] :global(.tile) {
		background: var(--color-surface);
		color: var(--color-ink);
	}
	.lbl {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.short { display: none; }
	.count {
		font-family: var(--font-mono);
		font-size: var(--text-xs);
		color: var(--color-ink-muted);
	}
	.item[aria-current] .count { color: var(--color-on-cat); }
	.sub {
		display: grid;
		gap: 1px;
		margin: var(--space-1) 0 var(--space-2) calc(var(--space-2) + 14px);
		padding: 0 0 0 var(--space-3);
		list-style: none;
		border-left: 2px solid var(--color-cat);
	}
	.subitem {
		display: flex;
		align-items: center;
		min-height: 32px;
		padding: var(--space-1) var(--space-2);
		border-radius: var(--radius-sm);
		color: var(--color-ink-muted);
		font-size: var(--text-sm);
		text-decoration: none;
	}
	.subitem:hover {
		background: var(--color-surface);
		color: var(--color-ink);
	}
	.subitem[aria-current='page'] {
		background: var(--color-cat-tint-strong);
		color: var(--color-ink);
		font-weight: var(--weight-bold);
	}
	.sb-foot {
		margin-top: auto;
		padding: var(--space-3) var(--space-2) 0;
	}

	@media (max-width: 47.99rem) {
		.sb {
			position: fixed;
			inset: auto 0 0 0;
			z-index: var(--z-sticky);
			height: auto;
			padding: var(--space-1) var(--space-2) calc(var(--space-1) + env(safe-area-inset-bottom));
			background: var(--color-surface);
			border-right: 0;
			border-top: var(--border);
			box-shadow: 0 -4px 16px rgb(0 0 0 / 0.06);
		}
		.sb-head, .sb-foot, .heading, .sub { display: none; }
		.list {
			display: flex;
			gap: var(--space-1);
			overflow-x: auto;
			scrollbar-width: none;
		}
		.list li { flex: 1 1 0; min-width: 52px; }
		.item {
			flex-direction: column;
			justify-content: center;
			gap: 2px;
			min-width: 0;
			min-height: 56px;
			padding: var(--space-1) var(--space-2);
			font-size: var(--text-2xs);
			text-align: center;
		}
		.item:hover { box-shadow: none; background: var(--color-bg-2); }
		.long { display: none; }
		.short { display: inline; }
		.count { display: none; }
	}
</style>
