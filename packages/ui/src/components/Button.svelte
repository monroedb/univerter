<!--
  Button. Variants: primary (ink on a pastel press slab, hard-offset touch 1), secondary (soft surface), ghost, danger.
  Renders <a> when `href` is set. `loading` shows a spinner, sets aria-busy and ignores clicks while keeping focus.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLAnchorAttributes, HTMLButtonAttributes } from 'svelte/elements';
	import type { IconComponent } from '../lib/types.js';
	import Icon from './Icon.svelte';
	import Spinner from './Spinner.svelte';

	type Common = {
		variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
		size?: 'sm' | 'md' | 'lg';
		loading?: boolean;
		disabled?: boolean;
		icon?: IconComponent;
		iconRight?: IconComponent;
		/** Stretch to the container width. */
		block?: boolean;
		/** Forces a visual state on /design only ("hover" | "active" | "focus"). */
		demoState?: 'hover' | 'active' | 'focus';
		children?: Snippet;
		class?: string;
	};
	type Props = Common &
		(
			| ({ href: string } & Omit<HTMLAnchorAttributes, 'class' | 'children'>)
			| ({ href?: undefined } & Omit<HTMLButtonAttributes, 'class' | 'children' | 'disabled'>)
		);

	let {
		variant = 'secondary',
		size = 'md',
		loading = false,
		disabled = false,
		icon,
		iconRight,
		block = false,
		demoState,
		children,
		class: className = '',
		href,
		...rest
	}: Props = $props();

	const iconSize = $derived(size === 'lg' ? 20 : size === 'sm' ? 16 : 18);
	const inert = $derived(disabled || loading);
	const classes = $derived(
		['btn', `btn-${variant}`, `btn-${size}`, block && 'btn-block', demoState && `is-${demoState}`, className]
			.filter(Boolean)
			.join(' ')
	);

	function guard(e: MouseEvent) {
		if (inert) {
			e.preventDefault();
			e.stopImmediatePropagation();
		}
	}
</script>

{#snippet content()}
	{#if loading}<Spinner size={iconSize - 2} />{:else if icon}<Icon icon={icon} size={iconSize} />{/if}
	{#if children}<span class="label">{@render children()}</span>{/if}
	{#if iconRight && !loading}<Icon icon={iconRight} size={iconSize} />{/if}
{/snippet}

{#if href !== undefined}
	<a
		{...rest as HTMLAnchorAttributes}
		href={disabled ? undefined : href}
		class={classes}
		aria-disabled={disabled || undefined}
		aria-busy={loading || undefined}
		role={disabled ? 'link' : undefined}
		onclickcapture={guard}
	>
		{@render content()}
	</a>
{:else}
	<button
		type="button"
		{...rest as HTMLButtonAttributes}
		class={classes}
		disabled={disabled || undefined}
		aria-disabled={loading || undefined}
		aria-busy={loading || undefined}
		onclickcapture={guard}
	>
		{@render content()}
	</button>
{/if}

<style>
	.btn {
		--btn-h: 44px;
		position: relative;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: var(--space-2);
		min-height: var(--btn-h);
		padding: 0 var(--space-5);
		border: var(--border-width) solid transparent;
		border-radius: var(--radius);
		font-family: var(--font-body);
		font-size: var(--text-base);
		font-weight: var(--weight-bold);
		line-height: 1.1;
		letter-spacing: -0.005em;
		text-decoration: none;
		white-space: nowrap;
		cursor: pointer;
		user-select: none;
		-webkit-tap-highlight-color: transparent;
		transition:
			transform var(--dur-fast) var(--ease),
			box-shadow var(--dur-fast) var(--ease),
			background-color var(--dur-fast) var(--ease),
			border-color var(--dur-fast) var(--ease);
	}
	.btn-sm {
		--btn-h: 36px;
		padding: 0 var(--space-3);
		font-size: var(--text-sm);
		border-radius: var(--radius-sm);
		gap: var(--space-1);
	}
	.btn-lg {
		--btn-h: 54px;
		padding: 0 var(--space-6);
		font-size: var(--text-lg);
	}
	.btn-block {
		display: flex;
		width: 100%;
	}
	.label {
		overflow: hidden;
		text-overflow: ellipsis;
	}
	/* Touch: at least 40px tall on small screens even for sm. */
	@media (pointer: coarse) {
		.btn-sm {
			min-height: 40px;
		}
	}

	/* ---- primary: the press slab ---- */
	.btn-primary {
		background: var(--color-ink);
		color: var(--color-bg);
		border-color: var(--color-ink);
		box-shadow: var(--shadow-press);
	}
	.btn-primary:hover:not([aria-disabled='true'], :disabled),
	.btn-primary.is-hover {
		transform: translate(-1px, -1px);
		box-shadow: var(--shadow-press-hover);
	}
	.btn-primary:active:not([aria-disabled='true'], :disabled),
	.btn-primary.is-active {
		transform: translate(var(--press-offset), var(--press-offset));
		box-shadow: var(--shadow-press-none);
		transition-duration: var(--dur-press);
	}

	/* ---- secondary: soft surface ---- */
	.btn-secondary {
		background: var(--color-surface);
		color: var(--color-ink);
		border-color: var(--color-line-strong);
		box-shadow: var(--shadow-sm);
	}
	.btn-secondary:hover:not([aria-disabled='true'], :disabled),
	.btn-secondary.is-hover {
		transform: translateY(var(--hover-lift));
		box-shadow: var(--shadow-md);
		border-color: var(--color-control);
	}
	.btn-secondary:active:not([aria-disabled='true'], :disabled),
	.btn-secondary.is-active {
		transform: none;
		box-shadow: var(--shadow-xs);
		transition-duration: var(--dur-press);
	}

	/* ---- ghost ---- */
	.btn-ghost {
		background: transparent;
		color: var(--color-ink);
	}
	.btn-ghost:hover:not([aria-disabled='true'], :disabled),
	.btn-ghost.is-hover {
		background: var(--color-bg-2);
		border-color: var(--color-line);
	}
	.btn-ghost:active:not([aria-disabled='true'], :disabled),
	.btn-ghost.is-active {
		background: var(--color-line-strong);
	}

	/* ---- danger ---- */
	.btn-danger {
		background: var(--color-danger);
		color: var(--color-on-danger);
		border-color: var(--color-danger);
		box-shadow: var(--shadow-sm);
	}
	.btn-danger:hover:not([aria-disabled='true'], :disabled),
	.btn-danger.is-hover {
		transform: translateY(var(--hover-lift));
		box-shadow: var(--shadow-md);
	}
	.btn-danger:active:not([aria-disabled='true'], :disabled),
	.btn-danger.is-active {
		transform: none;
		box-shadow: var(--shadow-xs);
		transition-duration: var(--dur-press);
	}

	.btn.is-focus {
		outline: var(--focus-ring-width) solid var(--color-focus);
		outline-offset: var(--focus-ring-offset);
	}

	/* ---- disabled / loading ---- */
	.btn:disabled,
	.btn[aria-disabled='true'] {
		cursor: not-allowed;
	}
	.btn:disabled,
	a.btn[aria-disabled='true'] {
		opacity: 0.45;
		box-shadow: none;
	}
	.btn-primary:disabled,
	a.btn-primary[aria-disabled='true'] {
		box-shadow: var(--shadow-press-none);
	}
	.btn[aria-busy='true'] {
		cursor: progress;
	}

	@media (prefers-reduced-motion: reduce) {
		.btn {
			transform: none !important;
		}
	}
</style>
