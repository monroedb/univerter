<!--
  The GitHub mark, unmodified: github-mark.svg is GitHub's own file (Primer Octicons "mark-github-16", MIT licence,
  THIRD_PARTY.md), inlined so it costs no request. Coloured with currentColor; sized by `size`. Decorative: the link or
  button around it carries the name.
-->
<script lang="ts">
	import mark from './github-mark.svg?raw';

	let { size = 18, class: className = '' }: { size?: number; class?: string; [key: string]: unknown } = $props();
</script>

<span class="gh {className}" style:--gh-size="{size}px" aria-hidden="true">{@html mark}</span>

<style>
	.gh {
		display: inline-flex;
		flex: none;
		width: var(--gh-size);
		height: var(--gh-size);
	}
	.gh :global(svg) {
		width: 100%;
		height: 100%;
		fill: currentColor;
	}
</style>
