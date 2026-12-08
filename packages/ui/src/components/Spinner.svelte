<!-- Spinner: decorative rotating ring. Announce the busy state on the owning control (aria-busy) instead. -->
<script lang="ts">
	let { size = 16 }: { size?: number } = $props();
</script>

<span class="spinner" style:--size="{size}px" aria-hidden="true"></span>

<style>
	.spinner {
		display: inline-block;
		flex: none;
		width: var(--size);
		height: var(--size);
		border-radius: 50%;
		border: 2px solid currentColor;
		border-right-color: transparent;
		animation: spin 0.8s linear infinite;
	}
	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		/* Still shows "busy" without spinning: a dashed ring. */
		.spinner {
			animation: none;
			border-style: dotted;
			border-right-color: currentColor;
		}
	}
</style>
