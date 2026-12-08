<!--
  The Mac app's Settings window: one pane with the settings the app has. "Check for updates automatically" is the
  same setting as the Univerter menu's checkbox and the first-launch question; Appearance is the theme the top bar's
  toggle sets (both windows and the app's title bars and alerts follow it).
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import { ThemeToggle, Toggle } from '@univerter/ui';
	import { appInvoke, followThemeInApp } from '#lib/desktop/app.js';

	let autoUpdates = $state(false);

	async function refresh() {
		const v = await appInvoke<{ autoUpdates: boolean | null }>('settings_get').catch(() => null);
		if (v) autoUpdates = v.autoUpdates === true;
	}

	onMount(() => {
		void refresh();
		// the app says so when the Univerter menu's checkbox (or the first-launch question) changes it
		window.addEventListener('univerter:settings-sync', refresh);
		const stopTheme = followThemeInApp();
		return () => {
			window.removeEventListener('univerter:settings-sync', refresh);
			stopTheme();
		};
	});
</script>

<svelte:head>
	<title>Settings</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<main class="settings">
	<h1 class="u-sr-only">Settings</h1>
	<section aria-labelledby="updates-h">
		<h2 id="updates-h">Updates</h2>
		<Toggle
			label="Check for updates automatically"
			description="Once a day, Univerter asks GitHub whether a newer version exists. It always asks before installing."
			bind:checked={autoUpdates}
			onchange={(on) => void appInvoke('settings_set_auto_updates', { on })}
		/>
	</section>
	<section aria-labelledby="appearance-h">
		<h2 id="appearance-h">Appearance</h2>
		<ThemeToggle compact={false} />
	</section>
</main>

<style>
	:global(html),
	:global(body) {
		background: var(--color-bg);
	}
	.settings {
		display: grid;
		gap: var(--space-6);
		padding: var(--space-6);
	}
	section {
		display: grid;
		gap: var(--space-3);
		justify-items: start;
	}
	h2 {
		margin: 0;
		font-size: var(--text-sm);
		font-weight: var(--weight-semibold);
		color: var(--color-ink-muted);
	}
</style>
