<!--
  DropOverlay: mount once per page. While files are dragged anywhere over the window it shows a full-page tinted
  overlay saying "Drop to add N files" (N when the browser reports it), announced politely. Dropping anywhere emits
  PickedFile[] via `onfiles` (folders walked). Esc or leaving the window hides it. Drops on a DropZone are handled
  by the DropZone (it stops propagation). Use `preview` to show it statically on /design.
-->
<script lang="ts">
	import type { PickedFile } from '../lib/types.js';
	import FilePlus from '@lucide/svelte/icons/file-plus';
	import { dragHasFiles, filesFromDataTransfer } from '../lib/files.js';
	import IconTile from './IconTile.svelte';

	interface Props {
		onfiles: (files: PickedFile[]) => void;
		enabled?: boolean;
		/** Render statically with this count (design page). */
		preview?: number | null;
		/** Contain it in the parent instead of the viewport (design page). */
		contained?: boolean;
	}
	let { onfiles, enabled = true, preview = null, contained = false }: Props = $props();

	let depth = $state(0);
	let count = $state(0);
	const shown = $derived(preview !== null || depth > 0);
	const n = $derived(preview ?? count);
	const message = $derived(n > 0 ? `Drop to add ${n} file${n === 1 ? '' : 's'}` : 'Drop to add files');

	$effect(() => {
		if (!enabled || preview !== null) return;
		const enter = (e: DragEvent) => {
			if (!dragHasFiles(e)) return;
			e.preventDefault();
			depth++;
			count = e.dataTransfer?.items?.length ?? 0;
		};
		const over = (e: DragEvent) => {
			if (!dragHasFiles(e)) return;
			e.preventDefault();
			if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
		};
		const leave = () => {
			if (depth > 0) depth--;
		};
		// Capture runs first, even when a DropZone stops propagation, so the overlay always hides on drop.
		let active = false;
		const capture = () => {
			active = depth > 0;
			depth = 0;
		};
		const drop = (e: DragEvent) => {
			if (!dragHasFiles(e)) return;
			e.preventDefault(); // never let the browser open a dropped file in place of the app
			if (!active) return;
			active = false;
			filesFromDataTransfer(e.dataTransfer).then((files) => files.length && onfiles(files));
		};
		const key = (e: KeyboardEvent) => {
			if (e.key === 'Escape') depth = 0;
		};
		window.addEventListener('dragenter', enter);
		window.addEventListener('dragover', over);
		window.addEventListener('dragleave', leave);
		window.addEventListener('drop', drop);
		window.addEventListener('drop', capture, true);
		window.addEventListener('keydown', key);
		return () => {
			window.removeEventListener('dragenter', enter);
			window.removeEventListener('dragover', over);
			window.removeEventListener('dragleave', leave);
			window.removeEventListener('drop', drop);
			window.removeEventListener('drop', capture, true);
			window.removeEventListener('keydown', key);
		};
	});
</script>

<div class="live u-sr-only" role="status">{shown && preview === null ? message : ''}</div>
{#if shown}
	<div class="overlay {contained ? 'contained' : ''}" aria-hidden="true">
		<div class="card">
			<IconTile icon={FilePlus} size="xl" />
			<p class="msg">{message}</p>
			<p class="sub">Folders work too. Nothing is uploaded.</p>
		</div>
	</div>
{/if}

<style>
	.overlay {
		position: fixed;
		inset: 0;
		z-index: var(--z-overlay);
		display: grid;
		place-items: center;
		padding: var(--space-6);
		background: var(--color-overlay);
		pointer-events: none;
		animation: fade var(--dur) var(--ease-out);
	}
	.contained {
		position: absolute;
		border-radius: inherit;
		z-index: 1;
	}
	.card {
		display: grid;
		justify-items: center;
		gap: var(--space-2);
		width: min(100%, 30rem);
		padding: var(--space-10) var(--space-8);
		background: var(--color-cat-tint-strong);
		border: 2px solid var(--color-control);
		border-radius: var(--radius-xl);
		box-shadow: var(--shadow-xl);
		text-align: center;
		animation: rise var(--dur-slow) var(--ease-out);
	}
	.msg {
		margin-top: var(--space-3);
		font-family: var(--font-display);
		font-size: var(--text-2xl);
		font-weight: var(--weight-display);
		letter-spacing: var(--tracking-heading);
		line-height: var(--leading-tight);
	}
	.sub {
		color: var(--color-ink-muted);
	}
	@keyframes fade {
		from { opacity: 0; }
	}
	@keyframes rise {
		from { transform: scale(0.96); }
	}
</style>
