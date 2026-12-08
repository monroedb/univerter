<!--
  ProgressBar: rounded pill. `value` 0..1 is determinate; omit it (or pass null) for indeterminate.
  While `working` (default: true until value reaches 1) the fill shows soft moving diagonal stripes; they stop under
  prefers-reduced-motion. role="progressbar" with aria-valuenow (percent) and an accessible label.
-->
<script lang="ts">
	interface Props {
		value?: number | null;
		label: string;
		/** Show the visible label + percentage above the bar. */
		showLabel?: boolean;
		working?: boolean;
		size?: 'sm' | 'md';
		tone?: 'ink' | 'cat' | 'success' | 'danger';
	}
	let { value = null, label, showLabel = false, working, size = 'md', tone = 'ink' }: Props = $props();
	const determinate = $derived(typeof value === 'number' && Number.isFinite(value));
	const pct = $derived(determinate ? Math.round(Math.min(1, Math.max(0, value as number)) * 100) : 0);
	const active = $derived(working ?? (!determinate || pct < 100));
</script>

<div class="pb pb-{size}">
	{#if showLabel}
		<div class="head" aria-hidden="true">
			<span>{label}</span>
			<span class="num">{determinate ? `${pct}%` : 'Working…'}</span>
		</div>
	{/if}
	<div
		class="track"
		role="progressbar"
		aria-label={label}
		aria-valuemin={determinate ? 0 : undefined}
		aria-valuemax={determinate ? 100 : undefined}
		aria-valuenow={determinate ? pct : undefined}
		aria-valuetext={determinate ? `${pct}%` : 'Working'}
	>
		<div
			class="fill tone-{tone} {active ? 'striped' : ''} {determinate ? '' : 'indeterminate'}"
			style:width={determinate ? `${pct}%` : undefined}
		></div>
	</div>
</div>

<style>
	.pb {
		display: grid;
		gap: var(--space-1);
		min-width: 0;
	}
	.head {
		display: flex;
		justify-content: space-between;
		font-size: var(--text-sm);
		font-weight: var(--weight-semibold);
	}
	.num {
		font-family: var(--font-mono);
		font-weight: var(--weight-medium);
	}
	.track {
		position: relative;
		height: 12px;
		overflow: hidden;
		border-radius: var(--radius-pill);
		background: var(--color-bg-2);
		border: var(--border-control);
	}
	.pb-sm .track {
		height: 8px;
	}
	.fill {
		height: 100%;
		border-radius: inherit;
		background-color: var(--color-ink);
		transition: width var(--dur) var(--ease);
	}
	.tone-cat { background-color: var(--color-cat); }
	.tone-success { background-color: var(--color-success); }
	.tone-danger { background-color: var(--color-danger); }
	.tone-cat.fill { box-shadow: inset 0 0 0 1px rgb(0 0 0 / 0.12); }
	.striped {
		background-image: repeating-linear-gradient(
			-45deg,
			color-mix(in srgb, var(--color-bg) 24%, transparent) 0 6px,
			transparent 6px 12px
		);
		background-size: 17px 17px;
		animation: stripes 0.9s linear infinite;
	}
	.indeterminate {
		position: absolute;
		inset: 0 auto 0 0;
		width: 40%;
		animation:
			stripes 0.9s linear infinite,
			slide 1.4s var(--ease) infinite;
	}
	@keyframes stripes {
		to { background-position: 17px 0; }
	}
	@keyframes slide {
		from { transform: translateX(-100%); }
		to { transform: translateX(250%); }
	}
	@media (prefers-reduced-motion: reduce) {
		.striped { animation: none; }
		/* indeterminate without motion: a full, static striped bar */
		.indeterminate { width: 100%; animation: none; transform: none; opacity: 0.55; }
	}
</style>
