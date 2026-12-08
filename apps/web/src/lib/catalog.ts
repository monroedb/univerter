/**
 * Views over the registry for navigation, category pages, tool pages and the sitemap. Everything is derived from
 * `registry` and `CATEGORIES`, so adding a converter spec adds its pages, cards and links.
 */
import { CATEGORIES, FORMATS, extensionFor, type AnyConverterSpec, type Category, type CategoryInfo, type FormatId, type RouteEntry } from '@univerter/core';
import FileText from '@lucide/svelte/icons/file-text';
import ImageIcon from '@lucide/svelte/icons/image';
import AudioLines from '@lucide/svelte/icons/audio-lines';
import Video from '@lucide/svelte/icons/video';
import Database from '@lucide/svelte/icons/database';
import type { IconComponent } from '@univerter/ui';
import { registry } from './registry';

export const CATEGORY_ICONS: Readonly<Record<Category, IconComponent>> = {
	documents: FileText,
	images: ImageIcon,
	audio: AudioLines,
	video: Video,
	data: Database
};

export const categoryHref = (c: Category) => `/${c}/`;
export const toolHref = (slug: string) => `/convert/${slug}/`;

export function categoryInfo(c: Category): CategoryInfo {
	return CATEGORIES.find((x) => x.id === c)!;
}

/** "HEIC", "JPG": the short label used on chips. */
export const chip = (f: FormatId) => extensionFor(f).toUpperCase();

/** Routes of one converter, in the order of its `from` list. */
export function routesOf(spec: AnyConverterSpec): RouteEntry[] {
	return registry.routes().filter((r) => r.converterId === spec.id);
}

/** Converters of a category, featured first (stable). */
export function convertersIn(c: Category): AnyConverterSpec[] {
	const list = [...registry.byCategory(c)];
	return [...list.filter((s) => s.featured), ...list.filter((s) => !s.featured)];
}

/** Every route of a category, featured converters first, then by title. */
export function routesIn(c: Category): RouteEntry[] {
	const order = new Map(convertersIn(c).map((s, i) => [s.id, i]));
	return registry
		.routes()
		.filter((r) => r.category === c)
		.sort((a, b) => order.get(a.converterId)! - order.get(b.converterId)! || a.title.localeCompare(b.title));
}

/**
 * Popular conversions for the home page: hand-picked pairs people search for most, kept only if the registry
 * serves them, topped up with each featured converter's first route.
 */
const POPULAR = ['heic-to-jpg', 'pdf-to-markdown', 'png-to-webp', 'mov-to-mp4', 'webp-to-png', 'csv-to-json', 'wav-to-mp3', 'mp4-to-gif', 'jpg-to-avif', 'xlsx-to-csv', 'mp4-to-mp3', 'svg-to-png'];
export function popularRoutes(limit = 12): RouteEntry[] {
	const out = POPULAR.map((s) => registry.route(s)).filter((r): r is RouteEntry => !!r);
	for (const s of registry.all().filter((x) => x.featured)) {
		const first = routesOf(s)[0];
		if (first && !out.includes(first)) out.push(first);
	}
	return out.slice(0, limit);
}

/** The page a converter's card links to: its most popular route, else its first. */
export function primaryRoute(spec: AnyConverterSpec): RouteEntry | undefined {
	const routes = routesOf(spec);
	return routes.find((r) => POPULAR.includes(r.slug)) ?? routes[0];
}

/** Related conversions: the same input to other formats, then other inputs to the same format. */
export function relatedRoutes(route: RouteEntry, limit = 8): RouteEntry[] {
	const all = registry.routes().filter((r) => r.slug !== route.slug);
	const sameFrom = all.filter((r) => r.from === route.from);
	const sameTo = all.filter((r) => r.to === route.to && r.from !== route.from);
	const reverse = all.filter((r) => r.from === route.to && r.to === route.from);
	return [...new Set([...reverse, ...sameFrom, ...sameTo])].slice(0, limit);
}

/** One-line description for a route page: the converter's sentence, with the pair spelled out first. */
export function routeDescription(route: RouteEntry, spec: AnyConverterSpec): string {
	return `Convert ${FORMATS[route.from].label} to ${FORMATS[route.to].label} in your browser, free and private. ${spec.description}`;
}
