<!--
  The app shell around every page except /design: skip link, category sidebar (bottom tab bar on phones), top bar
  with the ⌘K palette, page footer, toasts, the page-wide drop overlay and service worker registration.
  The palette and its search index are loaded on first ⌘K / click, or when the browser is idle. Settings (the gear) is
  loaded on first use only; in the Mac app, Univerter → Settings… (⌘,) opens it too.
-->
<script lang="ts">
	import { onMount, type Component, type Snippet } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { dev } from '$app/env';
	import House from '@lucide/svelte/icons/house';
	import Coffee from '@lucide/svelte/icons/coffee';
	import Laptop from '@lucide/svelte/icons/laptop';
	import Settings from '@lucide/svelte/icons/settings';
	import { CATEGORIES, type Category } from '@univerter/core';
	import { AppShell, DropOverlay, Icon, Sidebar, Toaster, TopBar, type NavItem, type PickedFile } from '@univerter/ui';
	import { CATEGORY_ICONS, categoryHref, routesIn, toolHref } from '../catalog';
	import { registry } from '../registry';
	import { DONATE_URL, REPO_URL } from '../site';
	import GitHubMark from '../brand/GitHubMark.svelte';
	import { batchStore } from '../batch/store.svelte';
	import Logo from './Logo.svelte';

	let { children }: { children: Snippet } = $props();

	const SHORT: Record<Category, string> = { documents: 'Docs', images: 'Images', audio: 'Audio', video: 'Video', data: 'Data' };

	const items: NavItem[] = [
		{ id: 'home', label: 'Batch converter', short: 'Home', href: '/', icon: House },
		...CATEGORIES.map((c) => ({
			id: c.id,
			label: c.label,
			short: SHORT[c.id],
			href: categoryHref(c.id),
			icon: CATEGORY_ICONS[c.id],
			cat: c.id,
			count: routesIn(c.id).length,
			children: routesIn(c.id).map((r) => ({ id: r.slug, label: r.title, href: toolHref(r.slug) }))
		}))
	];

	/** Where we are: the nav item, the tool slug on tool pages, and the category tint. */
	const here = $derived.by(() => {
		const path = page.url.pathname;
		if (path === '/') return { nav: 'home' };
		const slug = path.match(/^\/convert\/([^/]+)\/?$/)?.[1];
		const route = slug ? registry.route(slug) : undefined;
		if (route) return { nav: route.category, slug: route.slug, cat: route.category };
		const cat = CATEGORIES.find((c) => path === categoryHref(c.id) || path === `/${c.id}`)?.id;
		return cat ? { nav: cat, cat } : { nav: '' };
	});

	// Pages with a queue (home, tool pages) take drops themselves; elsewhere a drop adds to the queue and goes home.
	const hasQueue = $derived(here.nav === 'home' || !!here.slug);
	function onfiles(files: PickedFile[]) {
		batchStore.ensure().add(files, here.slug ? registry.route(here.slug)?.converterId : undefined);
		if (!hasQueue) void goto('/');
	}

	// ---- command palette (lazy) ----
	let Palette = $state.raw<Component<{ open?: boolean }>>();
	let paletteOpen = $state(false);
	let loading: Promise<void> | undefined;
	function loadPalette(): Promise<void> {
		loading ??= import('./Palette.svelte').then((m) => {
			Palette = m.default as Component<{ open?: boolean }>;
		});
		return loading;
	}
	async function togglePalette(force?: boolean) {
		await loadPalette();
		const open = force ?? !paletteOpen;
		// ⌘K from inside Settings: close Settings first, or the page a converter opens stays covered by it. Waiting for
		// its `close` event lets Settings hand focus back (to the gear) before the palette takes it, so Esc in the
		// palette returns there too.
		if (open && settingsOpen) await closeSettings();
		paletteOpen = open;
	}

	// ---- settings (lazy) ----
	let SettingsPanel = $state.raw<Component<{ open?: boolean }>>();
	let settingsOpen = $state(false);
	async function openSettings() {
		SettingsPanel ??= (await import('../settings-panel/SettingsPanel.svelte')).default as Component<{ open?: boolean }>;
		settingsOpen = true;
	}
	function closeSettings(): Promise<void> {
		const dialog = document.querySelector<HTMLDialogElement>('dialog.sp[open]');
		settingsOpen = false;
		if (!dialog) return Promise.resolve();
		return new Promise((done) => {
			dialog.addEventListener('close', () => done(), { once: true });
			setTimeout(done, 500); // in case `close` never comes
		});
	}

	onMount(() => {
		// Mac app: Univerter → Settings… (⌘,) brings this window back and opens Settings (src-tauri/src/main.rs).
		const onOpenSettings = () => void openSettings();
		if (__UNIVERTER_DESKTOP__) window.addEventListener('univerter:open-settings', onOpenSettings);
		const onKey = (e: KeyboardEvent) => {
			if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
				e.preventDefault();
				void togglePalette();
			}
		};
		window.addEventListener('keydown', onKey);
		const idle = globalThis.requestIdleCallback ?? ((fn: () => void) => setTimeout(fn, 2000));
		const handle = idle(() => void loadPalette(), { timeout: 5000 });

		// Offline support: production only (the dev server's modules aren't stable enough to cache). The desktop app has
		// every file built in, and WKWebView has no service workers on its app scheme.
		if (!dev && !__UNIVERTER_DESKTOP__ && 'serviceWorker' in navigator) {
			navigator.serviceWorker.register('/service-worker.js', { type: 'module', scope: '/' }).catch(() => {});
		}
		// Mac app: title bars and alerts follow the page's theme.
		let stopTheme: (() => void) | undefined;
		if (__UNIVERTER_DESKTOP__) void import('../desktop/app').then((m) => (stopTheme = m.followThemeInApp()));
		return () => {
			if (__UNIVERTER_DESKTOP__) window.removeEventListener('univerter:open-settings', onOpenSettings);
			stopTheme?.();
			window.removeEventListener('keydown', onKey);
			globalThis.cancelIdleCallback?.(handle as number);
		};
	});
</script>

<AppShell cat={here.cat as Category | undefined}>
	{#snippet sidebar()}
		<Sidebar {items} current={here.nav} currentChild={here.slug} label="Converters">
			{#snippet header()}
				<a class="brand" href="/" aria-label="Univerter home"><Logo size={30} /><span>Univerter</span></a>
			{/snippet}
			{#snippet footer()}
				<a class="side-link" href="/privacy/" aria-current={page.url.pathname.startsWith('/privacy') ? 'page' : undefined}>Privacy</a>
			{/snippet}
		</Sidebar>
	{/snippet}
	{#snippet topbar()}
		<TopBar onsearch={() => void togglePalette(true)}>
			{#snippet logo()}
				<a class="brand brand-top" href="/" aria-label="Univerter home"><Logo size={28} /><span>Univerter</span></a>
			{/snippet}
			{#snippet actions()}
				{#if !__UNIVERTER_DESKTOP__}
					<a class="top-link" data-tip="Mac app" href="/download/" aria-current={page.url.pathname.startsWith('/download') ? 'page' : undefined}>
						<Icon icon={Laptop} size={18} /><span>Mac app</span>
					</a>
				{/if}
				<a class="top-icon top-gh" href={REPO_URL} rel="noopener noreferrer" aria-label="Univerter on GitHub" data-tip="Univerter on GitHub"><GitHubMark size={20} /></a>
				<a class="top-icon top-coffee" href={DONATE_URL} rel="noopener noreferrer" aria-label="Buy me a coffee" data-tip="Buy me a coffee"><Icon icon={Coffee} size={20} /></a>
			{/snippet}
			{#snippet trailing()}
				<button type="button" class="top-icon top-settings" aria-label="Settings" aria-haspopup="dialog" data-tip="Settings" onclick={() => void openSettings()}>
					<Icon icon={Settings} size={20} />
				</button>
			{/snippet}
		</TopBar>
	{/snippet}

	{@render children()}

	{#snippet footer()}
		<div class="footer">
			<p>Univerter converts files on your device. Nothing is uploaded, and it works offline once loaded.</p>
			<nav aria-label="Footer">
				<a href="/privacy/">Privacy</a>
				{#if !__UNIVERTER_DESKTOP__}<a href="/download/">Mac app</a>{/if}
				<a href={REPO_URL} rel="noopener noreferrer">Open source</a>
				<a class="coffee" href={DONATE_URL} rel="noopener noreferrer"><Icon icon={Coffee} size={16} />Buy me a coffee</a>
				{#each CATEGORIES as c (c.id)}<a href={categoryHref(c.id)}>{c.label}</a>{/each}
			</nav>
		</div>
	{/snippet}
</AppShell>

{#if Palette}<Palette bind:open={paletteOpen} />{/if}
{#if SettingsPanel}<SettingsPanel bind:open={settingsOpen} />{/if}
<DropOverlay {onfiles} />
<Toaster />

<style>
	.brand {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		font-family: var(--font-display);
		font-weight: var(--weight-display);
		font-size: var(--text-xl);
		letter-spacing: var(--tracking-display, -0.03em);
		color: var(--color-ink);
		text-decoration: none;
	}
	/* The sidebar shows the brand on desktop; the top bar shows it only when the sidebar is a tab bar. */
	.brand-top {
		display: none;
	}
	.side-link {
		display: inline-flex;
		align-items: center;
		min-height: 36px;
		padding: 0 var(--space-2);
		border-radius: var(--radius-sm);
		color: var(--color-ink-muted);
		font-size: var(--text-sm);
		font-weight: var(--weight-semibold);
		text-decoration: none;
	}
	.side-link:hover,
	.side-link[aria-current] {
		color: var(--color-ink);
		background: var(--color-surface);
	}
	.top-link,
	.top-icon {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: var(--space-2);
		height: 40px;
		border-radius: var(--radius);
		color: var(--color-ink);
		font-size: var(--text-sm);
		font-weight: var(--weight-semibold);
		text-decoration: none;
	}
	.top-link {
		padding: 0 var(--space-3);
	}
	.top-icon {
		position: relative;
		width: 40px;
	}
	button.top-icon {
		padding: 0;
		border: 0;
		background: none;
		font: inherit;
		cursor: pointer;
	}
	/* the right-most tooltip would stick out of the page: anchor it to the button's right edge instead */
	.top-icon.top-settings[data-tip]::after {
		left: auto;
		right: 0;
		transform: none;
	}
	/* Tooltip for the icon-only link: on hover and on keyboard focus (a native title never shows on focus). The link's
	   accessible name is its aria-label (which takes precedence over generated content); the tooltip repeats it visually. */
	.top-icon[data-tip]::after,
	.top-link[data-tip]::after {
		content: attr(data-tip);
		position: absolute;
		top: calc(100% + 8px);
		left: 50%;
		transform: translateX(-50%);
		z-index: var(--z-sticky);
		padding: var(--space-1) var(--space-2);
		border-radius: var(--radius-sm);
		background: var(--color-ink);
		color: var(--color-bg);
		font-size: var(--text-xs);
		font-weight: var(--weight-semibold);
		white-space: nowrap;
		pointer-events: none;
		/* out of layout until shown: a hidden tooltip near the right edge would still widen the page */
		display: none;
	}
	.top-icon[data-tip]:hover::after,
	.top-icon[data-tip]:focus-visible::after {
		display: block;
	}
	/* the Mac app link has a visible label on wide screens; its tooltip only shows when it is an icon */
	.top-link {
		position: relative;
	}

	.top-link:hover,
	.top-icon:hover,
	.top-link[aria-current] {
		background: var(--color-bg-2);
	}
	.footer .coffee {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
	}
	.footer {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3) var(--space-6);
		max-width: var(--layout-max);
		margin: 0 auto;
		padding: var(--space-6) var(--layout-gutter);
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
	}
	.footer p {
		margin: 0;
		max-width: 33.8694em; /* 52ch of Bricolage 400; em, not ch, so the width holds while the fallback font shows */
	}
	.footer nav {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-1) var(--space-4);
	}
	.footer a {
		color: var(--color-ink);
		font-weight: var(--weight-semibold);
	}
	@media (max-width: 47.99rem) {
		.brand-top {
			display: inline-flex;
		}
		/* Phones: the Mac app link, GitHub and coffee live in the footer; the header keeps search, badge and Settings
		   (the theme is in Settings). */
		.top-link,
		.top-gh,
		.top-coffee {
			display: none;
		}
		.brand-top span {
			font-size: var(--text-lg);
		}
	}
	@media (max-width: 22rem) {
		.brand-top span {
			display: none;
		}
	}
	/* Narrower desktop widths (the sidebar takes 16rem): the Mac app link shows its icon only, and below 64rem GitHub and
	   coffee move to the footer, so the header never gets wider than the page. */
	@media (max-width: 79.99rem) {
		.top-link {
			width: 40px;
			padding: 0;
		}
		.top-link span {
			position: absolute;
			width: 1px;
			height: 1px;
			overflow: hidden;
			clip-path: inset(50%);
			white-space: nowrap;
		}
		.top-link[data-tip]:hover::after,
		.top-link[data-tip]:focus-visible::after {
			display: block;
		}
	}
	@media (min-width: 48rem) and (max-width: 63.99rem) {
		.top-gh,
		.top-coffee {
			display: none;
		}
	}
</style>
