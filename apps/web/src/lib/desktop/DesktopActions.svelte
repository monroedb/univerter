<!--
  Desktop app only (docs/desktop.md, "Native features"): "Save next to originals" for files opened through macOS (Dock,
  Open With, ⌘O). BatchPanel renders it among the queue's actions under `{#if __UNIVERTER_DESKTOP__}`, so the website
  build doesn't include it.
-->
<script lang="ts">
	import FolderDown from '@lucide/svelte/icons/folder-down';
	import type { QueueRow } from '@univerter/core/queue';
	import { Button } from '@univerter/ui';
	import { hasOriginal, saveNextToOriginals } from './originals';

	let { scope }: { scope: readonly QueueRow[] } = $props();
</script>

{#if scope.some(hasOriginal)}
	<Button variant="secondary" icon={FolderDown} onclick={() => saveNextToOriginals(scope)}>Save next to originals</Button>
{/if}
