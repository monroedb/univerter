<!--
  A tool page (/convert/<from>-to-<to>/): the pair's heading and description, support in this browser up front, the
  short answer (lib/summary.ts), the batch drop zone and queue (shared with every other page; files added here default to this converter when it can
  take them), its options, a short "how it works / is it private" block and related conversions.
-->
<script lang="ts">
	import CircleCheck from '@lucide/svelte/icons/circle-check';
	import CircleOff from '@lucide/svelte/icons/circle-off';
	import Download from '@lucide/svelte/icons/download';
	import { FORMATS, formatBytes, type Support } from '@univerter/core';
	import { Icon, OnDeviceBadge, Spinner } from '@univerter/ui';
	import BatchPanel from '#lib/batch/BatchPanel.svelte';
	import RouteLinks from '#lib/RouteLinks.svelte';
	import JsonLd from '#lib/shell/JsonLd.svelte';
	import Seo from '#lib/shell/Seo.svelte';
	import { routeData } from '#lib/structured-data.js';
	import { SUMMARY_FOLDER, SUMMARY_MAC, routeSummary, routeSummaryBody } from '#lib/summary.js';
	import { categoryHref, categoryInfo, chip, relatedRoutes, routeDescription, toolHref } from '#lib/catalog.js';
	import { registry } from '#lib/registry.js';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const route = $derived(data.route);
	const spec = $derived(registry.require(route.converterId));
	const from = $derived(FORMATS[route.from]);
	const to = $derived(FORMATS[route.to]);
	const cat = $derived(categoryInfo(route.category));
	const related = $derived(relatedRoutes(route));
	const summary = $derived(routeSummary(route));
	const accept = $derived(from.extensions.map((e) => `.${e}`).join(','));

	// Support in this browser, from the converter's cheap feature check (no file needed).
	// Runs in the browser only (effects don't run while prerendering), again when navigating to another tool.
	let support = $state<Support | 'checking'>('checking');
	$effect(() => {
		let live = true;
		const check = spec.available;
		support = 'checking';
		if (!check) support = { kind: 'native' };
		else
			check()
				.then((s) => live && (support = s))
				.catch(() => live && (support = { kind: 'native' }));
		return () => (live = false);
	});
</script>

<Seo title="{route.title} converter, free and private" description={routeDescription(route, spec)} path={toolHref(route.slug)} />
<JsonLd data={routeData(route, summary)} />

<div class="page">
	<nav class="crumbs" aria-label="Breadcrumb">
		<a href={categoryHref(route.category)}>{cat.label}</a>
		<span aria-hidden="true">/</span>
		<span aria-current="page">{route.title}</span>
	</nav>

	<BatchPanel
		preferred={spec.id}
		{accept}
		dropTitle="Drop {chip(route.from)} files here"
		dropHelper="One file or a whole folder. Other file types work too; each gets its own default format."
	>
		{#snippet hero()}
			<div class="intro">
				<h1 class="title">{route.title}</h1>
				<p class="u-lead">{routeSummaryBody(route)} {SUMMARY_FOLDER} <a href="/download/">{SUMMARY_MAC}</a>.</p>
				<div class="status">
					{#if support === 'checking'}
						<p class="st muted" role="status"><Spinner size={14} />Checking this browser…</p>
					{:else if support.kind === 'unsupported'}
						<p class="st bad" role="status"><Icon icon={CircleOff} size={16} /><strong>Not supported in this browser.</strong> {support.reason}</p>
					{:else if support.kind === 'fallback'}
						<p class="st" role="status">
							<Icon icon={Download} size={16} />Works in this browser after a one-time download (~{formatBytes(support.downloadBytes)}).
						</p>
					{:else}
						<p class="st ok" role="status"><Icon icon={CircleCheck} size={16} />Works in this browser{support.note ? `: ${support.note}` : '.'}</p>
					{/if}
					<OnDeviceBadge align="start" />
				</div>
			</div>
		{/snippet}
	</BatchPanel>

	<div class="info">
		<section aria-labelledby="how-h" class="block">
			<h2 id="how-h">How it works</h2>
			<ol>
				<li>Add your {from.label} files above: pick them, drop them, paste them, or choose a whole folder.</li>
				<li>Each file is converted to {to.label} inside this browser tab, a few at a time on background threads, with its own progress and errors.</li>
				<li>Download files one by one, all at once as a zip, or straight into a folder you choose.</li>
			</ol>
		</section>
		<section aria-labelledby="priv-h" class="block">
			<h2 id="priv-h">Is it private?</h2>
			<p>
				Yes. Univerter has no server that receives files. The converter is downloaded once, like the rest of the page, and
				runs on your device, so your {from.label} files never leave it. Nothing is kept after you close the tab. Once
				loaded, it even works offline. <a href="/privacy/">Read how this works</a>.
			</p>
		</section>
	</div>

	{#if related.length}
		<section aria-labelledby="rel-h">
			<h2 id="rel-h" class="h2">Related conversions</h2>
			<RouteLinks routes={related} label="Related conversions" />
		</section>
	{/if}
</div>

<style>
	.page {
		display: grid;
		gap: var(--space-10);
		width: 100%;
		max-width: var(--layout-max);
		margin: 0 auto;
		padding: var(--space-6) var(--layout-gutter) var(--space-16);
	}
	.crumbs {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
		margin-bottom: calc(-1 * var(--space-6));
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
	}
	.crumbs a {
		color: var(--color-ink);
		font-weight: var(--weight-semibold);
	}
	.intro {
		display: grid;
		gap: var(--space-3);
	}
	.title {
		margin: 0;
		font-family: var(--font-display);
		font-size: clamp(2.25rem, 1.6rem + 3vw, var(--text-3xl));
		font-weight: var(--weight-display);
		letter-spacing: var(--tracking-display, -0.03em);
		line-height: 1;
	}
	.intro .u-lead {
		margin: 0;
		max-width: 44.2907em; /* 68ch of Bricolage 400; em, not ch, so the width holds while the fallback font shows */
	}
	.status {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2) var(--space-4);
	}
	.st {
		display: inline-flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2);
		margin: 0;
		font-size: var(--text-sm);
		font-weight: var(--weight-semibold);
	}
	.st.muted {
		color: var(--color-ink-muted);
	}
	.st.ok :global(svg) {
		color: var(--color-success);
	}
	.st.bad {
		color: var(--color-danger);
	}
	.info {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 22rem), 1fr));
		gap: var(--space-4);
	}
	.block {
		padding: var(--space-5) var(--space-6);
		background: var(--color-surface);
		border: var(--border);
		border-radius: var(--radius-lg);
	}
	.block h2,
	.h2 {
		margin: 0 0 var(--space-3);
		font-size: var(--text-xl);
		font-weight: var(--weight-display);
		letter-spacing: var(--tracking-heading);
	}
	.h2 {
		font-size: var(--text-2xl);
		margin-bottom: var(--space-4);
	}
	.block ol {
		display: grid;
		gap: var(--space-2);
		margin: 0;
		padding-left: var(--space-5);
	}
	.block p {
		margin: 0;
	}
	@media (max-width: 47.99rem) {
		.page {
			gap: var(--space-8);
			padding-top: var(--space-4);
		}
		.crumbs {
			margin-bottom: calc(-1 * var(--space-4));
		}
	}
</style>
