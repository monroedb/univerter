<!--
  /download/: the Mac app. The button points at the newest published GitHub Release (a version-free file name, see
  DESKTOP_DMG_URL); until the first release is public it reads "Coming soon" and does nothing. Plain links only: the
  page loads nothing from GitHub or anywhere else.
-->
<script lang="ts">
	import Coffee from '@lucide/svelte/icons/coffee';
	import Download from '@lucide/svelte/icons/download';
	import { Button } from '@univerter/ui';
	import GitHubMark from '#lib/brand/GitHubMark.svelte';
	import JsonLd from '#lib/shell/JsonLd.svelte';
	import Seo from '#lib/shell/Seo.svelte';
	import { macAppData } from '#lib/structured-data.js';
	import { DESKTOP_AVAILABLE, DESKTOP_DMG_URL, DESKTOP_SOURCE_URL, DONATE_URL } from '#lib/site.js';
</script>

<Seo
	title="Univerter for Mac"
	description="The free, private file converter as a Mac app. Converts on your Mac, never uploads. macOS 14 or newer, Apple Silicon and Intel."
	path="/download/"
/>
{#if DESKTOP_AVAILABLE}<JsonLd data={macAppData()} />{/if}

<article class="page">
	<header class="hero">
		<h1 class="u-display">Univerter for Mac</h1>
		<p class="u-lead">
			The same free, private converter as a Mac app. Drop files on the Dock icon, open them with Univerter, and save the
			results next to the originals. Your files never leave your Mac.
		</p>
		<div class="cta">
			{#if DESKTOP_AVAILABLE}
				<Button variant="primary" size="lg" icon={Download} href={DESKTOP_DMG_URL}>Download for Mac</Button>
			{:else}
				<Button variant="primary" size="lg" icon={Download} href={DESKTOP_DMG_URL} disabled>Coming soon</Button>
			{/if}
			<p class="note">Free. One download for Apple Silicon and Intel Macs.</p>
		</div>
	</header>

	<section aria-labelledby="req-h">
		<h2 id="req-h">System requirements</h2>
		<ul>
			<li>macOS 14 Sonoma or newer</li>
			<li>A Mac with Apple Silicon or an Intel processor</li>
		</ul>
	</section>

	<section aria-labelledby="install-h">
		<h2 id="install-h">Installing</h2>
		<p>
			This first version isn't notarized by Apple yet, so macOS asks you to confirm it once. After that it opens like any
			other app.
		</p>
		<ol>
			<li>Open <code>Univerter.dmg</code> and drag Univerter onto the Applications folder.</li>
			<li>Open Univerter from Applications. macOS says it can't verify the app: click <strong>Done</strong>.</li>
			<li>
				Open <strong>System Settings → Privacy &amp; Security</strong>, scroll down to <strong>Security</strong>, and
				click <strong>Open Anyway</strong> next to “Univerter was blocked”.
			</li>
			<li>Click <strong>Open Anyway</strong> again and enter your password or use Touch ID.</li>
		</ol>
	</section>

	<section aria-labelledby="updates-h">
		<h2 id="updates-h">Updates</h2>
		<p>
			On first launch Univerter asks whether it may check for updates. If you agree, it asks GitHub once a day whether a
			newer version exists, and asks you before installing anything. Updates are checked against Univerter's signing key.
		</p>
	</section>

	<section aria-labelledby="source-h">
		<h2 id="source-h">Open source</h2>
		<p>The Mac app is open source (MIT), like the website. Read the code, report a problem, or build it yourself.</p>
		<div class="links">
			<Button variant="secondary" icon={GitHubMark} href={DESKTOP_SOURCE_URL} rel="noopener noreferrer">Mac app on GitHub</Button>
		</div>
	</section>

	<section aria-labelledby="coffee-h">
		<h2 id="coffee-h">Support Univerter</h2>
		<p>Univerter is free, with no ads and no accounts. If it saves you time, you can buy me a coffee.</p>
		<div class="links">
			<Button variant="secondary" icon={Coffee} href={DONATE_URL} rel="noopener noreferrer">Buy me a coffee</Button>
		</div>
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
	.hero {
		display: grid;
		gap: var(--space-4);
	}
	h1,
	.u-lead {
		margin: 0;
	}
	.cta {
		display: grid;
		justify-items: start;
		gap: var(--space-2);
		margin-top: var(--space-2);
	}
	.note {
		margin: 0;
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
	}
	section {
		display: grid;
		gap: var(--space-3);
	}
	h2,
	section p,
	section ul,
	section ol {
		margin: 0;
	}
	ul,
	ol {
		display: grid;
		gap: var(--space-2);
		padding-left: 1.25rem;
	}
	.links {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-3);
	}
</style>
