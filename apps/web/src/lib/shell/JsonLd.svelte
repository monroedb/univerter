<!--
  Structured data (lib/structured-data.ts) as a <script type="application/ld+json"> data block in <head>. Browsers
  never run data blocks, so the page CSP (script hashes) doesn't apply. "<" is escaped so no string can end the block.
-->
<script lang="ts">
	import type { JsonLd } from '../structured-data';

	let { data }: { data: JsonLd } = $props();
	const block = $derived(`<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</` + 'script>');
</script>

<svelte:head>
	{@html block}
</svelte:head>
