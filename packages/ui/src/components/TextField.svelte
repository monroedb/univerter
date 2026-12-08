<!--
  TextField: label, optional hint and error. Focus = hard-offset 3px shadow (hard-offset touch 3); error = danger
  border + danger shadow + an icon and text (never colour alone). Wires aria-describedby and aria-invalid.
-->
<script lang="ts">
	import type { HTMLInputAttributes } from 'svelte/elements';
	import CircleAlert from '@lucide/svelte/icons/circle-alert';
	import Icon from './Icon.svelte';

	interface Props extends Omit<HTMLInputAttributes, 'value' | 'class' | 'size'> {
		label: string;
		hideLabel?: boolean;
		value?: string | number;
		hint?: string;
		error?: string;
		id?: string;
		demoState?: 'focus';
		class?: string;
	}
	let {
		label,
		hideLabel = false,
		value = $bindable(''),
		hint,
		error,
		id,
		type = 'text',
		demoState,
		class: className = '',
		...rest
	}: Props = $props();
	const uid = $props.id();
	const inputId = $derived(id ?? `tf-${uid}`);
	const describedBy = $derived(
		[hint && `${inputId}-hint`, error && `${inputId}-err`].filter(Boolean).join(' ') || undefined
	);
</script>

<div class="field {className}">
	<label for={inputId} class={hideLabel ? 'u-sr-only' : 'lbl'}>{label}</label>
	<input
		{...rest}
		{type}
		id={inputId}
		class="u-field input {error ? 'invalid' : ''} {demoState ? `is-${demoState}` : ''}"
		bind:value
		aria-invalid={error ? true : undefined}
		aria-describedby={describedBy}
	/>
	{#if hint}<p id="{inputId}-hint" class="hint">{hint}</p>{/if}
	{#if error}<p id="{inputId}-err" class="err"><Icon icon={CircleAlert} size={14} />{error}</p>{/if}
</div>

<style>
	.field {
		display: grid;
		gap: var(--space-1);
		min-width: 0;
	}
	.lbl {
		font-size: var(--text-sm);
		font-weight: var(--weight-semibold);
	}
	.input {
		width: 100%;
		min-height: 44px;
		padding: 0 var(--space-3);
		color: var(--color-ink);
		font-size: var(--text-base);
	}
	.input::placeholder {
		color: var(--color-ink-subtle);
	}
	.input:hover:not(:disabled, :focus) {
		border-color: var(--color-ink-subtle);
	}
	.input.is-focus {
		border-color: var(--color-focus);
		box-shadow: var(--shadow-focus-field);
	}
	.input.invalid {
		border-color: var(--color-danger);
	}
	.input.invalid:focus-visible {
		border-color: var(--color-danger);
		box-shadow: 3px 3px 0 0 var(--color-danger);
	}
	.input:disabled {
		opacity: 0.5;
		background: var(--color-bg-2);
	}
	.hint {
		font-size: var(--text-sm);
		color: var(--color-ink-subtle);
	}
	.err {
		display: flex;
		align-items: center;
		gap: var(--space-1);
		font-size: var(--text-sm);
		font-weight: var(--weight-semibold);
		color: var(--color-danger);
	}
</style>
