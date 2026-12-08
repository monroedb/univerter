<!--
  Slider: a styled native range input with a visible label and a live value readout (<output>) plus unit.
  aria-valuetext includes the unit so screen readers say "80 percent", not "80".
-->
<script lang="ts">
	import type { HTMLInputAttributes } from 'svelte/elements';
	interface Props extends Omit<HTMLInputAttributes, 'type' | 'value' | 'class'> {
		label: string;
		value?: number;
		min?: number;
		max?: number;
		step?: number;
		/** Shown after the number ("%", " kbps"). */
		unit?: string;
		/** Spoken unit, if it differs from `unit` ("percent"). */
		unitLabel?: string;
		hint?: string;
		format?: (v: number) => string;
		demoState?: 'focus';
	}
	let {
		label,
		value = $bindable(0),
		min = 0,
		max = 100,
		step = 1,
		unit = '',
		unitLabel,
		hint,
		format = (v: number) => String(v),
		demoState,
		...rest
	}: Props = $props();
	const uid = $props.id();
	const fill = $derived(((value - min) / (max - min || 1)) * 100);
	const shown = $derived(`${format(value)}${unit}`);
</script>

<div class="slider">
	<div class="head">
		<label for="sl-{uid}" class="lbl">{label}</label>
		<output for="sl-{uid}" class="val">{shown}</output>
	</div>
	<input
		{...rest}
		id="sl-{uid}"
		type="range"
		class="range {demoState ? `is-${demoState}` : ''}"
		{min}
		{max}
		{step}
		bind:value
		style:--fill="{fill}%"
		aria-valuetext={unitLabel ? `${format(value)} ${unitLabel}` : shown}
		aria-describedby={hint ? `sl-${uid}-hint` : undefined}
	/>
	{#if hint}<p id="sl-{uid}-hint" class="hint">{hint}</p>{/if}
</div>

<style>
	.slider {
		display: grid;
		gap: var(--space-2);
		min-width: 0;
	}
	.head {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
		gap: var(--space-3);
	}
	.lbl {
		font-size: var(--text-sm);
		font-weight: var(--weight-semibold);
	}
	.val {
		font-family: var(--font-mono);
		font-size: var(--text-sm);
		font-weight: var(--weight-medium);
		padding: 0 var(--space-2);
		border-radius: 6px;
		background: var(--color-bg-2);
	}
	.range {
		appearance: none;
		width: 100%;
		height: 28px;
		margin: 0;
		background: transparent;
		cursor: pointer;
	}
	.range::-webkit-slider-runnable-track {
		height: 8px;
		border-radius: var(--radius-pill);
		border: var(--border-control);
		background: linear-gradient(to right, var(--color-ink) var(--fill), var(--color-field) var(--fill));
	}
	.range::-moz-range-track {
		height: 6px;
		border-radius: var(--radius-pill);
		border: var(--border-control);
		background: var(--color-field);
	}
	.range::-moz-range-progress {
		height: 6px;
		border-radius: var(--radius-pill);
		background: var(--color-ink);
	}
	.range::-webkit-slider-thumb {
		appearance: none;
		width: 22px;
		height: 22px;
		margin-top: -8px;
		border-radius: 50%;
		background: var(--color-cat);
		border: 2px solid var(--color-ink);
		box-shadow: var(--shadow-sm);
		transition: transform var(--dur-fast) var(--ease);
	}
	.range::-moz-range-thumb {
		width: 18px;
		height: 18px;
		border-radius: 50%;
		background: var(--color-cat);
		border: 2px solid var(--color-ink);
		box-shadow: var(--shadow-sm);
	}
	.range:active::-webkit-slider-thumb {
		transform: scale(1.08);
	}
	.range:focus-visible {
		outline: none;
	}
	.range:focus-visible::-webkit-slider-thumb {
		outline: var(--focus-ring-width) solid var(--color-focus);
		outline-offset: var(--focus-ring-offset);
	}
	.range:focus-visible::-moz-range-thumb {
		outline: var(--focus-ring-width) solid var(--color-focus);
		outline-offset: var(--focus-ring-offset);
	}
	.range.is-focus::-webkit-slider-thumb {
		outline: var(--focus-ring-width) solid var(--color-focus);
		outline-offset: var(--focus-ring-offset);
	}
	.range:disabled {
		opacity: 0.45;
	}
	.hint {
		font-size: var(--text-sm);
		color: var(--color-ink-subtle);
	}
</style>
