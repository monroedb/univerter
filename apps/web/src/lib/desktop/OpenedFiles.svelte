<!--
  Desktop app only: while a batch panel is on the page, files opened through macOS (Dock, Open With, ⌘O) join its
  queue like a drop. Renders nothing. BatchPanel mounts it under `{#if __UNIVERTER_DESKTOP__}` next to its drop zone
  (not inside the queue, which only exists once it has rows).
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import type { PickedFile } from '@univerter/ui';
	import { attachOpenedFiles } from './originals';

	let { onfiles }: { onfiles: (files: PickedFile[]) => void } = $props();

	onMount(() => attachOpenedFiles((files) => onfiles(files)));
</script>
