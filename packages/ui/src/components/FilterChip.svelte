<!--
  FilterChip: a toggle button (aria-pressed). Selected = ink fill + a check icon (never colour alone). Optional count.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { Category } from '@univerter/core';
	import type { IconComponent } from '../lib/types.js';
	import Check from '@lucide/svelte/icons/check';
	import Icon from './Icon.svelte';
	interface Props {
		selected?: boolean;
		count?: number;
		icon?: IconComponent;
		cat?: Category;
		disabled?: boolean;
		onchange?: (selected: boolean) => void;
		/** One-of-many group: clicking the selected chip keeps it selected. */
		exclusive?: boolean;
		demoState?: 'hover' | 'focus';
		children: Snippet;
	}
	let { selected = $bindable(false), count, icon, cat, disabled = false, onchange, exclusive = false, demoState, children }: Props = $props();
	function toggle() {
		if (exclusive && selected) return;
		selected = !selected;
		onchange?.(selected);
	}
</script>

<button
	type="button"
	class="fchip {demoState ? `is-${demoState}` : ''}"
	data-cat={cat}
	aria-pressed={selected}
	{disabled}
	onclick={toggle}
>
	{#if selected}<Icon icon={Check} size={14} strokeWidth={3} />{:else if icon}<Icon {icon} size={14} />{:else if cat}<span class="dot" aria-hidden="true"></span>{/if}
	<span>{@render children()}</span>
	{#if count !== undefined}<span class="count">{count}</span>{/if}
</button>

<style>
	.fchip {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		min-height: 36px;
		padding: 0 var(--space-3);
		border: var(--border-width) solid var(--color-line-strong);
		border-radius: var(--radius-pill);
		background: var(--color-surface);
		color: var(--color-ink);
		font-size: var(--text-sm);
		font-weight: var(--weight-semibold);
		white-space: nowrap;
		box-shadow: var(--shadow-xs);
		transition:
			transform var(--dur-fast) var(--ease),
			box-shadow var(--dur-fast) var(--ease),
			background-color var(--dur-fast) var(--ease);
	}
	@media (pointer: coarse) {
		.fchip { min-height: 40px; }
	}
	.fchip:hover:not(:disabled),
	.fchip.is-hover {
		transform: translateY(var(--hover-lift));
		box-shadow: var(--shadow-sm);
		border-color: var(--color-control);
	}
	.fchip:active:not(:disabled) {
		transform: none;
		box-shadow: none;
		transition-duration: var(--dur-press);
	}
	.fchip[aria-pressed='true'] {
		background: var(--color-ink);
		color: var(--color-bg);
		border-color: var(--color-ink);
		font-weight: var(--weight-bold);
	}
	.fchip.is-focus {
		outline: var(--focus-ring-width) solid var(--color-focus);
		outline-offset: var(--focus-ring-offset);
	}
	.dot {
		width: 10px;
		height: 10px;
		border-radius: 50%;
		background: var(--color-cat);
		border: var(--border-width) solid rgb(0 0 0 / 0.15);
	}
	.count {
		min-width: 1.6em;
		padding: 0 0.4em;
		border-radius: var(--radius-pill);
		background: var(--color-bg-2);
		color: var(--color-ink-muted);
		font-family: var(--font-mono);
		font-size: var(--text-2xs);
		font-weight: var(--weight-medium);
		line-height: 1.6;
		text-align: center;
	}
	.fchip[aria-pressed='true'] .count {
		background: color-mix(in srgb, var(--color-bg) 20%, transparent);
		color: var(--color-bg);
	}
	.fchip:disabled { opacity: 0.45; }
	@media (prefers-reduced-motion: reduce) {
		.fchip { transform: none !important; }
	}
</style>
