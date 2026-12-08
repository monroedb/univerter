<!--
  Modal: native <dialog> opened with showModal() (the browser makes the page inert and Esc
  closes; Tab wraps inside the dialog). Focus moves to the first focusable element in the body (or `initialFocus`) and returns to the opener on
  close. Backdrop click closes unless `dismissible={false}`. Title/description wired via aria-labelledby/-describedby.
-->
<script lang="ts">
	import { wrapTab } from '../lib/focus.js';
	import type { Snippet } from 'svelte';
	import X from '@lucide/svelte/icons/x';
	import IconButton from './IconButton.svelte';

	interface Props {
		open?: boolean;
		title: string;
		description?: string;
		size?: 'sm' | 'md' | 'lg';
		dismissible?: boolean;
		/** CSS selector inside the dialog to focus first. */
		initialFocus?: string;
		onclose?: () => void;
		children?: Snippet;
		footer?: Snippet;
	}
	let {
		open = $bindable(false),
		title,
		description,
		size = 'md',
		dismissible = true,
		initialFocus,
		onclose,
		children,
		footer
	}: Props = $props();

	const uid = $props.id();
	let dialog: HTMLDialogElement | undefined = $state();
	let opener: HTMLElement | null = null;

	$effect(() => {
		if (!dialog) return;
		if (open && !dialog.open) {
			opener = document.activeElement as HTMLElement | null;
			dialog.showModal();
			const target =
				(initialFocus && dialog.querySelector<HTMLElement>(initialFocus)) ||
				dialog.querySelector<HTMLElement>('.body [autofocus], .body :is(input, select, textarea, button, a[href])') ||
				dialog.querySelector<HTMLElement>('.foot :is(button, a[href])');
			target?.focus();
		} else if (!open && dialog.open) {
			dialog.close();
		}
	});

	function handleClose() {
		open = false;
		onclose?.();
		const el = opener;
		opener = null;
		if (el?.isConnected) el.focus();
	}

	function handleCancel(e: Event) {
		if (!dismissible) e.preventDefault();
	}

	function backdropClick(e: MouseEvent) {
		// Clicks on the padding box outside .panel land on the <dialog> itself = the backdrop area.
		if (dismissible && e.target === dialog) open = false;
	}
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions (Esc is native) -->
<dialog
	bind:this={dialog}
	class="modal modal-{size}"
	aria-labelledby="m-{uid}-t"
	aria-describedby={description ? `m-${uid}-d` : undefined}
	onclose={handleClose}
	oncancel={handleCancel}
	onclick={backdropClick}
	onkeydown={(e) => dialog && wrapTab(e, dialog)}
>
	<div class="panel">
		<header class="head">
			<div class="titles">
				<h2 id="m-{uid}-t" class="title">{title}</h2>
				{#if description}<p id="m-{uid}-d" class="desc">{description}</p>{/if}
			</div>
			{#if dismissible}<IconButton icon={X} label="Close" onclick={() => (open = false)} />{/if}
		</header>
		{#if children}<div class="body">{@render children()}</div>{/if}
		{#if footer}<footer class="foot">{@render footer()}</footer>{/if}
	</div>
</dialog>

<style>
	.modal {
		width: min(100% - 2 * var(--space-4), var(--modal-w));
		max-height: min(100% - 2 * var(--space-6), 46rem);
		margin: auto;
		padding: 0;
		border: 0;
		background: transparent;
		color: var(--color-ink);
		overflow: visible;
	}
	.modal-sm { --modal-w: 26rem; }
	.modal-md { --modal-w: 34rem; }
	.modal-lg { --modal-w: 46rem; }
	.modal::backdrop {
		background: rgb(30 27 22 / 0.32);
		background: var(--color-overlay);
	}
	.modal[open] .panel {
		animation: rise var(--dur-slow) var(--ease-out);
	}
	.modal[open]::backdrop {
		animation: fade var(--dur-slow) var(--ease-out);
	}
	.panel {
		display: flex;
		flex-direction: column;
		max-height: inherit;
		overflow: auto;
		background: var(--color-surface);
		border: var(--border);
		border-radius: var(--radius-lg);
		box-shadow: var(--shadow-xl);
	}
	.head {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: var(--space-4);
		padding: var(--space-5) var(--space-5) var(--space-3) var(--space-6);
	}
	.titles {
		display: grid;
		gap: var(--space-1);
		padding-top: var(--space-1);
	}
	.title {
		font-size: var(--text-xl);
		font-weight: var(--weight-display);
		letter-spacing: var(--tracking-heading);
	}
	.desc {
		color: var(--color-ink-muted);
		font-size: var(--text-sm);
	}
	.body {
		padding: var(--space-2) var(--space-6) var(--space-5);
	}
	.foot {
		display: flex;
		flex-wrap: wrap;
		justify-content: flex-end;
		gap: var(--space-3);
		padding: var(--space-4) var(--space-6);
		border-top: var(--border);
		background: var(--color-bg);
		border-radius: 0 0 var(--radius-lg) var(--radius-lg);
	}
	@keyframes rise {
		from { opacity: 0; transform: translateY(8px) scale(0.98); }
	}
	@keyframes fade {
		from { opacity: 0; }
	}
	@media (max-width: 40rem) {
		.foot { flex-direction: column-reverse; align-items: stretch; }
	}
</style>
