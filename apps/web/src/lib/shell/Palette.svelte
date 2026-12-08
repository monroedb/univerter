<!--
  The ⌘K / Ctrl+K command palette, loaded on first use (or when the browser is idle) together with its search
  index. Choosing a converter navigates to its tool page and records it as recent.
-->
<script lang="ts">
	import { goto } from '$app/navigation';
	import CommandPalette from '@univerter/ui/components/CommandPalette.svelte';
	import { fuzzyFilter, type PaletteItem } from '@univerter/ui';
	import { loadRecent, pushRecent } from '../recent';
	import { GROUPS, filterItems, searchItems, type SearchItem } from '../search/items';

	let { open = $bindable(false) }: { open?: boolean } = $props();

	let recent = $state<string[]>([]);
	$effect(() => {
		if (open) recent = loadRecent();
	});
	const items = $derived(searchItems(recent));

	function onselect(item: PaletteItem) {
		const it = item as SearchItem;
		if (it.slug) pushRecent(it.slug);
		void goto(it.href);
	}
</script>

<CommandPalette
	bind:open
	{items}
	groups={GROUPS}
	hotkey={false}
	filter={(list, q) => filterItems(list as SearchItem[], q, fuzzyFilter)}
	{onselect}
	placeholder="Search converters, e.g. “heic jpg”…"
	label="Search converters"
	footerNote="Runs on this device"
/>
