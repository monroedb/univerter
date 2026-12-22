<!--
  DropZone: a tinted rounded panel (no dashed border) with an icon tile, title, helper text, "Choose files" (primary,
  multiple), "Choose folder" (webkitdirectory) and an "or paste ⌘V" hint. Drag-over deepens the tint and lifts it.
  Presentational: it only emits PickedFile[] via `onfiles` (folders are walked; relativePath is filled).
  Set `listenPaste` on the one drop zone per page that should take ⌘V / Ctrl+V file pastes.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { IconComponent, PickedFile } from '../lib/types.js';
	import Upload from '@lucide/svelte/icons/upload';
	import FolderOpen from '@lucide/svelte/icons/folder-open';
	import { dragHasFiles, filesFromClipboard, filesFromDataTransfer, filesFromInput } from '../lib/files.js';
	import { isApplePlatform } from '../lib/platform.js';
	import Button from './Button.svelte';
	import IconTile from './IconTile.svelte';
	import Kbd from './Kbd.svelte';

	interface Props {
		onfiles: (files: PickedFile[]) => void;
		title?: string;
		helper?: string;
		/** `accept` for the file input, e.g. ".pdf,application/pdf". Drops are not filtered (the queue decides). */
		accept?: string;
		icon?: IconComponent;
		folder?: boolean;
		listenPaste?: boolean;
		disabled?: boolean;
		/** Forces the drag-over look (for /design). */
		dragging?: boolean;
		compact?: boolean;
		/** Extra content under the buttons (format chips, a privacy note). */
		children?: Snippet;
	}
	let {
		onfiles,
		title = 'Drop files here',
		helper = 'Add as many files as you like, or a whole folder.',
		accept,
		icon = Upload,
		folder = true,
		listenPaste = false,
		disabled = false,
		dragging = false,
		compact = false,
		children
	}: Props = $props();

	const uid = $props.id();
	let fileInput: HTMLInputElement | undefined = $state();
	let folderInput: HTMLInputElement | undefined = $state();
	let depth = $state(0);
	let mac = $state(true);
	const over = $derived(dragging || depth > 0);

	$effect(() => {
		mac = isApplePlatform();
		if (!listenPaste || disabled) return;
		const onPaste = (e: ClipboardEvent) => {
			const t = e.target as HTMLElement | null;
			if (t?.closest('input, textarea, [contenteditable="true"]')) return;
			const files = filesFromClipboard(e);
			if (files.length) {
				e.preventDefault();
				onfiles(files);
			}
		};
		window.addEventListener('paste', onPaste);
		return () => window.removeEventListener('paste', onPaste);
	});

	function emitFromInput(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const files = filesFromInput(input);
		input.value = ''; // allow picking the same file again
		if (files.length) onfiles(files);
	}

	function onDragEnter(e: DragEvent) {
		if (disabled || !dragHasFiles(e)) return;
		e.preventDefault();
		depth++;
	}
	function onDragOver(e: DragEvent) {
		if (disabled || !dragHasFiles(e)) return;
		e.preventDefault();
		if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
	}
	function onDragLeave() {
		if (depth > 0) depth--;
	}
	function onDrop(e: DragEvent) {
		if (disabled || !dragHasFiles(e)) return;
		e.preventDefault();
		e.stopPropagation(); // the page-level DropOverlay should not add these twice
		depth = 0;
		filesFromDataTransfer(e.dataTransfer).then((files) => files.length && onfiles(files));
	}
</script>

<section
	class="dz {over ? 'over' : ''} {compact ? 'compact' : ''} {disabled ? 'disabled' : ''}"
	aria-labelledby="dz-{uid}-t"
	aria-describedby="dz-{uid}-h"
	ondragenter={onDragEnter}
	ondragover={onDragOver}
	ondragleave={onDragLeave}
	ondrop={onDrop}
>
	<IconTile {icon} size="xl" tilt={!over} class="dz-tile" />
	<h2 id="dz-{uid}-t" class="title">{over ? 'Release to add' : title}</h2>
	<p id="dz-{uid}-h" class="helper">{helper}</p>

	<div class="actions">
		<Button variant="primary" size="lg" icon={Upload} {disabled} onclick={() => fileInput?.click()}>Choose files</Button>
		{#if folder}
			<Button variant="secondary" size="lg" icon={FolderOpen} {disabled} onclick={() => folderInput?.click()}>Choose folder</Button>
		{/if}
	</div>
	<p class="paste">
		or paste <Kbd label={mac ? 'Command' : 'Control'}>{mac ? '⌘' : 'Ctrl'}</Kbd><Kbd>V</Kbd>
	</p>
	{#if children}<div class="extra">{@render children()}</div>{/if}

	<input bind:this={fileInput} type="file" multiple {accept} hidden tabindex="-1" onchange={emitFromInput} />
	{#if folder}
		<input bind:this={folderInput} type="file" webkitdirectory hidden tabindex="-1" onchange={emitFromInput} />
	{/if}
</section>

<style>
	.dz {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: var(--space-2);
		padding: var(--space-10) var(--space-6);
		background: var(--color-cat-tint);
		border: var(--border-width) solid var(--color-line-strong);
		border-radius: var(--radius-xl);
		box-shadow: var(--shadow-sm);
		text-align: center;
		transition:
			background-color var(--dur) var(--ease),
			box-shadow var(--dur) var(--ease),
			transform var(--dur) var(--ease),
			border-color var(--dur) var(--ease);
	}
	.compact {
		padding: var(--space-6) var(--space-5);
	}
	.over {
		background: var(--color-cat-tint-strong);
		border-color: var(--color-control);
		box-shadow: var(--shadow-lg);
		transform: translateY(-2px);
	}
	.dz :global(.dz-tile) {
		margin-bottom: var(--space-3);
		transition: transform var(--dur) var(--ease-out);
	}
	.over :global(.dz-tile) {
		transform: rotate(0) scale(1.06);
	}
	.title {
		font-size: var(--text-2xl);
		font-weight: var(--weight-display);
		letter-spacing: var(--tracking-heading);
	}
	.helper {
		max-width: 22.1454em; /* 34ch of Bricolage 400; em, not ch, so the width holds while the fallback font shows */
		color: var(--color-ink-muted);
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: var(--space-3);
		margin-top: var(--space-4);
	}
	.paste {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
		margin-top: var(--space-1);
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
	}
	.extra {
		margin-top: var(--space-3);
	}
	.disabled {
		opacity: 0.6;
	}
	@media (max-width: 40rem) {
		.dz { padding: var(--space-8) var(--space-4); }
		.actions { flex-direction: column; align-self: stretch; }
		.actions :global(.btn) { width: 100%; }
	}
	@media (prefers-reduced-motion: reduce) {
		.over, .over :global(.dz-tile) { transform: none; }
	}
</style>
