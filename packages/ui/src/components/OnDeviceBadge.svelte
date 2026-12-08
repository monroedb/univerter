<!--
  OnDeviceBadge: the always-visible lavender "On-device" pill with a lock. It is a disclosure button: it opens a small
  popover that says files never leave the device. aria-expanded + aria-controls; Esc or an outside click closes and
  Esc returns focus to the badge.
-->
<script lang="ts">
	import Lock from '@lucide/svelte/icons/lock';
	import Icon from './Icon.svelte';

	interface Props {
		label?: string;
		/** Popover alignment relative to the badge. */
		align?: 'start' | 'end';
		open?: boolean;
	}
	let { label = 'On-device', align = 'end', open = $bindable(false) }: Props = $props();
	const uid = $props.id();
	let root: HTMLElement | undefined = $state();
	let button: HTMLButtonElement | undefined = $state();

	$effect(() => {
		if (!open) return;
		const onDown = (e: PointerEvent) => {
			if (root && !root.contains(e.target as Node)) open = false;
		};
		const onKey = (e: KeyboardEvent) => {
			if (e.key === 'Escape') {
				open = false;
				button?.focus();
			}
		};
		document.addEventListener('pointerdown', onDown);
		document.addEventListener('keydown', onKey);
		return () => {
			document.removeEventListener('pointerdown', onDown);
			document.removeEventListener('keydown', onKey);
		};
	});
</script>

<div class="wrap" bind:this={root}>
	<button
		bind:this={button}
		type="button"
		class="badge"
		aria-expanded={open}
		aria-controls="odb-{uid}"
		onclick={() => (open = !open)}
	>
		<Icon icon={Lock} size={14} strokeWidth={2.5} />
		<span>{label}</span>
	</button>
	{#if open}
		<div id="odb-{uid}" class="pop pop-{align}" role="region" aria-label="Privacy">
			<p class="ptitle"><Icon icon={Lock} size={16} /> Your files never leave this device.</p>
			<p class="pbody">Nothing is uploaded. Every conversion runs inside this browser tab, and it keeps working offline.</p>
		</div>
	{/if}
</div>

<style>
	.wrap {
		position: relative;
		display: inline-block;
	}
	.badge {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: 32px;
		padding: 0 var(--space-3);
		border: var(--border-width) solid rgb(0 0 0 / 0.1);
		border-radius: var(--radius-pill);
		background: var(--color-lock);
		color: var(--color-on-cat);
		font-size: var(--text-xs);
		font-weight: var(--weight-bold);
		letter-spacing: 0.01em;
		white-space: nowrap;
		box-shadow: var(--shadow-xs);
		transition: transform var(--dur-fast) var(--ease), box-shadow var(--dur-fast) var(--ease);
	}
	@media (pointer: coarse) {
		.badge { height: 40px; }
	}
	.badge:hover {
		transform: translateY(var(--hover-lift));
		box-shadow: var(--shadow-sm);
	}
	.badge:active {
		transform: none;
		box-shadow: none;
	}
	.badge:focus-visible {
		outline-color: var(--color-focus);
	}
	.pop {
		position: absolute;
		top: calc(100% + var(--space-2));
		z-index: var(--z-dropdown);
		width: min(18rem, calc(100vw - 2rem));
		padding: var(--space-4);
		background: var(--color-surface);
		border: var(--border);
		border-radius: var(--radius);
		box-shadow: var(--shadow-lg);
		color: var(--color-ink);
		animation: pop var(--dur) var(--ease-out);
	}
	.pop-end { right: 0; }
	.pop-start { left: 0; }
	.ptitle {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		font-weight: var(--weight-bold);
		line-height: var(--leading-snug);
	}
	.pbody {
		margin-top: var(--space-2);
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
	}
	@keyframes pop {
		from { opacity: 0; transform: translateY(-4px); }
	}
	@media (prefers-reduced-motion: reduce) {
		.badge:hover { transform: none; }
	}
</style>
