// /llms.txt (llmstxt.org), prerendered: a plain summary of Univerter for AI assistants and search tools, with the
// category pages and one main page per converter. Generated from the registry, like the sitemap.
import { CATEGORIES } from '@univerter/core';
import { categoryHref, convertersIn, primaryRoute, toolHref } from '#lib/catalog.js';
import { DESKTOP_AVAILABLE, REPO_URL, absolute } from '#lib/site.js';
import type { RequestHandler } from './$types';

export const prerender = true;
export const trailingSlash = 'never';

export const GET: RequestHandler = () => {
	const lines = [
		'# Univerter',
		'',
		'> Free, open-source file converter that runs entirely on your device, in the browser or as a Mac app. Files are never uploaded: there is no server that receives them.',
		'',
		'Univerter converts documents, images, audio, video and data files, one at a time or a whole folder at once, and downloads the results as a zip or saves them into a folder. Conversion runs in the browser tab (WebAssembly and WebCodecs), so it works offline once loaded. No account, no ads, no tracking. The source code is MIT-licensed.',
		'',
		'## Categories',
		'',
		...CATEGORIES.map((c) => `- [${c.label}](${absolute(categoryHref(c.id))}): ${c.description}`),
		'',
		'## Main conversions',
		''
	];
	for (const c of CATEGORIES)
		for (const spec of convertersIn(c.id)) {
			const r = primaryRoute(spec);
			if (r) lines.push(`- [${r.title}](${absolute(toolHref(r.slug))}): ${spec.description}`);
		}
	lines.push(
		'',
		'## More',
		'',
		...(DESKTOP_AVAILABLE ? [`- [Univerter for Mac](${absolute('/download/')}): the same converters as a free Mac app, for macOS 14 or newer on Apple Silicon and Intel.`] : []),
		`- [Privacy](${absolute('/privacy/')}): how conversion stays on your device.`,
		`- [Source code on GitHub](${REPO_URL}): the website and the Mac app, MIT licence.`,
		`- [Sitemap](${absolute('/sitemap.xml')}): every conversion page.`,
		''
	);
	return new Response(lines.join('\n'), { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
};
