<!--
  Toaster: render once near the app root. Two always-present live regions: polite for info/success, assertive for
  errors (so they are announced even though the toasts are inserted later). At most 3 visible; the rest queue.
-->
<script lang="ts">
	import { toaster, MAX_VISIBLE_TOASTS } from '../toast.svelte.js';
	import Toast from './Toast.svelte';

	const visible = $derived(toaster.items.slice(0, MAX_VISIBLE_TOASTS));
	const errors = $derived(visible.filter((t) => t.variant === 'error'));
	const others = $derived(visible.filter((t) => t.variant !== 'error'));
</script>

<section class="toaster" aria-label="Notifications">
	<div class="stack" role="alert" aria-live="assertive" aria-atomic="false">
		{#each errors as t (t.id)}<Toast toast={t} />{/each}
	</div>
	<div class="stack" role="status" aria-live="polite" aria-atomic="false">
		{#each others as t (t.id)}<Toast toast={t} />{/each}
	</div>
</section>

<style>
	.toaster {
		position: fixed;
		right: var(--space-4);
		bottom: var(--space-4);
		z-index: var(--z-toast);
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		gap: var(--space-2);
		width: min(100% - 2 * var(--space-4), 24rem);
		pointer-events: none;
	}
	.stack {
		display: contents;
	}
	@media (max-width: 47.99rem) {
		/* Phones: a compact stack under the top bar, so toasts never cover queue rows' actions or the bottom tab bar. */
		.toaster {
			top: calc(var(--layout-header) + var(--space-2));
			bottom: auto;
			left: var(--space-3);
			right: var(--space-3);
			width: auto;
			gap: var(--space-1);
		}
		.toaster :global(.toast) { width: 100%; padding-block: var(--space-1); box-shadow: var(--shadow-md); }
	}
</style>
