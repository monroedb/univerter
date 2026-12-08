<!-- Toast: one notification. Auto-dismiss timer pauses while hovered or focused. Rendered by <Toaster />. -->
<script lang="ts">
	import CircleCheck from '@lucide/svelte/icons/circle-check';
	import CircleAlert from '@lucide/svelte/icons/circle-alert';
	import Info from '@lucide/svelte/icons/info';
	import X from '@lucide/svelte/icons/x';
	import { toaster, type ToastItem } from '../toast.svelte.js';
	import Icon from './Icon.svelte';
	import IconButton from './IconButton.svelte';

	let { toast }: { toast: ToastItem } = $props();
	const icons = { success: CircleCheck, error: CircleAlert, info: Info };
	const names = { success: 'Success', error: 'Error', info: 'Info' };

	let remaining = 0;
	let started = 0;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let hovering = false;
	let focused = false;

	function start() {
		if (!toast.duration || timer) return;
		started = Date.now();
		timer = setTimeout(() => toaster.dismiss(toast.id), remaining);
	}
	function pause() {
		if (!timer) return;
		clearTimeout(timer);
		timer = undefined;
		remaining -= Date.now() - started;
	}
	function sync() {
		if (hovering || focused) pause();
		else start();
	}

	$effect(() => {
		remaining = toast.duration;
		start();
		return () => {
			clearTimeout(timer);
			timer = undefined;
		};
	});
</script>

<div
	class="toast toast-{toast.variant}"
	role="group"
	aria-label={names[toast.variant]}
	onpointerenter={() => ((hovering = true), sync())}
	onpointerleave={() => ((hovering = false), sync())}
	onfocusin={() => ((focused = true), sync())}
	onfocusout={() => ((focused = false), sync())}
>
	<span class="ico"><Icon icon={icons[toast.variant]} size={20} /></span>
	<div class="txt">
		{#if toast.title}<p class="title">{toast.title}</p>{/if}
		<p class="msg">{toast.message}</p>
	</div>
	<IconButton icon={X} label="Dismiss notification" size="sm" onclick={() => toaster.dismiss(toast.id)} />
</div>

<style>
	.toast {
		display: flex;
		align-items: flex-start;
		gap: var(--space-3);
		width: min(100%, 24rem);
		padding: var(--space-3) var(--space-2) var(--space-3) var(--space-4);
		background: var(--color-surface);
		color: var(--color-ink);
		border: var(--border);
		border-left: 4px solid var(--tone);
		border-radius: var(--radius);
		box-shadow: var(--shadow-lg);
		pointer-events: auto;
		animation: enter var(--dur-slow) var(--ease-out);
	}
	.toast-info { --tone: var(--color-accent); }
	.toast-success { --tone: var(--color-success); }
	.toast-error { --tone: var(--color-danger); }
	.ico {
		display: grid;
		padding-top: 2px;
		color: var(--tone);
	}
	.txt {
		flex: 1;
		min-width: 0;
		padding-top: 3px;
		overflow-wrap: anywhere;
	}
	.title {
		font-weight: var(--weight-bold);
	}
	.msg {
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
	}
	.title + .msg {
		margin-top: 1px;
	}
	.txt > .msg:only-child {
		color: var(--color-ink);
		font-weight: var(--weight-medium);
	}
	@keyframes enter {
		from { opacity: 0; transform: translateY(10px) scale(0.98); }
	}
</style>
