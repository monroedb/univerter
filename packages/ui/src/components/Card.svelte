<!--
  Card: soft surface (hairline, soft shadow, 18px radius). With `href` the whole card is a link and lifts on hover.
  `tint` fills it with the current category tint (set data-cat on the card or an ancestor).
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { Category } from '@univerter/core';

	interface Props {
		href?: string;
		tint?: boolean | 'strong';
		cat?: Category;
		padding?: 'none' | 'sm' | 'md' | 'lg';
		/** HTML element when not a link (e.g. "section", "article", "li"). */
		as?: string;
		demoState?: 'hover' | 'focus';
		label?: string;
		children: Snippet;
		class?: string;
	}
	let {
		href,
		tint = false,
		cat,
		padding = 'md',
		as = 'div',
		demoState,
		label,
		children,
		class: className = ''
	}: Props = $props();
	const classes = $derived(
		[
			'card',
			`pad-${padding}`,
			tint === 'strong' ? 'tint-strong' : tint ? 'tint' : '',
			href && 'link',
			demoState && `is-${demoState}`,
			className
		]
			.filter(Boolean)
			.join(' ')
	);
</script>

{#if href}
	<a {href} class={classes} data-cat={cat} aria-label={label}>{@render children()}</a>
{:else}
	<svelte:element this={as} class={classes} data-cat={cat} aria-label={label}>{@render children()}</svelte:element>
{/if}

<style>
	.card {
		display: block;
		position: relative;
		background: var(--color-surface);
		color: var(--color-ink);
		border: var(--border);
		border-radius: var(--radius-lg);
		box-shadow: var(--shadow-sm);
		text-decoration: none;
		transition:
			transform var(--dur-fast) var(--ease),
			box-shadow var(--dur-fast) var(--ease),
			border-color var(--dur-fast) var(--ease);
	}
	.pad-none { padding: 0; }
	.pad-sm { padding: var(--space-3) var(--space-4); }
	.pad-md { padding: var(--space-5); }
	.pad-lg { padding: var(--space-8); }
	.tint { background: var(--color-cat-tint); }
	.tint-strong { background: var(--color-cat-tint-strong); }
	.link:hover,
	.link.is-hover {
		transform: translateY(-2px);
		box-shadow: var(--shadow-md);
		border-color: var(--color-line-strong);
	}
	.link:active {
		transform: translateY(0);
		box-shadow: var(--shadow-xs);
		transition-duration: var(--dur-press);
	}
	.card.is-focus {
		outline: var(--focus-ring-width) solid var(--color-focus);
		outline-offset: var(--focus-ring-offset);
	}
	@media (prefers-reduced-motion: reduce) {
		.link:hover, .link:active, .link.is-hover { transform: none; }
	}
</style>
