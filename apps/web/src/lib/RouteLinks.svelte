<!-- A wrap of "HEIC → JPG" pill links to tool pages (popular, related and "every conversion" lists). -->
<script lang="ts">
	import ArrowRight from '@lucide/svelte/icons/arrow-right';
	import type { RouteEntry } from '@univerter/core';
	import { Icon } from '@univerter/ui';
	import { chip, toolHref } from './catalog';

	let { routes, label }: { routes: readonly RouteEntry[]; label: string } = $props();
</script>

<ul class="links" aria-label={label}>
	{#each routes as r (r.slug)}
		<li>
			<a href={toolHref(r.slug)} data-cat={r.category} aria-label={r.title}>
				<span class="from">{chip(r.from)}</span>
				<Icon icon={ArrowRight} size={14} />
				<span class="to">{chip(r.to)}</span>
			</a>
		</li>
	{/each}
</ul>

<style>
	.links {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	a {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		min-height: 40px;
		padding: 0 var(--space-3) 0 var(--space-2);
		background: var(--color-surface);
		border: var(--border);
		border-radius: var(--radius-pill);
		box-shadow: var(--shadow-xs);
		color: var(--color-ink-muted);
		font-family: var(--font-mono);
		font-size: var(--text-sm);
		font-weight: var(--weight-semibold);
		text-decoration: none;
		transition:
			transform var(--dur-fast) var(--ease),
			box-shadow var(--dur-fast) var(--ease);
	}
	a:hover {
		transform: translateY(-1px);
		box-shadow: var(--shadow-sm);
		color: var(--color-ink);
	}
	.from,
	.to {
		padding: 2px var(--space-2);
		border-radius: var(--radius-pill);
		color: var(--color-ink);
	}
	.from {
		background: var(--color-bg-2);
	}
	.to {
		background: var(--color-cat);
		color: var(--color-on-cat);
	}
	@media (prefers-reduced-motion: reduce) {
		a:hover {
			transform: none;
		}
	}
</style>
