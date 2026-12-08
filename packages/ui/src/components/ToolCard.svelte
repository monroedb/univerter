<!--
  ToolCard: one converter. Category icon tile, title, one-line description, "from → to" format chips; the whole card
  is a link to the tool and lifts on hover. The accessible name is the title (chips are read as the description).
-->
<script lang="ts">
	import ArrowRight from '@lucide/svelte/icons/arrow-right';
	import type { Category } from '@univerter/core';
	import type { IconComponent } from '../lib/types.js';
	import Chip from './Chip.svelte';
	import Icon from './Icon.svelte';
	import IconTile from './IconTile.svelte';

	interface Props {
		href: string;
		title: string;
		description: string;
		cat: Category;
		icon: IconComponent;
		from: readonly string[];
		to: readonly string[];
		badge?: string;
		demoState?: 'hover' | 'focus';
	}
	let { href, title, description, cat, icon, from, to, badge, demoState }: Props = $props();
	const uid = $props.id();
</script>

<a
	{href}
	class="tc {demoState ? `is-${demoState}` : ''}"
	data-cat={cat}
	aria-labelledby="tc-{uid}-t"
	aria-describedby="tc-{uid}-d tc-{uid}-f"
>
	<div class="top">
		<IconTile {icon} {cat} size="lg" />
		{#if badge}<Chip size="sm">{badge}</Chip>{/if}
	</div>
	<h3 id="tc-{uid}-t" class="title">{title}</h3>
	<p id="tc-{uid}-d" class="desc">{description}</p>
	<div class="formats">
		<p id="tc-{uid}-f" class="u-sr-only">From {from.join(', ')} to {to.join(', ')}</p>
		<span class="chips" aria-hidden="true">
			{#each from as f (f)}<Chip size="sm" mono>{f}</Chip>{/each}
			<Icon icon={ArrowRight} size={14} class="arrow" />
			{#each to as t (t)}<Chip size="sm" mono tone="cat">{t}</Chip>{/each}
		</span>
	</div>
</a>

<style>
	.tc {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		padding: var(--space-5);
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
	.tc:hover,
	.tc.is-hover {
		transform: translateY(-2px);
		box-shadow: var(--shadow-md);
		border-color: var(--color-line-strong);
	}
	.tc:active {
		transform: none;
		box-shadow: var(--shadow-xs);
		transition-duration: var(--dur-press);
	}
	.tc.is-focus {
		outline: var(--focus-ring-width) solid var(--color-focus);
		outline-offset: var(--focus-ring-offset);
	}
	.top {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		margin-bottom: var(--space-2);
	}
	.title {
		font-size: var(--text-xl);
		font-weight: var(--weight-display);
		letter-spacing: var(--tracking-heading);
	}
	.desc {
		color: var(--color-ink-muted);
		font-size: var(--text-sm);
		line-height: var(--leading-snug);
		flex: 1;
	}
	.formats {
		margin-top: var(--space-2);
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-1);
		color: var(--color-ink-subtle);
	}
	@media (prefers-reduced-motion: reduce) {
		.tc:hover, .tc:active, .tc.is-hover { transform: none; }
	}
</style>
