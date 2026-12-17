/**
 * schema.org structured data (JSON-LD) for search engines, rendered by shell/JsonLd.svelte as
 * <script type="application/ld+json"> data blocks. Data blocks never run, so the page CSP doesn't apply to them.
 * Describe only what the page itself shows: no ratings or reviews (there are none), no hidden FAQ.
 */
import { FORMATS, type RouteEntry } from '@univerter/core';
import { categoryHref, categoryInfo, toolHref } from './catalog';
import { DESKTOP_DMG_URL, REPO_URL, SITE_NAME, SITE_URL, absolute } from './site';

export type JsonLd = Record<string, unknown>;

const ORG_ID = `${SITE_URL}/#organization`;
const SITE_ID = `${SITE_URL}/#website`;
const APP_ID = `${SITE_URL}/#app`;
const FREE = { '@type': 'Offer', price: '0', priceCurrency: 'USD' };

const graph = (...nodes: JsonLd[]): JsonLd => ({ '@context': 'https://schema.org', '@graph': nodes });

/** Home: the organization (with the source repository), the website and the web app. */
export function homeData(): JsonLd {
	return graph(
		{
			'@type': 'Organization',
			'@id': ORG_ID,
			name: SITE_NAME,
			url: `${SITE_URL}/`,
			logo: absolute('/icons/icon-512.png'),
			sameAs: [REPO_URL]
		},
		{
			'@type': 'WebSite',
			'@id': SITE_ID,
			name: SITE_NAME,
			url: `${SITE_URL}/`,
			description: 'Free, open-source file converter that runs on your device. Nothing is uploaded.',
			inLanguage: 'en',
			publisher: { '@id': ORG_ID }
		},
		{
			'@type': 'WebApplication',
			'@id': APP_ID,
			name: SITE_NAME,
			url: `${SITE_URL}/`,
			description:
				'Convert documents, images, audio, video and data files in batches, in your browser. Files never leave your device.',
			applicationCategory: 'UtilitiesApplication',
			operatingSystem: 'Web, macOS',
			browserRequirements: 'A recent Chrome, Edge, Firefox or Safari',
			isAccessibleForFree: true,
			offers: FREE,
			featureList: [
				'Converts on your device: no uploads, no account',
				'Batch conversion of whole folders, downloaded as one zip',
				'PDF and PowerPoint to Markdown, with optional OCR',
				'HEIC, PNG, JPG, WebP and AVIF images',
				'MP3, WAV, OGG, FLAC and M4A audio',
				'MP4, WebM, MOV and GIF video',
				'CSV, JSON, YAML, XML and Excel data',
				'Works offline once loaded',
				'Open source (MIT)'
			],
			screenshot: absolute('/icons/og.png'),
			publisher: { '@id': ORG_ID },
			sameAs: [REPO_URL]
		}
	);
}

/** A /convert/ page: the converter for that pair, and the breadcrumb the page shows (category / pair). */
export function routeData(route: RouteEntry, summary: string): JsonLd {
	const url = absolute(toolHref(route.slug));
	const cat = categoryInfo(route.category);
	return graph(
		{
			'@type': 'WebApplication',
			'@id': `${url}#app`,
			name: `${route.title} converter (${SITE_NAME})`,
			url,
			description: summary,
			applicationCategory: 'UtilitiesApplication',
			operatingSystem: 'Web, macOS',
			isAccessibleForFree: true,
			offers: FREE,
			featureList: [`Converts ${FORMATS[route.from].label} to ${FORMATS[route.to].label} on your device`, 'No uploads, no account', 'Batch conversion of whole folders'],
			isPartOf: { '@id': SITE_ID },
			publisher: { '@id': ORG_ID }
		},
		{
			'@type': 'BreadcrumbList',
			itemListElement: [
				{ '@type': 'ListItem', position: 1, name: cat.label, item: absolute(categoryHref(cat.id)) },
				{ '@type': 'ListItem', position: 2, name: route.title, item: url }
			]
		}
	);
}

/** /download/: the Mac app. */
export function macAppData(): JsonLd {
	return graph({
		'@type': 'SoftwareApplication',
		name: `${SITE_NAME} for Mac`,
		url: absolute('/download/'),
		description: 'The free, private file converter as a Mac app. Converts on your Mac, never uploads.',
		applicationCategory: 'UtilitiesApplication',
		operatingSystem: 'macOS 14 or later',
		processorRequirements: 'Apple Silicon or Intel',
		downloadUrl: DESKTOP_DMG_URL,
		isAccessibleForFree: true,
		offers: FREE,
		license: 'https://opensource.org/licenses/MIT',
		publisher: { '@id': ORG_ID }
	});
}
