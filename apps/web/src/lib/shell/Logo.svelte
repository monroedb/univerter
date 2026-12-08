<!--
  The Univerter mark: a heavy ink "U" on the pastel slab colour of the page (teal by default, the category colour on
  category and tool pages). Same drawing as static/icons/mark.svg (also on the OpenGraph image). The favicon, PWA icons
  and the Mac app icon use the app icon design instead (scripts/lib/app-icon.mjs).
-->
<script lang="ts">
	let { size = 32 }: { size?: number } = $props();
</script>

<svg class="mark" width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" focusable="false">
	<rect class="slab" x="4" y="4" width="58" height="58" rx="16" />
	<rect class="face" x="1" y="1" width="58" height="58" rx="16" />
	<path class="u" d="M19 15v17a11 11 0 0 0 22 0V15" />
</svg>

<style>
	.mark {
		flex: none;
		display: block;
	}
	.slab {
		fill: var(--color-ink);
	}
	.face {
		fill: var(--color-cat);
		stroke: var(--color-ink);
		stroke-width: 2;
	}
	.u {
		fill: none;
		stroke: var(--color-ink);
		stroke-width: 9;
		stroke-linecap: round;
		stroke-linejoin: round;
	}
</style>
