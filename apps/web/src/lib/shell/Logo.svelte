<!--
  The Univerter logo: the Mac app's icon (a pastel-teal rounded square with the ink "U"), without the icon's grid
  margins. The drawing is static/icons/mark.svg, written by scripts/make-icons.mjs from the shared icon design
  (scripts/lib/app-icon.mjs); it's inlined here, so it costs no request. Decorative: the link around it is named.
-->
<script lang="ts">
	import mark from '../../../static/icons/mark.svg?raw';

	let { size = 32 }: { size?: number } = $props();
</script>

<span class="mark" style:--logo-size="{size}px" aria-hidden="true">{@html mark}</span>

<style>
	.mark {
		flex: none;
		display: block;
		width: var(--logo-size);
		height: var(--logo-size);
	}
	.mark :global(svg) {
		display: block;
		width: 100%;
		height: 100%;
	}
</style>
