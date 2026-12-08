<!--
  Checkbox: a styled native checkbox (keyboard and forms work as usual). Supports `indeterminate` (select-all with
  a partial selection). Checked = ink fill + white tick; indeterminate = ink fill + bar.
-->
<script lang="ts">
	import type { HTMLInputAttributes } from 'svelte/elements';
	interface Props extends Omit<HTMLInputAttributes, 'type' | 'checked' | 'class'> {
		checked?: boolean;
		indeterminate?: boolean;
		label: string;
		hideLabel?: boolean;
		description?: string;
		oncheckedchange?: (checked: boolean) => void;
		demoState?: 'focus';
	}
	let {
		checked = $bindable(false),
		indeterminate = false,
		label,
		hideLabel = false,
		description,
		oncheckedchange,
		demoState,
		...rest
	}: Props = $props();
	let el: HTMLInputElement | undefined = $state();
	$effect(() => {
		if (el) el.indeterminate = indeterminate;
	});
</script>

<label class="cb {hideLabel ? 'bare' : ''}">
	<input
		{...rest}
		bind:this={el}
		type="checkbox"
		class="box {demoState ? `is-${demoState}` : ''}"
		bind:checked
		onchange={() => oncheckedchange?.(checked)}
	/>
	<span class={hideLabel ? 'u-sr-only' : 'text'}>
		<span class="lbl">{label}</span>
		{#if description}<span class="desc">{description}</span>{/if}
	</span>
</label>

<style>
	.cb {
		display: inline-flex;
		align-items: flex-start;
		gap: var(--space-3);
		min-height: 24px;
		cursor: pointer;
	}
	.bare {
		/* 40px hit area around a bare box in tables */
		display: inline-grid;
		place-items: center;
		width: 40px;
		height: 40px;
		margin: -8px;
	}
	.box {
		appearance: none;
		flex: none;
		display: grid;
		place-items: center;
		width: 20px;
		height: 20px;
		margin: 2px 0 0;
		border: var(--border-control);
		border-radius: 6px;
		background: var(--color-field);
		cursor: pointer;
		transition: background-color var(--dur-fast) var(--ease), border-color var(--dur-fast) var(--ease);
	}
	.bare .box { margin: 0; }
	.box::after {
		content: '';
		width: 10px;
		height: 6px;
		margin-top: -3px;
		border: solid var(--color-bg);
		border-width: 0 0 2.5px 2.5px;
		transform: rotate(-45deg) scale(0);
		transition: transform var(--dur-fast) var(--ease-out);
	}
	.box:checked,
	.box:indeterminate {
		background: var(--color-ink);
		border-color: var(--color-ink);
	}
	.box:checked::after {
		transform: rotate(-45deg) scale(1);
	}
	.box:indeterminate::after {
		width: 10px;
		height: 0;
		margin-top: 0;
		border-width: 0 0 2.5px 0;
		transform: none;
	}
	.box:hover:not(:disabled, :checked, :indeterminate) {
		border-color: var(--color-ink-subtle);
	}
	.box.is-focus {
		outline: var(--focus-ring-width) solid var(--color-focus);
		outline-offset: var(--focus-ring-offset);
	}
	.box:disabled {
		opacity: 0.45;
		cursor: not-allowed;
	}
	.cb:has(.box:disabled) .text {
		opacity: 0.55;
		cursor: not-allowed;
	}
	.text {
		display: grid;
		line-height: var(--leading-snug);
	}
	.lbl {
		font-size: var(--text-sm);
		font-weight: var(--weight-semibold);
	}
	.desc {
		font-size: var(--text-sm);
		color: var(--color-ink-subtle);
	}
</style>
