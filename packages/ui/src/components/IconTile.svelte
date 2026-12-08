<!-- IconTile: a rounded square in the category pastel holding an icon. Decorative. -->
<script lang="ts">
	import type { Category } from '@univerter/core';
	import type { IconComponent } from '../lib/types.js';
	import Icon from './Icon.svelte';
	interface Props {
		icon: IconComponent;
		cat?: Category;
		size?: 'sm' | 'md' | 'lg' | 'xl';
		tilt?: boolean;
		class?: string;
	}
	let { icon, cat, size = 'md', tilt = false, class: className = '' }: Props = $props();
	const iconPx = $derived({ sm: 14, md: 18, lg: 24, xl: 34 }[size]);
</script>

<span class="tile tile-{size} {tilt ? 'tilt' : ''} {className}" data-cat={cat} aria-hidden="true">
	<Icon {icon} size={iconPx} />
</span>

<style>
	.tile {
		display: inline-grid;
		place-items: center;
		flex: none;
		background: var(--color-cat);
		color: var(--color-on-cat);
		border: var(--border-width) solid rgb(0 0 0 / 0.08);
		border-radius: var(--radius-sm);
		box-shadow: inset 0 -2px 0 rgb(0 0 0 / 0.06);
		transition: transform var(--dur) var(--ease-out);
	}
	.tile-sm { width: 24px; height: 24px; border-radius: 6px; }
	.tile-md { width: 32px; height: 32px; }
	.tile-lg { width: 44px; height: 44px; border-radius: var(--radius); }
	.tile-xl { width: 72px; height: 72px; border-radius: var(--radius-lg); box-shadow: var(--shadow-sm), inset 0 -3px 0 rgb(0 0 0 / 0.06); }
	.tilt { transform: rotate(-4deg); }
</style>
