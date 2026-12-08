<!-- Error page (404 and anything unexpected), inside the normal shell so navigation and search still work. -->
<script lang="ts">
	import { page } from '$app/state';
	import { Button } from '@univerter/ui';
	import CategoryCards from '#lib/CategoryCards.svelte';
	import Seo from '#lib/shell/Seo.svelte';
	import Shell from '#lib/shell/Shell.svelte';

	const missing = $derived(page.status === 404);
</script>

<Seo
	title={missing ? 'Page not found' : 'Something went wrong'}
	description="This page doesn't exist. Univerter converts files on your device; pick a converter below."
	noindex
/>

<Shell>
	<div class="page">
		<p class="code u-mono">{page.status}</p>
		<h1 class="u-display">{missing ? 'Nothing here.' : 'Something broke.'}</h1>
		<p class="u-lead">
			{missing
				? "This page doesn't exist, or it moved. Search with ⌘K / Ctrl+K, or pick a type of file below."
				: 'Reload the page to try again. Your files never left this device.'}
		</p>
		<Button variant="primary" href="/">Go to the batch converter</Button>
		<section aria-labelledby="cats-h">
			<h2 id="cats-h" class="h2">Browse by type</h2>
			<CategoryCards />
		</section>
	</div>
</Shell>

<style>
	.page {
		display: grid;
		justify-items: start;
		gap: var(--space-5);
		width: 100%;
		max-width: var(--layout-max);
		margin: 0 auto;
		padding: var(--space-10) var(--layout-gutter) var(--space-16);
	}
	.code {
		margin: 0;
		color: var(--color-ink-muted);
		font-size: var(--text-sm);
	}
	h1,
	.u-lead {
		margin: 0;
	}
	section {
		width: 100%;
		margin-top: var(--space-6);
	}
	.h2 {
		margin: 0 0 var(--space-4);
		font-size: var(--text-2xl);
		font-weight: var(--weight-display);
	}
</style>
