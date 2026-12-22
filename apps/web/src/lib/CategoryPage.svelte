<!--
  A category page (/documents/, /images/, …): tinted hero with a display title, featured converters, every converter
  as a ToolCard ("from → to" chips, linking to its main tool page) and every conversion pair as a link.
-->
<script lang="ts">
	import type { AnyConverterSpec, Category } from '@univerter/core';
	import { IconTile, OnDeviceBadge, ToolCard } from '@univerter/ui';
	import { CATEGORY_ICONS, categoryHref, categoryInfo, chip, convertersIn, primaryRoute, routesIn } from './catalog';
	import RouteLinks from './RouteLinks.svelte';
	import Seo from './shell/Seo.svelte';

	let { cat }: { cat: Category } = $props();

	const info = $derived(categoryInfo(cat));
	const specs = $derived(convertersIn(cat));
	const featured = $derived(specs.filter((s) => s.featured));
	const rest = $derived(specs.filter((s) => !s.featured));
	const routes = $derived(routesIn(cat));
	const NOUN: Record<Category, string> = { documents: 'document', images: 'image', audio: 'audio', video: 'video', data: 'data' };
	const lower = $derived(NOUN[cat]);
</script>

<Seo
	title="{info.label} converter: {routes.slice(0, 4).map((r) => r.title).join(', ')} and more"
	description="Free, private {lower} converters that run in your browser. {info.description} Convert one file or a whole folder; nothing is uploaded."
	path={categoryHref(cat)}
/>

{#snippet card(s: AnyConverterSpec)}
	{@const r = primaryRoute(s)}
	{#if r}
		<li>
			<ToolCard
				href="/convert/{r.slug}/"
				title={s.label}
				description={s.description}
				cat={s.category}
				icon={CATEGORY_ICONS[s.category]}
				from={s.from.map(chip)}
				to={[chip(s.to)]}
				badge={s.featured ? 'Popular' : undefined}
			/>
		</li>
	{/if}
{/snippet}

<div class="page">
	<header class="hero">
		<IconTile icon={CATEGORY_ICONS[cat]} {cat} size="xl" tilt />
		<h1 class="u-display">{info.label}</h1>
		<p class="u-lead">{info.description} Convert one file or a whole folder at once, right here in your browser.</p>
		<OnDeviceBadge align="start" />
	</header>

	{#if featured.length}
		<section aria-labelledby="featured-h">
			<h2 id="featured-h" class="h2">Featured</h2>
			<ul class="grid featured">{#each featured as s (s.id)}{@render card(s)}{/each}</ul>
		</section>
	{/if}

	<section aria-labelledby="all-h">
		<h2 id="all-h" class="h2">{featured.length ? `More ${lower} converters` : `${info.label} converters`}</h2>
		<ul class="grid">{#each rest as s (s.id)}{@render card(s)}{/each}</ul>
	</section>

	<section aria-labelledby="pairs-h">
		<h2 id="pairs-h" class="h2">Every {lower} conversion</h2>
		<RouteLinks {routes} label="Every {lower} conversion" />
	</section>
</div>

<style>
	.page {
		display: grid;
		gap: var(--space-10);
		width: 100%;
		max-width: var(--layout-max);
		margin: 0 auto;
		padding: var(--space-8) var(--layout-gutter) var(--space-16);
	}
	.hero {
		display: grid;
		justify-items: start;
		gap: var(--space-4);
		padding: var(--space-10) var(--space-8);
		background: var(--color-cat-tint);
		border: var(--border);
		border-radius: var(--radius-xl);
		box-shadow: var(--shadow-sm);
	}
	.hero h1 {
		margin: var(--space-2) 0 0;
	}
	.hero .u-lead {
		margin: 0;
		max-width: 36.4747em; /* 56ch of Bricolage 400; em, not ch, so the width holds while the fallback font shows */
	}
	.h2 {
		margin: 0 0 var(--space-4);
		font-size: var(--text-2xl);
		font-weight: var(--weight-display);
		letter-spacing: var(--tracking-heading);
	}
	.grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 17rem), 1fr));
		gap: var(--space-4);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.grid > :global(li) {
		display: grid;
	}
	@media (max-width: 47.99rem) {
		.page {
			gap: var(--space-8);
			padding-top: var(--space-5);
		}
		.hero {
			padding: var(--space-6) var(--space-5);
		}
	}
</style>
