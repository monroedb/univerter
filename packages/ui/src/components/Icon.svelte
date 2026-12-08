<!--
  Icon: consistent size and stroke for lucide icons. Decorative by default (lucide adds aria-hidden when no label).
  Pass `label` for a meaningful standalone icon: it becomes role="img" with that name.
  <Icon icon={Lock} />  <Icon icon={CircleAlert} label="Error" size={20} />
-->
<script lang="ts">
	import type { IconComponent } from '../lib/types.js';

	interface Props {
		icon: IconComponent;
		/** Pixel size; default 18. */
		size?: number;
		strokeWidth?: number;
		label?: string;
		class?: string;
	}
	let { icon: Glyph, size = 18, strokeWidth = 2, label, class: className }: Props = $props();
</script>

{#if label}
	<Glyph {size} {strokeWidth} class={className} role="img" aria-label={label} />
{:else}
	<Glyph {size} {strokeWidth} class={className} aria-hidden="true" focusable="false" />
{/if}
