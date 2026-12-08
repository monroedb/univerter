<!--
  Toggle: a switch (button role="switch", aria-checked). On = ink track with the knob right and a check in the knob,
  so state is shown by position and glyph, not colour alone. The visible label is part of the button.
-->
<script lang="ts">
	import Check from '@lucide/svelte/icons/check';
	import Icon from './Icon.svelte';
	interface Props {
		checked?: boolean;
		label: string;
		/** Secondary line under the label. */
		description?: string;
		disabled?: boolean;
		onchange?: (checked: boolean) => void;
		demoState?: 'focus';
	}
	let { checked = $bindable(false), label, description, disabled = false, onchange, demoState }: Props = $props();
	const uid = $props.id();
</script>

<button
	type="button"
	role="switch"
	class="toggle {demoState ? `is-${demoState}` : ''}"
	aria-checked={checked}
	aria-describedby={description ? `tg-${uid}-d` : undefined}
	{disabled}
	onclick={() => {
		checked = !checked;
		onchange?.(checked);
	}}
>
	<span class="track" aria-hidden="true">
		<span class="knob">{#if checked}<Icon icon={Check} size={12} strokeWidth={3.5} />{/if}</span>
	</span>
	<span class="text">
		<span class="lbl">{label}</span>
		{#if description}<span id="tg-{uid}-d" class="desc">{description}</span>{/if}
	</span>
</button>

<style>
	.toggle {
		display: inline-flex;
		justify-self: start;
		align-items: center;
		gap: var(--space-3);
		min-height: 40px;
		padding: 0;
		border: 0;
		background: none;
		color: var(--color-ink);
		text-align: left;
		border-radius: var(--radius-sm);
	}
	.track {
		position: relative;
		flex: none;
		width: 44px;
		height: 26px;
		border-radius: var(--radius-pill);
		background: var(--color-field);
		border: var(--border-control);
		transition: background-color var(--dur-fast) var(--ease), border-color var(--dur-fast) var(--ease);
	}
	.knob {
		position: absolute;
		top: 2px;
		left: 2px;
		display: grid;
		place-items: center;
		width: 20px;
		height: 20px;
		border-radius: 50%;
		background: var(--color-surface);
		border: var(--border-control);
		box-shadow: var(--shadow-sm);
		color: var(--color-ink);
		transition: transform var(--dur) var(--ease-out);
	}
	.toggle[aria-checked='true'] .track {
		background: var(--color-ink);
		border-color: var(--color-ink);
	}
	.toggle[aria-checked='true'] .knob {
		transform: translateX(18px);
		background: var(--color-cat);
		color: var(--color-on-cat);
		border-color: transparent;
	}
	.toggle:hover:not(:disabled) .track {
		border-color: var(--color-ink-subtle);
	}
	.toggle:focus-visible {
		outline: none;
	}
	.toggle:focus-visible .track,
	.toggle.is-focus .track {
		outline: var(--focus-ring-width) solid var(--color-focus);
		outline-offset: var(--focus-ring-offset);
	}
	.text {
		display: grid;
	}
	.lbl {
		font-size: var(--text-sm);
		font-weight: var(--weight-semibold);
	}
	.desc {
		font-size: var(--text-sm);
		color: var(--color-ink-subtle);
	}
	.toggle:disabled {
		opacity: 0.45;
	}
</style>
