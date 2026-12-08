<!-- A labelled specimen box on the design page. -->
<script lang="ts">
	import type { Snippet } from 'svelte';
	let { label, wide = false, children }: { label: string; wide?: boolean; children: Snippet } = $props();
</script>

<figure class="demo {wide ? 'wide' : ''}">
	<figcaption class="u-label">{label}</figcaption>
	<div class="stage">{@render children()}</div>
</figure>

<style>
	.demo {
		display: grid;
		gap: var(--space-2);
		align-content: start;
		margin: 0;
		min-width: 0;
	}
	.wide {
		grid-column: 1 / -1;
	}
	.stage {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-3);
		min-width: 0;
	}
</style>
