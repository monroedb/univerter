<!-- /privacy/: what runs where, what is stored, and what isn't. Kept short and literal. -->
<script lang="ts">
	import Seo from '#lib/shell/Seo.svelte';
</script>

<Seo
	title="Privacy"
	description="Univerter converts files on your device. Nothing is uploaded, there is no analytics, and only your preferences are stored in this browser."
	path="/privacy/"
/>

<article class="page">
	<h1 class="u-display">Privacy</h1>
	<p class="u-lead">Short version: your files stay on your device. There is nothing to upload them to.</p>

	<section aria-labelledby="where-h">
		<h2 id="where-h">What runs where</h2>
		<p>
			Univerter is a set of static files: pages, scripts and converter code (some of it WebAssembly). Your browser
			downloads them from this site like any web page. Every conversion then runs inside your browser, on background
			threads (Web Workers), using your device's processor and memory.
		</p>
		<p>
			The site has no server-side code and no API. There is no request that could carry a file, its name or its
			contents anywhere. You can check this in your browser's network panel while converting, or go offline first: once
			a converter has been used, it keeps working without a connection.
		</p>
	</section>

	<section aria-labelledby="files-h">
		<h2 id="files-h">Your files</h2>
		<ul>
			<li>Files you add are read only by this tab. They are never uploaded, logged or shared.</li>
			<li>Converted files exist only in this tab's memory until you download them or close the tab.</li>
			<li>File names and contents are never written to storage. Close the tab and they're gone.</li>
		</ul>
	</section>

	<section aria-labelledby="stored-h">
		<h2 id="stored-h">What this browser stores</h2>
		<p>Univerter keeps a few preferences in <code>localStorage</code>, on this device only:</p>
		<ul>
			<li><code>univerter:settings</code>: the format you last chose per file type, your options per converter, how many files convert at once, and whether to download each file when it's done.</li>
			<li><code>univerter:recent</code>: the last few converters you used, for the search palette (for example “heic-to-jpg”). Never file names.</li>
			<li><code>univerter:theme</code>: light or dark, if you picked one.</li>
		</ul>
		<p>
			For offline use, a service worker also caches the site's own pages and converter code in your browser's cache
			storage. It never caches your files. Clearing this site's data in your browser settings removes all of it.
		</p>
	</section>

	<section aria-labelledby="track-h">
		<h2 id="track-h">No tracking</h2>
		<p>
			There is no analytics, no advertising, no cookies, and no third-party scripts, fonts or images. The fonts are
			served by this site. Our hosting provider may keep standard access logs (an IP address and the page requested),
			as any web server does; those never include your files.
		</p>
	</section>
</article>

<style>
	.page {
		display: grid;
		gap: var(--space-8);
		width: 100%;
		max-width: 46rem;
		margin: 0 auto;
		padding: var(--space-10) var(--layout-gutter) var(--space-16);
	}
	h1 {
		margin: 0;
	}
	.u-lead {
		margin: calc(-1 * var(--space-4)) 0 0;
	}
	section {
		display: grid;
		gap: var(--space-3);
	}
	h2 {
		margin: 0;
		font-size: var(--text-2xl);
		font-weight: var(--weight-display);
		letter-spacing: var(--tracking-heading);
	}
	p,
	ul {
		margin: 0;
		line-height: var(--leading-relaxed, 1.6);
	}
	ul {
		display: grid;
		gap: var(--space-2);
		padding-left: var(--space-5);
	}
	code {
		font-family: var(--font-mono);
		font-size: 0.9em;
		padding: 1px 4px;
		background: var(--color-bg-2);
		border-radius: var(--radius-sm);
	}
</style>
