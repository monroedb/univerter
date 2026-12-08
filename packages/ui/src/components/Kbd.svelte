<!-- Kbd: a keycap (hard-offset touch 2). <Kbd>⌘</Kbd><Kbd>K</Kbd>. Give `label` when the glyph alone is cryptic ("Command"). -->
<script lang="ts">
	import type { Snippet } from 'svelte';
	interface Props {
		children: Snippet;
		label?: string;
	}
	let { children, label }: Props = $props();
</script>

{#if label}<kbd class="kbd" title={label}><span aria-hidden="true">{@render children()}</span><span class="u-sr-only">{label}</span></kbd>{:else}<kbd class="kbd">{@render children()}</kbd>{/if}

<style>
	.kbd {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-width: 1.6em;
		height: 1.6em;
		vertical-align: 0.1em;
		white-space: nowrap;
	}
	.kbd + :global(.kbd) {
		margin-left: 0.2em;
	}
</style>
