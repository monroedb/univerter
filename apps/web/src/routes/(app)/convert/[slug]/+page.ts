import { error } from '@sveltejs/kit';
import { registry } from '#lib/registry.js';
import type { EntryGenerator, PageLoad } from './$types';

// One prerendered page per registry route (docs/DECISIONS.md D2).
export const entries: EntryGenerator = () => registry.routes().map((r) => ({ slug: r.slug }));

export const load: PageLoad = ({ params }) => {
	const route = registry.route(params.slug);
	if (!route) error(404, 'Not found');
	return { route };
};
