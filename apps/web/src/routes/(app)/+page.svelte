<!--
  Home: the batch converter (D3) on top: drop many files, a folder, or paste; pick a target per file
  or per type; convert; download all as a zip or save into a folder. Below it, the categories and popular conversions.
-->
<script lang="ts">
	import BatchPanel from '#lib/batch/BatchPanel.svelte';
	import CategoryCards from '#lib/CategoryCards.svelte';
	import RouteLinks from '#lib/RouteLinks.svelte';
	import JsonLd from '#lib/shell/JsonLd.svelte';
	import Seo from '#lib/shell/Seo.svelte';
	import { homeData } from '#lib/structured-data.js';
	import { popularRoutes } from '#lib/catalog.js';

	const popular = popularRoutes();
</script>

<Seo
	fullTitle="Univerter: convert files in batches, on your device"
	description="Free, fast, private file converter. Drop a whole folder of PDFs, images, audio, video or data files and convert them in your browser. Nothing is uploaded."
	path="/"
/>
<JsonLd data={homeData()} />

<div class="page">
	<BatchPanel>
		{#snippet hero(hasRows)}
			<div class="intro" class:has-rows={hasRows}>
				<h1 class="u-display">Convert the whole batch.</h1>
				<p class="u-lead">
					Drop files or a folder, pick a format for each file or each type, and download everything as one zip. It all
					happens on this device. Nothing is uploaded.
				</p>
			</div>
		{/snippet}
	</BatchPanel>

	<section aria-labelledby="cats-h" class="more">
		<h2 id="cats-h" class="h2">Browse by type</h2>
		<CategoryCards />
	</section>

	<section aria-labelledby="pop-h" class="more">
		<h2 id="pop-h" class="h2">Popular conversions</h2>
		<RouteLinks routes={popular} label="Popular conversions" />
	</section>
</div>

<style>
	.page {
		display: grid;
		gap: var(--space-12);
		width: 100%;
		max-width: var(--layout-max);
		margin: 0 auto;
		padding: var(--space-8) var(--layout-gutter) var(--space-16);
	}
	.intro {
		display: grid;
		gap: var(--space-4);
	}
	.intro h1 {
		margin: 0;
		max-width: 9.38em; /* 14ch of Bricolage 800; em, not ch, so the width holds while the fallback font shows */
	}
	.intro .u-lead {
		margin: 0;
		max-width: 39.0801em; /* 60ch of Bricolage 400 */
	}
	.intro.has-rows h1 {
		font-size: var(--text-3xl);
		max-width: none;
	}
	.h2 {
		margin: 0 0 var(--space-4);
		font-size: var(--text-2xl);
		font-weight: var(--weight-display);
		letter-spacing: var(--tracking-heading);
	}
	@media (max-width: 47.99rem) {
		.page {
			gap: var(--space-10);
			padding-top: var(--space-6);
		}
	}
</style>
