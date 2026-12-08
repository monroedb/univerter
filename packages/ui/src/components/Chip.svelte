<!--
  Chip: a small static label. Tones: neutral (surface + hairline), cat (category pastel), ink, lock (lavender),
  success / danger / warning (soft fill with an icon so state is never colour-only; pass `icon`). `mono` for formats.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { Category } from '@univerter/core';
	import type { IconComponent } from '../lib/types.js';
	import Icon from './Icon.svelte';
	interface Props {
		tone?: 'neutral' | 'cat' | 'ink' | 'lock' | 'success' | 'danger' | 'warning';
		cat?: Category;
		size?: 'sm' | 'md';
		mono?: boolean;
		icon?: IconComponent;
		title?: string;
		children: Snippet;
		class?: string;
	}
	let { tone = 'neutral', cat, size = 'md', mono = false, icon, title, children, class: className = '' }: Props = $props();
</script>

<span class="chip chip-{tone} chip-{size} {mono ? 'mono' : ''} {className}" data-cat={cat} {title}>
	{#if icon}<Icon {icon} size={size === 'sm' ? 12 : 14} />{/if}
	{@render children()}
</span>

<style>
	.chip {
		display: inline-flex;
		align-items: center;
		gap: 0.35em;
		height: 28px;
		padding: 0 var(--space-3);
		border: var(--border-width) solid var(--color-line-strong);
		border-radius: var(--radius-sm);
		background: var(--color-surface);
		color: var(--color-ink);
		font-size: var(--text-xs);
		font-weight: var(--weight-bold);
		line-height: 1;
		white-space: nowrap;
		vertical-align: middle;
	}
	.chip-sm {
		height: 22px;
		padding: 0 var(--space-2);
		border-radius: 6px;
		font-size: var(--text-2xs);
	}
	.mono {
		font-family: var(--font-mono);
		font-weight: var(--weight-medium);
		letter-spacing: 0;
		text-transform: uppercase;
	}
	.chip-cat { background: var(--color-cat); color: var(--color-on-cat); border-color: rgb(0 0 0 / 0.08); }
	.chip-ink { background: var(--color-ink); color: var(--color-bg); border-color: var(--color-ink); }
	.chip-lock { background: var(--color-lock); color: var(--color-on-cat); border-color: rgb(0 0 0 / 0.08); }
	.chip-success { background: var(--color-success-soft); color: var(--color-ink); border-color: transparent; }
	.chip-danger { background: var(--color-danger-soft); color: var(--color-ink); border-color: transparent; }
	.chip-warning { background: var(--color-warning-soft); color: var(--color-ink); border-color: transparent; }
	.chip-success :global(svg) { color: var(--color-success); }
	.chip-danger :global(svg) { color: var(--color-danger); }
	.chip-warning :global(svg) { color: var(--color-warning); }
</style>
