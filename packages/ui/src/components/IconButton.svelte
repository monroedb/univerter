<!--
  IconButton: square icon-only button. `label` is required (aria-label) and also shown as the native tooltip (title).
  Variants: ghost (default), secondary (soft surface), danger (text turns red on hover). 40px (md) / 32px (sm; 40px on touch).
-->
<script lang="ts">
	import type { HTMLButtonAttributes } from 'svelte/elements';
	import type { IconComponent } from '../lib/types.js';
	import Icon from './Icon.svelte';

	interface Props extends Omit<HTMLButtonAttributes, 'class' | 'children' | 'aria-label'> {
		icon: IconComponent;
		label: string;
		/** Show `label` as a native tooltip (default true). */
		tooltip?: boolean;
		variant?: 'ghost' | 'secondary' | 'danger';
		size?: 'sm' | 'md';
		pressed?: boolean;
		demoState?: 'hover' | 'focus';
		class?: string;
	}
	let {
		icon,
		label,
		tooltip = true,
		variant = 'ghost',
		size = 'md',
		pressed,
		demoState,
		class: className = '',
		...rest
	}: Props = $props();
</script>

<button
	type="button"
	{...rest}
	class="ib ib-{variant} ib-{size} {demoState ? `is-${demoState}` : ''} {className}"
	aria-label={label}
	title={tooltip ? label : undefined}
	aria-pressed={pressed}
>
	<Icon {icon} size={size === 'sm' ? 16 : 18} />
</button>

<style>
	.ib {
		display: inline-grid;
		place-items: center;
		flex: none;
		width: 40px;
		height: 40px;
		padding: 0;
		border: var(--border-width) solid transparent;
		border-radius: var(--radius);
		background: transparent;
		color: var(--color-ink-muted);
		cursor: pointer;
		transition:
			background-color var(--dur-fast) var(--ease),
			color var(--dur-fast) var(--ease),
			transform var(--dur-fast) var(--ease),
			box-shadow var(--dur-fast) var(--ease);
	}
	.ib-sm {
		width: 32px;
		height: 32px;
		border-radius: var(--radius-sm);
	}
	@media (pointer: coarse) {
		.ib-sm {
			width: 40px;
			height: 40px;
		}
	}
	.ib:hover:not(:disabled),
	.ib.is-hover {
		background: var(--color-bg-2);
		color: var(--color-ink);
		border-color: var(--color-line);
	}
	.ib:active:not(:disabled) {
		background: var(--color-line-strong);
	}
	.ib-secondary {
		background: var(--color-surface);
		border-color: var(--color-line-strong);
		box-shadow: var(--shadow-xs);
		color: var(--color-ink);
	}
	.ib-secondary:hover:not(:disabled),
	.ib-secondary.is-hover {
		background: var(--color-surface);
		transform: translateY(var(--hover-lift));
		box-shadow: var(--shadow-sm);
	}
	.ib-danger:hover:not(:disabled),
	.ib-danger.is-hover {
		color: var(--color-danger);
		background: var(--color-danger-soft);
	}
	.ib[aria-pressed='true'] {
		background: var(--color-ink);
		color: var(--color-bg);
	}
	.ib.is-focus {
		outline: var(--focus-ring-width) solid var(--color-focus);
		outline-offset: var(--focus-ring-offset);
	}
	.ib:disabled {
		opacity: 0.45;
	}
</style>
