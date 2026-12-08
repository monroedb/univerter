/**
 * The command palette's search index: every converter route, category and page as a PaletteItem. Loaded with the
 * palette (dynamic import on first ⌘K or when the browser is idle), so it never weighs on the initial shell.
 */
import { CATEGORIES, FORMATS, extensionFor, type RouteEntry } from '@univerter/core';
import type { PaletteItem } from '@univerter/ui';
import House from '@lucide/svelte/icons/house';
import ShieldCheck from '@lucide/svelte/icons/shield-check';
import { CATEGORY_ICONS, categoryHref, toolHref } from '../catalog';
import { registry } from '../registry';

export interface SearchItem extends PaletteItem {
	href: string;
	/** Route slug for converter items (recorded as "recent" when chosen). */
	slug?: string;
}

export const GROUPS = ['Recent', 'Converters', 'Categories', 'Pages'] as const;

function routeItem(r: RouteEntry, group: string, prefix: string): SearchItem {
	const spec = registry.get(r.converterId)!;
	const [a, b] = [extensionFor(r.from), extensionFor(r.to)];
	const fromInfo = FORMATS[r.from];
	const toInfo = FORMATS[r.to];
	const keywords = new Set<string>([
		`${a} ${b}`,
		`${a} to ${b}`,
		`${a} → ${b}`,
		...fromInfo.extensions.flatMap((x) => toInfo.extensions.map((y) => `${x} ${y}`)),
		`${fromInfo.label} ${toInfo.label}`,
		`convert ${fromInfo.label} to ${toInfo.label}`,
		spec.label,
		...(spec.keywords ?? []).map((k) => `${k} ${b}`)
	]);
	return {
		id: `${prefix}${r.slug}`,
		label: r.title,
		group,
		description: spec.description,
		keywords: [...keywords],
		cat: r.category,
		icon: CATEGORY_ICONS[r.category],
		meta: `${a.toUpperCase()} → ${b.toUpperCase()}`,
		href: toolHref(r.slug),
		slug: r.slug
	};
}

let base: SearchItem[] | undefined;

/** Static part of the index (built once). */
function baseItems(): SearchItem[] {
	if (base) return base;
	base = [
		...registry.routes().map((r) => routeItem(r, 'Converters', 'route:')),
		...CATEGORIES.map((c) => ({
			id: `cat:${c.id}`,
			label: c.label,
			group: 'Categories',
			description: c.description,
			keywords: [`${c.label} converters`, ...registry.byCategory(c.id).flatMap((s) => [...s.from, s.to])],
			cat: c.id,
			icon: CATEGORY_ICONS[c.id],
			href: categoryHref(c.id)
		})),
		{ id: 'page:home', label: 'Batch converter', group: 'Pages', description: 'Convert many files at once.', keywords: ['home', 'batch', 'queue'], icon: House, href: '/' },
		{ id: 'page:privacy', label: 'Privacy', group: 'Pages', description: 'What runs where, and what is stored.', keywords: ['offline', 'upload', 'data', 'storage'], icon: ShieldCheck, href: '/privacy/' }
	];
	return base;
}

/** The full index, with recently used converters first (by route slug, most recent first). */
export function searchItems(recent: readonly string[]): SearchItem[] {
	const recentItems = recent
		.map((s) => registry.route(s))
		.filter((r): r is RouteEntry => !!r)
		.map((r) => routeItem(r, 'Recent', 'recent:'));
	return [...recentItems, ...baseItems()];
}

/**
 * Filter for the palette: with a query, recents are dropped (their converters still match in "Converters"), and
 * every word of the query must match the item somewhere, so "heic jpg" finds "HEIC to JPG" first.
 */
export function filterItems(items: readonly SearchItem[], query: string, fuzzy: (items: readonly SearchItem[], q: string) => SearchItem[]): SearchItem[] {
	if (!query.trim()) return items.slice();
	const words = query.toLowerCase().split(/\s+/).filter(Boolean);
	const pool = items.filter((it) => {
		if (it.group === 'Recent') return false;
		const hay = `${it.label} ${(it.keywords ?? []).join(' ')} ${it.meta ?? ''}`.toLowerCase();
		return words.every((w) => hay.includes(w));
	});
	const ranked = fuzzy(pool, query);
	// Keep anything the fuzzy scorer dropped (word matches spread across keywords) at the end.
	return [...ranked, ...pool.filter((p) => !ranked.includes(p))];
}
