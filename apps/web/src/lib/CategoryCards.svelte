<!-- The five category cards (home page, 404 page): tinted, with the category icon, a short description and counts. -->
<script lang="ts">
	import { CATEGORIES } from '@univerter/core';
	import { Card, IconTile } from '@univerter/ui';
	import { CATEGORY_ICONS, categoryHref, routesIn } from './catalog';

	let { level = 3 }: { level?: 2 | 3 } = $props();
</script>

<ul class="cats">
	{#each CATEGORIES as c (c.id)}
		{@const n = routesIn(c.id).length}
		<li>
			<Card href={categoryHref(c.id)} cat={c.id} tint class="cat-card">
				<IconTile icon={CATEGORY_ICONS[c.id]} cat={c.id} size="lg" />
				<svelte:element this={`h${level}`} class="name">{c.label}</svelte:element>
				<p class="desc">{c.description}</p>
				<p class="count">{n} conversion{n === 1 ? '' : 's'}</p>
			</Card>
		</li>
	{/each}
</ul>

<style>
	.cats {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 13rem), 1fr));
		gap: var(--space-4);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.cats li {
		display: grid;
	}
	.cats :global(.cat-card) {
		display: grid;
		align-content: start;
		gap: var(--space-2);
	}
	.name {
		margin: var(--space-2) 0 0;
		font-size: var(--text-2xl);
		font-weight: var(--weight-display);
		letter-spacing: var(--tracking-heading);
	}
	.desc {
		margin: 0;
		color: var(--color-ink-muted);
		font-size: var(--text-sm);
	}
	.count {
		margin: 0;
		font-family: var(--font-mono);
		font-size: var(--text-xs);
		color: var(--color-ink-muted);
	}
</style>
