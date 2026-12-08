<script lang="ts">
	import type { Snippet } from 'svelte';
	let { id, title, lead, children }: { id: string; title: string; lead?: string; children: Snippet } = $props();
</script>

<section {id} class="sec" aria-labelledby="{id}-h">
	<header class="sec-head">
		<h2 id="{id}-h">{title}</h2>
		{#if lead}<p class="u-muted">{lead}</p>{/if}
	</header>
	{@render children()}
</section>

<style>
	.sec {
		display: grid;
		gap: var(--space-6);
		padding: var(--space-12) 0 var(--space-4);
		border-top: var(--border);
	}
	.sec-head {
		display: grid;
		gap: var(--space-2);
		max-width: 60ch;
	}
</style>
