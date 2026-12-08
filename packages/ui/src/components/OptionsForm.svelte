<!--
  OptionsForm: renders a converter's OptionSchema (@univerter/core/options) with the kit's own fields. select →
  Select, multiselect → Checkboxes, number → Slider or number field, boolean → Toggle, text → TextField.
  `visibleWhen` hides fields, `advanced` fields sit behind "More options". Emits the whole values object on every
  change; the caller resolves and stores it. Key it on the converter id when the schema changes.
-->
<script lang="ts">
	import { isFieldVisible, resolveOptions, type OptionField, type OptionSchema, type OptionValue, type OptionValues } from '@univerter/core/options';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import Checkbox from './Checkbox.svelte';
	import Icon from './Icon.svelte';
	import Select from './Select.svelte';
	import Slider from './Slider.svelte';
	import TextField from './TextField.svelte';
	import Toggle from './Toggle.svelte';

	interface Props {
		schema: OptionSchema;
		values?: Readonly<Record<string, unknown>>;
		onchange?: (values: OptionValues) => void;
		/** Accessible name for the group, e.g. "PDF to Markdown options". */
		label?: string;
	}
	let { schema, values = {}, onchange, label = 'Options' }: Props = $props();

	// Local working copy, seeded once from `values` (resolved so junk never reaches the controls).
	// svelte-ignore state_referenced_locally
	let local = $state<OptionValues>(resolveOptions(schema, values).values);
	// Raw text for number/text inputs while typing, so "1." or "" isn't snapped mid-edit.
	let drafts = $state<Record<string, string>>({});
	let showAdvanced = $state(false);
	const uid = $props.id();

	const issues = $derived.by(() => {
		const raw: Record<string, unknown> = { ...local, ...drafts };
		const map = new Map<string, string>();
		for (const i of resolveOptions(schema, raw).issues) if (!i.message.startsWith('adjusted')) map.set(i.field, i.message);
		return map;
	});
	const visible = $derived(schema.fields.filter((f) => isFieldVisible(f, local)));
	const basic = $derived(visible.filter((f) => !f.advanced));
	const advanced = $derived(visible.filter((f) => f.advanced));

	function set(id: string, v: OptionValue) {
		local[id] = v;
		onchange?.($state.snapshot(local));
	}

	function typed(f: OptionField, text: string) {
		drafts[f.id] = text;
		const { values: resolved, issues: problems } = resolveOptions(schema, { [f.id]: text });
		if (problems.some((p) => p.field === f.id && !p.message.startsWith('adjusted'))) return;
		set(f.id, resolved[f.id]!);
	}

	/** Accept a comma as the decimal separator too, and always show a dot. */
	const decimal = (text: string) => text.trim().replace(/,/g, '.');

	function commit(f: OptionField) {
		delete drafts[f.id];
	}

	const errorFor = (f: OptionField) => {
		const m = issues.get(f.id);
		return m ? `${f.label} ${m}.` : undefined;
	};
</script>

{#snippet field(f: OptionField)}
	<div class="f">
		{#if f.kind === 'select'}
			<Select label={f.label} hint={f.help} options={f.choices} value={String(local[f.id] ?? f.default)} onvaluechange={(v) => set(f.id, v)} />
		{:else if f.kind === 'multiselect'}
			<fieldset class="multi">
				<legend>{f.label}</legend>
				{#each f.choices as c (c.value)}
					{@const list = (local[f.id] as string[] | undefined) ?? []}
					<Checkbox
						label={c.label}
						checked={list.includes(c.value)}
						oncheckedchange={(on) => set(f.id, on ? [...list, c.value] : list.filter((x) => x !== c.value))}
					/>
				{/each}
				{#if f.help}<p class="help">{f.help}</p>{/if}
			</fieldset>
		{:else if f.kind === 'number' && f.control === 'slider'}
			<Slider
				label={f.label}
				value={Number(local[f.id] ?? f.default)}
				min={f.min}
				max={f.max}
				step={f.step ?? 1}
				unit={f.unit ? (f.unit === '%' ? '%' : ` ${f.unit}`) : ''}
				hint={f.help}
				oninput={(e: Event) => set(f.id, Number((e.currentTarget as HTMLInputElement).value))}
			/>
		{:else if f.kind === 'number'}
			<!-- A text input, not type="number": number inputs render and parse with the browser locale ("0,5"). -->
			<TextField
				label={f.unit ? `${f.label} (${f.unit})` : f.label}
				type="text"
				inputmode="decimal"
				autocomplete="off"
				spellcheck="false"
				placeholder={f.optional ? 'Original' : undefined}
				value={drafts[f.id] ?? (f.optional && local[f.id] === 0 ? '' : String(local[f.id] ?? f.default))}
				hint={f.help}
				error={errorFor(f)}
				oninput={(e: Event) => typed(f, decimal((e.currentTarget as HTMLInputElement).value))}
				onblur={() => commit(f)}
			/>
		{:else if f.kind === 'boolean'}
			<Toggle label={f.label} description={f.help} checked={Boolean(local[f.id])} onchange={(v) => set(f.id, v)} />
		{:else if f.kind === 'text'}
			<TextField
				label={f.label}
				value={drafts[f.id] ?? String(local[f.id] ?? '')}
				placeholder={f.placeholder}
				maxlength={f.maxLength}
				hint={f.help}
				error={errorFor(f)}
				oninput={(e: Event) => typed(f, (e.currentTarget as HTMLInputElement).value)}
				onblur={() => commit(f)}
			/>
		{/if}
	</div>
{/snippet}

<div class="form" role="group" aria-label={label}>
	{#if !schema.fields.length}
		<p class="help">This converter has no options.</p>
	{/if}
	<div class="grid">
		{#each basic as f (f.id)}{@render field(f)}{/each}
	</div>
	{#if advanced.length}
		<button type="button" class="more" aria-expanded={showAdvanced} aria-controls="adv-{uid}" onclick={() => (showAdvanced = !showAdvanced)}>
			<span class="chev" class:open={showAdvanced}><Icon icon={ChevronDown} size={16} /></span>
			{showAdvanced ? 'Fewer options' : `More options (${advanced.length})`}
		</button>
		<div class="grid" id="adv-{uid}" hidden={!showAdvanced}>
			{#each advanced as f (f.id)}{@render field(f)}{/each}
		</div>
	{/if}
</div>

<style>
	.form {
		display: grid;
		gap: var(--space-4);
	}
	.grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 15rem), 1fr));
		gap: var(--space-4) var(--space-5);
		align-items: start;
	}
	.grid[hidden] {
		display: none;
	}
	.multi {
		display: grid;
		gap: var(--space-2);
		margin: 0;
		padding: 0;
		border: 0;
	}
	legend {
		margin-bottom: var(--space-2);
		font-size: var(--text-sm);
		font-weight: var(--weight-semibold);
	}
	.help {
		margin: 0;
		font-size: var(--text-xs);
		color: var(--color-ink-muted);
	}
	.more {
		justify-self: start;
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
		min-height: 40px;
		padding: 0 var(--space-2);
		margin-left: calc(-1 * var(--space-2));
		border: 0;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--color-accent);
		font: inherit;
		font-size: var(--text-sm);
		font-weight: var(--weight-semibold);
		cursor: pointer;
	}
	.more:hover {
		background: var(--color-bg-2);
	}
	.chev {
		display: inline-flex;
		transition: transform var(--dur-fast) var(--ease);
	}
	.chev.open {
		transform: rotate(180deg);
	}
	@media (prefers-reduced-motion: reduce) {
		.chev {
			transition: none;
		}
	}
</style>
