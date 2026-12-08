<!--
  Per-page <head>: title, meta description, canonical URL and OpenGraph/Twitter tags. All URLs are absolute on
  SITE_URL; the share image is our own (static/icons/og.png), never a third-party one.
-->
<script lang="ts">
	import { page } from '$app/state';
	import { SITE_NAME, absolute } from '../site';

	interface Props {
		/** Page title without the site name; omit on the home page and pass `fullTitle`. */
		title?: string;
		fullTitle?: string;
		description: string;
		/** Canonical path; defaults to the current path. */
		path?: string;
		noindex?: boolean;
	}
	let { title, fullTitle, description, path, noindex = false }: Props = $props();
	const heading = $derived(fullTitle ?? `${title} · ${SITE_NAME}`);
	const url = $derived(absolute(path ?? page.url.pathname));
</script>

<svelte:head>
	<title>{heading}</title>
	<meta name="description" content={description} />
	{#if noindex}<meta name="robots" content="noindex" />{:else}<link rel="canonical" href={url} />{/if}
	<meta property="og:type" content="website" />
	<meta property="og:site_name" content={SITE_NAME} />
	<meta property="og:title" content={heading} />
	<meta property="og:description" content={description} />
	<meta property="og:url" content={url} />
	<meta property="og:image" content={absolute('/icons/og.png')} />
	<meta property="og:image:width" content="1200" />
	<meta property="og:image:height" content="630" />
	<meta name="twitter:card" content="summary_large_image" />
</svelte:head>
