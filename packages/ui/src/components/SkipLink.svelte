<!-- SkipLink: first focusable element on every page; visible only when focused. -->
<script lang="ts">
	let { href = '#main', label = 'Skip to content' }: { href?: string; label?: string } = $props();
</script>

<a class="skip" {href}>{label}</a>

<style>
	.skip {
		position: fixed;
		top: var(--space-3);
		left: var(--space-3);
		z-index: var(--z-toast);
		padding: var(--space-2) var(--space-4);
		background: var(--color-ink);
		color: var(--color-bg);
		border-radius: var(--radius);
		box-shadow: var(--shadow-press);
		font-weight: var(--weight-bold);
		text-decoration: none;
		transform: translateY(calc(-100% - var(--space-6)));
		transition: transform var(--dur-fast) var(--ease);
	}
	.skip:focus,
	.skip:focus-visible {
		transform: none;
	}
</style>
