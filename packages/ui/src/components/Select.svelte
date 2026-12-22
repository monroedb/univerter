<!--
  Select: a styled native <select> (keeps native keyboard and mobile pickers). `label` is required; `hideLabel`
  keeps it for screen readers only (e.g. inside a queue row). Hard-offset focus shadow like other fields.
-->
<script lang="ts">
	import type { HTMLSelectAttributes } from 'svelte/elements';
	import type { Option } from '../lib/types.js';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import Icon from './Icon.svelte';

	interface Props extends Omit<HTMLSelectAttributes, 'value' | 'class' | 'size'> {
		label: string;
		hideLabel?: boolean;
		options: readonly Option[];
		value?: string;
		placeholder?: string;
		size?: 'sm' | 'md';
		hint?: string;
		id?: string;
		onvaluechange?: (value: string) => void;
		class?: string;
	}
	let {
		label,
		hideLabel = false,
		options,
		value = $bindable(''),
		placeholder,
		size = 'md',
		hint,
		id,
		onvaluechange,
		class: className = '',
		...rest
	}: Props = $props();
	const uid = $props.id();
	const selectId = $derived(id ?? `sel-${uid}`);
</script>

<div class="field {className}">
	<label for={selectId} class={hideLabel ? 'u-sr-only' : 'lbl'}>{label}</label>
	<div class="wrap wrap-{size}">
		<select
			{...rest}
			id={selectId}
			class="u-field sel"
			bind:value
			onchange={() => onvaluechange?.(value)}
			aria-describedby={hint ? `${selectId}-hint` : rest['aria-describedby']}
		>
			{#if placeholder}<option value="" disabled>{placeholder}</option>{/if}
			{#each options as o (o.value)}
				<option value={o.value} disabled={o.disabled}>{o.label}</option>
			{/each}
		</select>
		<span class="chev"><Icon icon={ChevronDown} size={size === 'sm' ? 14 : 16} /></span>
	</div>
	{#if hint}<p id="{selectId}-hint" class="hint">{hint}</p>{/if}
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
	.wrap {
		position: relative;
		min-width: 0;
	}
	.sel {
		appearance: none;
		width: 100%;
		min-height: 44px;
		padding: 0 2.25rem 0 var(--space-3);
		color: var(--color-ink);
		font-size: var(--text-base);
		cursor: pointer;
		text-overflow: ellipsis;
	}
	.wrap-sm .sel {
		min-height: 36px;
		padding-right: 1.9rem;
		font-size: var(--text-sm);
	}
	@media (pointer: coarse) {
		.wrap-sm .sel { min-height: 40px; }
	}
	.sel:hover:not(:disabled) {
		border-color: var(--color-ink-subtle);
	}
	.sel:disabled {
		opacity: 0.5;
	}
	.chev {
		position: absolute;
		right: var(--space-3);
		top: 50%;
		translate: 0 -50%;
		pointer-events: none;
		color: var(--color-ink-muted);
		display: grid;
	}
	.wrap-sm .chev { right: var(--space-2); }
	.hint {
		font-size: var(--text-sm);
		color: var(--color-ink-subtle);
	}
</style>
