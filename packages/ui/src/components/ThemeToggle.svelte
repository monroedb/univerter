<!--
  ThemeToggle: System / Light / Dark as a radio group (native radios, so arrow keys work). Writes
  localStorage['univerter:theme'] and <html data-theme>; "System" removes both. Follows changes made by another toggle
  on the page or in another tab. Compact = icons only (labels stay
  accessible).
-->
<script lang="ts">
	import Monitor from '@lucide/svelte/icons/monitor';
	import Sun from '@lucide/svelte/icons/sun';
	import Moon from '@lucide/svelte/icons/moon';
	import { getThemePreference, setThemePreference, THEME_CHANGE_EVENT, watchThemePreference, type ThemePreference } from '../lib/theme.js';
	import Icon from './Icon.svelte';

	interface Props {
		compact?: boolean;
		value?: ThemePreference;
		onchange?: (value: ThemePreference) => void;
	}
	let { compact = true, value = $bindable('system'), onchange }: Props = $props();
	const uid = $props.id();
	const options = [
		{ value: 'system', label: 'System', icon: Monitor },
		{ value: 'light', label: 'Light', icon: Sun },
		{ value: 'dark', label: 'Dark', icon: Moon }
	] as const;

	$effect(() => {
		value = getThemePreference();
		// another toggle on this page (the top bar's and Settings') or another tab
		const onChange = (e: Event) => (value = (e as CustomEvent<ThemePreference>).detail);
		window.addEventListener(THEME_CHANGE_EVENT, onChange);
		const stop = watchThemePreference((pref) => (value = pref));
		return () => {
			window.removeEventListener(THEME_CHANGE_EVENT, onChange);
			stop();
		};
	});

	function pick(v: ThemePreference) {
		value = v;
		setThemePreference(v);
		onchange?.(v);
	}
</script>

<div class="tt {compact ? 'compact' : ''}" role="radiogroup" aria-label="Colour theme">
	{#each options as o (o.value)}
		<label class="opt" title={compact ? o.label : undefined}>
			<input
				type="radio"
				name="theme-{uid}"
				value={o.value}
				checked={value === o.value}
				onchange={() => pick(o.value)}
			/>
			<Icon icon={o.icon} size={16} />
			<span class={compact ? 'u-sr-only' : ''}>{o.label}</span>
		</label>
	{/each}
</div>

<style>
	.tt {
		display: inline-flex;
		padding: 3px;
		gap: 2px;
		border: var(--border-width) solid var(--color-line-strong);
		border-radius: var(--radius-pill);
		background: var(--color-bg-2);
	}
	.opt {
		position: relative;
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
		height: 30px;
		padding: 0 var(--space-3);
		border-radius: var(--radius-pill);
		color: var(--color-ink-muted);
		font-size: var(--text-sm);
		font-weight: var(--weight-semibold);
		cursor: pointer;
		transition: background-color var(--dur-fast) var(--ease), color var(--dur-fast) var(--ease);
	}
	.compact .opt {
		width: 34px;
		padding: 0;
		justify-content: center;
	}
	@media (pointer: coarse) {
		.opt { height: 40px; }
		.compact .opt { width: 40px; }
	}
	.opt input {
		position: absolute;
		inset: 0;
		margin: 0;
		opacity: 0;
		cursor: pointer;
	}
	.opt:hover {
		color: var(--color-ink);
	}
	.opt:has(input:checked) {
		background: var(--color-surface);
		color: var(--color-ink);
		box-shadow: var(--shadow-sm), inset 0 0 0 1px var(--color-line-strong);
	}
	.opt:has(input:focus-visible) {
		outline: var(--focus-ring-width) solid var(--color-focus);
		outline-offset: 1px;
	}
</style>
