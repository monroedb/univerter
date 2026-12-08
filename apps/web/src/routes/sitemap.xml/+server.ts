// /sitemap.xml, prerendered: home, the category pages, /privacy/, /download/ and every tool page. /design stays out (noindex).
import { CATEGORIES } from '@univerter/core';
import { categoryHref, toolHref } from '#lib/catalog.js';
import { registry } from '#lib/registry.js';
import { absolute } from '#lib/site.js';
import type { RequestHandler } from './$types';

export const prerender = true;
export const trailingSlash = 'never';

export const GET: RequestHandler = () => {
	const paths = ['/', ...CATEGORIES.map((c) => categoryHref(c.id)), ...registry.routes().map((r) => toolHref(r.slug)), '/privacy/', '/download/'];
	const body =
		'<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
		paths.map((p) => `  <url><loc>${absolute(p)}</loc></url>`).join('\n') +
		'\n</urlset>\n';
	return new Response(body, { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
};
