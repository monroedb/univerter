<!--
  /design: the living style guide. Every component in every state, both themes, every category tint.
  ?theme=dark|light and ?cat=<category> preselect the switches (used for screenshots); nothing is persisted by them.
-->
<script lang="ts">
	import {
		AppShell,
		Button,
		Card,
		Checkbox,
		OptionsForm,
		Chip,
		CommandPalette,
		DropOverlay,
		DropZone,
		FilterChip,
		Icon,
		IconButton,
		IconTile,
		Kbd,
		Modal,
		OnDeviceBadge,
		ProgressBar,
		QueueTable,
		Select,
		Sidebar,
		Slider,
		Spinner,
		TextField,
		ThemeToggle,
		Toaster,
		Toggle,
		ToolCard,
		TopBar,
		setThemePreference,
		toaster,
		type PaletteItem,
		type PickedFile,
		type QueueRowData,
		type ThemePreference
	} from '@univerter/ui';
	import { CATEGORIES, type Category } from '@univerter/core';
	import ArrowRight from '@lucide/svelte/icons/arrow-right';
	import Download from '@lucide/svelte/icons/download';
	import FolderDown from '@lucide/svelte/icons/folder-down';
	import Play from '@lucide/svelte/icons/play';
	import Square from '@lucide/svelte/icons/square';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import Settings from '@lucide/svelte/icons/settings';
	import Star from '@lucide/svelte/icons/star';
	import Copy from '@lucide/svelte/icons/copy';
	import Sparkles from '@lucide/svelte/icons/sparkles';
	import Lock from '@lucide/svelte/icons/lock';
	import CircleAlert from '@lucide/svelte/icons/circle-alert';
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
	import Logo from '#lib/shell/Logo.svelte';
	import Section from './Section.svelte';
	import Demo from './Demo.svelte';
	import {
		catIcons,
		demoSchema,
		paletteItems,
		sampleRows,
		sections,
		swatchGroups,
		targetsByCat,
		tintTable
	} from './demo-data.js';

	// ---- page switches ----
	let cat = $state<Category | undefined>(undefined);
	let theme = $state<ThemePreference>('system');
	let current = $state('colour');

	$effect(() => {
		const q = new URLSearchParams(location.search);
		const t = q.get('theme');
		if (t === 'light' || t === 'dark') {
			setThemePreference(t, false);
			theme = t;
		}
		const c = q.get('cat');
		if (c && CATEGORIES.some((x) => x.id === c)) cat = c as Category;
		const onHash = () => (current = location.hash.slice(1) || 'colour');
		onHash();
		window.addEventListener('hashchange', onHash);
		return () => window.removeEventListener('hashchange', onHash);
	});

	// ---- overlays ----
	let modalOpen = $state(false);
	let confirmOpen = $state(false);
	let paletteOpen = $state(false);
	let overlayPreview = $state<number | null>(null);
	let lastChoice = $state('');

	function showOverlay() {
		overlayPreview = 3;
		setTimeout(() => (overlayPreview = null), 2500);
	}

	// ---- queue demo (local state stands in for the real queue store) ----
	let rows = $state<QueueRowData[]>(sampleRows());
	const patch = (id: string, p: Partial<QueueRowData>) => {
		const r = rows.find((x) => x.id === id);
		if (r) Object.assign(r, p);
	};
	const extCat: Record<string, Category> = {
		pdf: 'documents', docx: 'documents', md: 'documents', html: 'documents', txt: 'documents',
		png: 'images', jpg: 'images', jpeg: 'images', webp: 'images', heic: 'images', svg: 'images', gif: 'images', avif: 'images',
		mp3: 'audio', wav: 'audio', ogg: 'audio', flac: 'audio', m4a: 'audio',
		mp4: 'video', webm: 'video', mov: 'video',
		csv: 'data', json: 'data', yaml: 'data', xml: 'data', xlsx: 'data'
	};
	function addFiles(files: PickedFile[]) {
		for (const { file, relativePath } of files) {
			const ext = (file.name.split('.').pop() ?? '').toLowerCase();
			const c = extCat[ext];
			const targets = c ? targetsByCat[c] : [];
			rows.push({
				id: crypto.randomUUID(),
				name: relativePath || file.name,
				size: file.size,
				type: ext.toUpperCase() || 'FILE',
				cat: c,
				target: targets[0]?.value ?? '',
				targets,
				status: c ? 'queued' : 'unsupported',
				error: c ? undefined : 'No converter reads this file type yet.'
			});
		}
		toaster.success(`Added ${files.length} file${files.length === 1 ? '' : 's'} to the queue`);
	}

	// ---- form demo values ----
	let email = $state('');
	let quality = $state(82);
	let demoOptions = $state<Record<string, unknown>>({});
	let bitrate = $state(192);
	let autoDl = $state(true);
	let stripExif = $state(false);
	let fmt = $state('webp');
	let filters = $state({ documents: true, images: false, audio: false, video: true, data: false });

	function onPick(item: PaletteItem) {
		lastChoice = item.label;
		toaster.info(`Opened “${item.label}”`);
	}

	const toastBurst = () => {
		toaster.success('report.md is ready', { title: 'Converted' });
		toaster.info('3 files are waiting for a target format');
		toaster.error('IMG_2041.HEIC could not be read. The file may be damaged.', { title: 'Conversion failed' });
		toaster.info('A fourth toast waits until one closes');
	};
</script>

<svelte:head>
	<title>Design system · Univerter</title>
	<meta name="robots" content="noindex" />
</svelte:head>

{#snippet logo()}
	<a class="logo" href="/" aria-label="Univerter home">
		<Logo size={32} />
		<span class="logo-word">Univerter</span>
	</a>
{/snippet}

{#snippet side()}
	<Sidebar items={sections} {current} label="Design system sections" heading="Design system">
		{#snippet header()}{@render logo()}{/snippet}
		{#snippet footer()}
			<p class="side-note"><Icon icon={Lock} size={14} /> Runs in this browser. Nothing is uploaded.</p>
		{/snippet}
	</Sidebar>
{/snippet}

{#snippet top()}
	<TopBar onsearch={() => (paletteOpen = true)}>
		{#snippet logo()}<span class="top-logo">{@render logoSmall()}</span>{/snippet}
	</TopBar>
{/snippet}

{#snippet logoSmall()}
	<a class="logo" href="/" aria-label="Univerter home"><Logo size={32} /></a>
{/snippet}

<AppShell sidebar={side} topbar={top} {cat}>
	<div class="page">
		<!-- ===== hero + switches ===== -->
		<header class="hero">
			<p class="u-label">Univerter · soft tactile · v1.2</p>
			<h1 class="u-display">Design system</h1>
			<p class="u-lead">Cream paper, warm ink, pastel categories. Soft by default, with three hard-offset touches: the primary button, keycaps and the focus ring.</p>
			<div class="switches">
				<div class="switch">
					<span class="u-label" id="theme-l">Theme</span>
					<ThemeToggle compact={false} bind:value={theme} />
				</div>
				<div class="switch">
					<span class="u-label" id="cat-l">Category tint</span>
					<div class="chips" role="group" aria-labelledby="cat-l">
						<FilterChip exclusive selected={cat === undefined} onchange={() => (cat = undefined)}>None</FilterChip>
						{#each CATEGORIES as c (c.id)}
							<FilterChip exclusive cat={c.id} selected={cat === c.id} onchange={() => (cat = c.id)}>{c.label}</FilterChip>
						{/each}
					</div>
				</div>
			</div>
		</header>

		<!-- ===== colour ===== -->
		<Section id="colour" title="Colour" lead="Live tokens for the current theme. Category tints are fixed per theme; pastels are never mixed into the dark paper.">
			{#each swatchGroups as g (g.title)}
				<div class="sw-group">
					<h3 class="h-sm">{g.title}</h3>
					<ul class="swatches">
						{#each g.items as s (s.token)}
							<li class="swatch">
								<span class="chipcol" style:background="var({s.token})" style:color={s.text ? `var(${s.text})` : 'var(--color-ink)'}>Aa</span>
								<code>{s.token}</code>
								<span class="u-subtle">{s.note}</span>
							</li>
						{/each}
					</ul>
				</div>
			{/each}
			<div class="sw-group">
				<h3 class="h-sm">Category tints, both themes</h3>
				<p class="u-muted small">Pastel · tint (large areas) · tint-strong (drag-over, selected rows). Ink text shown on each.</p>
				<div class="tints">
					<div class="tint-row tint-head u-label" aria-hidden="true"><span></span><span>Light</span><span>Dark</span></div>
					{#each tintTable as t (t.name)}
						<div class="tint-row">
							<span class="tint-name">{t.name}</span>
							<div class="tint-set light-set">
								{#each t.light as hex, i (i)}<span style:background={hex} title={hex}>{['pastel', 'tint', 'strong'][i]}</span>{/each}
							</div>
							<div class="tint-set dark-set">
								{#each t.dark as hex, i (i)}<span style:background={hex} title={hex} class:on-pastel={i === 0}>{['pastel', 'tint', 'strong'][i]}</span>{/each}
							</div>
						</div>
					{/each}
				</div>
			</div>
		</Section>

		<!-- ===== type ===== -->
		<Section id="type" title="Typography" lead="Bricolage Grotesque (variable, 200–800) for display and body; IBM Plex Mono for file names, sizes and keycaps.">
			<div class="type">
				<p class="u-display">Convert anything.</p>
				<p class="spec">Display · 800 · clamp(44–88px) · −0.04em · 0.92</p>
				<h1>Tool page title</h1>
				<p class="spec">h1 · 44px · 800</p>
				<h2>Section heading</h2>
				<p class="spec">h2 · 30px · 800</p>
				<h3>Card title</h3>
				<p class="spec">h3 · 22px · 700</p>
				<p class="u-lead">Lead paragraph. Your files stay on this device while they convert.</p>
				<p>Body text at 16px with 1.55 leading. <a href="#type">Links are teal</a> and underlined.</p>
				<p class="u-muted">Muted text for secondary details.</p>
				<p class="u-subtle small">Subtle text for captions and hints.</p>
				<p class="u-mono">quarterly-report.pdf · 4.6 MB</p>
				<p class="u-label">Small uppercase label</p>
			</div>
		</Section>

		<!-- ===== buttons ===== -->
		<Section id="buttons" title="Buttons" lead="Primary sits on a pastel slab in the page's category colour and sinks into it when pressed. Forced states use demo classes.">
			<div class="grid-states">
				{#each ['primary', 'secondary', 'ghost', 'danger'] as const as v (v)}
					<Demo label={v} wide>
						<Button variant={v}>Default</Button>
						<Button variant={v} demoState="hover">Hover</Button>
						<Button variant={v} demoState="active">Active</Button>
						<Button variant={v} demoState="focus">Focus</Button>
						<Button variant={v} disabled>Disabled</Button>
						<Button variant={v} loading>Loading</Button>
					</Demo>
				{/each}
				<Demo label="Sizes" wide>
					<Button variant="primary" size="sm">Small</Button>
					<Button variant="primary">Medium</Button>
					<Button variant="primary" size="lg">Large</Button>
				</Demo>
				<Demo label="With icons, and as a link" wide>
					<Button variant="primary" icon={Play}>Convert all</Button>
					<Button variant="secondary" icon={Download}>Download all (.zip)</Button>
					<Button variant="ghost" iconRight={ArrowRight}>All converters</Button>
					<Button variant="danger" icon={Trash2}>Clear queue</Button>
					<Button href="#buttons" variant="secondary" iconRight={ArrowRight}>Link button</Button>
				</Demo>
				<Demo label="Icon buttons: ghost, secondary, danger, pressed, focus, disabled, small" wide>
					<IconButton icon={Settings} label="Settings" />
					<IconButton icon={Copy} label="Copy" variant="secondary" />
					<IconButton icon={Trash2} label="Remove" variant="danger" />
					<IconButton icon={Star} label="Favourite" pressed />
					<IconButton icon={Settings} label="Settings (hover)" demoState="hover" />
					<IconButton icon={Settings} label="Settings (focus)" demoState="focus" />
					<IconButton icon={Settings} label="Settings (disabled)" disabled />
					<IconButton icon={Download} label="Download" size="sm" variant="secondary" />
				</Demo>
			</div>
		</Section>

		<!-- ===== chips ===== -->
		<Section id="chips" title="Chips" lead="Static chips label things. Filter chips toggle (aria-pressed); selected = ink fill and a check, never colour alone.">
			<div class="grid-states">
				<Demo label="Chip tones" wide>
					<Chip>Neutral</Chip>
					<Chip tone="cat">Category</Chip>
					<Chip tone="ink">Ink</Chip>
					<Chip tone="lock" icon={Lock}>On-device</Chip>
					<Chip tone="success" icon={Sparkles}>Ready</Chip>
					<Chip tone="danger" icon={CircleAlert}>Failed</Chip>
					<Chip tone="warning" icon={TriangleAlert}>Large file</Chip>
					<Chip mono size="sm">ZIP</Chip>
					{#each CATEGORIES as c, i (c.id)}<Chip mono size="sm" tone="cat" cat={c.id}>{['PDF', 'PNG', 'MP3', 'MP4', 'CSV'][i]}</Chip>{/each}
				</Demo>
				<Demo label="Filter chips: off, on, with count, hover, focus, disabled" wide>
					{#each CATEGORIES as c, i (c.id)}
						<FilterChip cat={c.id} bind:selected={filters[c.id]} count={[7, 12, 5, 6, 4][i]}>{c.label}</FilterChip>
					{/each}
					<FilterChip demoState="hover">Hover</FilterChip>
					<FilterChip demoState="focus">Focus</FilterChip>
					<FilterChip disabled>Disabled</FilterChip>
				</Demo>
			</div>
		</Section>

		<!-- ===== cards ===== -->
		<Section id="cards" title="Cards" lead="Soft surfaces. Tool cards are links that lift on hover.">
			<div class="cards">
				<ToolCard href="#cards" cat="documents" icon={catIcons.documents} title="PDF to Markdown" description="Headings, lists, tables and formulas, rebuilt as clean Markdown." from={['PDF']} to={['MD']} badge="Flagship" />
				<ToolCard href="#cards" cat="images" icon={catIcons.images} title="HEIC to JPG" description="iPhone photos that open anywhere." from={['HEIC', 'HEIF']} to={['JPG', 'PNG']} demoState="hover" />
				<ToolCard href="#cards" cat="audio" icon={catIcons.audio} title="Audio converter" description="MP3, WAV, OGG, FLAC and M4A in any direction." from={['WAV']} to={['MP3']} demoState="focus" />
				<ToolCard href="#cards" cat="video" icon={catIcons.video} title="Video to GIF" description="Trim-free loops from short clips." from={['MP4', 'MOV']} to={['GIF']} />
				<ToolCard href="#cards" cat="data" icon={catIcons.data} title="CSV to JSON" description="Rows become an array of objects." from={['CSV']} to={['JSON']} />
				<Card>
					<h3 class="h-sm">Plain card</h3>
					<p class="u-muted small">Hairline, soft shadow, 18px radius.</p>
				</Card>
				<Card tint>
					<h3 class="h-sm">Tinted card</h3>
					<p class="u-muted small">Uses the current category tint.</p>
				</Card>
				<Card href="#cards" demoState="hover">
					<h3 class="h-sm">Clickable card</h3>
					<p class="u-muted small">Shown in its hover state.</p>
				</Card>
			</div>
		</Section>

		<!-- ===== forms ===== -->
		<Section id="forms" title="Form controls" lead="Control borders meet 3:1. Text fields focus with a hard-offset shadow; everything else gets the ring.">
			<div class="forms">
				<TextField label="Default" placeholder="name@example.com" bind:value={email} hint="Hints sit under the field." />
				<TextField label="Focused (forced)" value="report.md" demoState="focus" />
				<TextField label="Error" value="1-3-" error="Use a page range like 1-3, 5." />
				<TextField label="Disabled" value="Not editable" disabled />
				<Select label="Output format" options={targetsByCat.images} bind:value={fmt} hint="Per file or for all files of a type." />
				<Select label="Disabled select" options={targetsByCat.images} value="png" disabled />
				<Slider label="Quality" bind:value={quality} unit="%" unitLabel="percent" min={10} max={100} />
				<Slider label="Bitrate" bind:value={bitrate} unit=" kbps" unitLabel="kilobits per second" min={64} max={320} step={32} hint="Higher sounds better and makes bigger files." />
				<div class="stack">
					<Toggle label="Download each file when done" bind:checked={autoDl} />
					<Toggle label="Strip photo metadata" description="Removes location and camera details." bind:checked={stripExif} />
					<Toggle label="Focused (forced)" demoState="focus" />
					<Toggle label="Disabled" disabled checked />
				</div>
				<div class="stack">
					<Checkbox label="Checked" checked />
					<Checkbox label="Unchecked" />
					<Checkbox label="Indeterminate" indeterminate />
					<Checkbox label="Focused (forced)" demoState="focus" />
					<Checkbox label="Disabled" disabled />
				</div>
			</div>
			<Demo label="OptionsForm: rendered from a converter's OptionSchema" wide>
				<div class="optform">
					<OptionsForm schema={demoSchema} label="Demo options" onchange={(v) => (demoOptions = v)} />
					<pre class="u-mono optout">{JSON.stringify(demoOptions)}</pre>
				</div>
			</Demo>
		</Section>

		<!-- ===== progress ===== -->
		<Section id="progress" title="Progress" lead="Rounded pills. Soft stripes move while working and stop under reduced motion.">
			<div class="forms">
				<ProgressBar value={0} label="Waiting" showLabel />
				<ProgressBar value={0.35} label="Converting week-06-notes.pdf" showLabel />
				<ProgressBar value={1} label="Done" showLabel tone="success" />
				<ProgressBar label="Loading the PDF engine" showLabel />
				<ProgressBar value={0.6} label="Category tone" showLabel tone="cat" />
				<ProgressBar value={0.8} label="Small" size="sm" showLabel />
			</div>
		</Section>

		<!-- ===== drop ===== -->
		<Section id="drop" title="Drop zone" lead="Drop files, a folder, or paste. Files dropped anywhere on this page join the queue below.">
			<div class="drops">
				<Demo label="Idle (live: try it)">
					<div class="fill"><DropZone onfiles={addFiles} listenPaste /></div>
				</Demo>
				<Demo label="Drag-over (forced)">
					<div class="fill"><DropZone onfiles={addFiles} dragging /></div>
				</Demo>
				<Demo label="Full-page overlay (contained preview)" wide>
					<div class="overlay-demo">
						<p class="u-muted">The page underneath.</p>
						<DropOverlay onfiles={addFiles} preview={12} contained />
					</div>
					<Button variant="secondary" onclick={showOverlay}>Show full-page overlay</Button>
				</Demo>
			</div>
		</Section>

		<!-- ===== queue ===== -->
		<Section id="queue" title="Batch queue" lead="Every status, per-row target format, and batch actions. Narrow containers stack rows into cards.">
			<QueueTable
				{rows}
				onselect={(id, v) => patch(id, { selected: v })}
				onselectall={(v) => rows.forEach((r) => (r.selected = v))}
				ontarget={(id, t) => patch(id, { target: t })}
				onapplytype={(type, t) => rows.forEach((r) => r.type === type && r.status !== 'done' && (r.target = t))}
				onremove={(id) => (rows = rows.filter((r) => r.id !== id))}
				onretry={(id) => patch(id, { status: 'queued', error: undefined })}
				oncancel={(id) => patch(id, { status: 'cancelled', progress: undefined })}
				ondownload={(id) => toaster.success(`Downloaded ${rows.find((r) => r.id === id)?.name}`)}
				onfallback={(id) => patch(id, { status: 'converting', progress: 0.05 })}
			>
				{#snippet actions()}
					<Button variant="primary" size="sm" icon={Play}>Convert all</Button>
					<Button variant="ghost" size="sm" icon={Square}>Cancel all</Button>
					<Button variant="secondary" size="sm" icon={Download}>Download all (.zip)</Button>
					<Button variant="secondary" size="sm" icon={FolderDown}>Save to folder…</Button>
				{/snippet}
			</QueueTable>
			<div class="narrow">
				<p class="u-label">Same table in a 390px container</p>
				<QueueTable rows={rows.slice(0, 3)} />
			</div>
			<Demo label="Empty">
				<div class="fill"><QueueTable rows={[]} /></div>
			</Demo>
		</Section>

		<!-- ===== overlays ===== -->
		<Section id="overlays" title="Overlays" lead="Native dialogs: focus moves in, Esc closes, focus returns to the button that opened them.">
			<div class="grid-states">
				<Demo label="Modal" wide>
					<Button variant="secondary" onclick={() => (modalOpen = true)}>Open modal</Button>
					<Button variant="danger" onclick={() => (confirmOpen = true)}>Open confirm</Button>
				</Demo>
				<Demo label="Command palette (or press ⌘K / Ctrl+K)" wide>
					<Button variant="secondary" onclick={() => (paletteOpen = true)}>Open command palette</Button>
					{#if lastChoice}<span class="u-muted small">Last choice: {lastChoice}</span>{/if}
				</Demo>
				<Demo label="Toasts (max 3 visible, pause on hover or focus; under the top bar on phones)" wide>
					<Button variant="secondary" onclick={() => toaster.success('report.md is ready', { title: 'Converted' })}>Success</Button>
					<Button variant="secondary" onclick={() => toaster.error('This PDF is password-protected.', { title: 'Could not convert' })}>Error</Button>
					<Button variant="secondary" onclick={() => toaster.info('Copied to clipboard')}>Info</Button>
					<Button variant="ghost" onclick={toastBurst}>Burst of 4</Button>
				</Demo>
			</div>
		</Section>

		<!-- ===== misc ===== -->
		<Section id="misc" title="Keys, badges and tiles" lead="Keycaps carry a small hard shadow. The on-device badge is always visible and explains itself.">
			<div class="grid-states">
				<Demo label="Keycaps">
					<span class="keys"><Kbd label="Command">⌘</Kbd><Kbd>K</Kbd></span>
					<span class="keys"><Kbd>Ctrl</Kbd><Kbd>V</Kbd></span>
					<Kbd>Esc</Kbd>
					<Kbd label="Enter">↵</Kbd>
				</Demo>
				<Demo label="On-device badge (click it)">
					<OnDeviceBadge align="start" />
				</Demo>
				<Demo label="Theme toggle (compact)">
					<ThemeToggle bind:value={theme} />
				</Demo>
				<Demo label="Spinner">
					<Spinner size={20} />
					<span class="u-muted small">Decorative; pair it with aria-busy.</span>
				</Demo>
				<Demo label="Icon tiles">
					{#each CATEGORIES as c (c.id)}<IconTile icon={catIcons[c.id]} cat={c.id} size="lg" />{/each}
					<IconTile icon={catIcons.documents} cat="documents" size="xl" tilt />
				</Demo>
				<Demo label="Skip link">
					<span class="u-muted small">Press Tab at the top of the page to see it.</span>
				</Demo>
				<Demo label="Logo mark (slab follows the page's category)">
					<Logo size={28} />
					<Logo size={48} />
					{#each CATEGORIES as c (c.id)}<span data-cat={c.id}><Logo size={48} /></span>{/each}
				</Demo>
				<Demo label="Sidebar: the current category lists its tools (desktop; hidden in the tab bar)" wide>
					<div class="sb-demo">
						<Sidebar
							label="Sidebar demo"
							current="images"
							currentChild="heic-to-jpg"
							items={[
								{ id: 'images', label: 'Images', href: '#misc', icon: catIcons.images, cat: 'images', count: 3, children: [
									{ id: 'heic-to-jpg', label: 'HEIC to JPG', href: '#misc' },
									{ id: 'png-to-webp', label: 'PNG to WebP', href: '#misc' },
									{ id: 'svg-to-png', label: 'SVG to PNG', href: '#misc' }
								] },
								{ id: 'audio', label: 'Audio', href: '#misc', icon: catIcons.audio, cat: 'audio', count: 20 }
							]}
						/>
					</div>
				</Demo>
			</div>
		</Section>

		<footer class="foot u-subtle small">Univerter design system. Every component is in <code>packages/ui</code>.</footer>
	</div>
</AppShell>

<Modal bind:open={modalOpen} title="Conversion settings" description="These apply to every PDF in this batch.">
	<div class="stack">
		<Select label="Markdown flavour" options={[{ value: 'gfm', label: 'GitHub (GFM)' }, { value: 'cm', label: 'CommonMark' }]} value="gfm" />
		<TextField label="Page range" placeholder="All pages" hint="For example 1-3, 5" />
		<Toggle label="Include images" />
	</div>
	{#snippet footer()}
		<Button variant="ghost" onclick={() => (modalOpen = false)}>Cancel</Button>
		<Button variant="primary" onclick={() => (modalOpen = false)}>Save</Button>
	{/snippet}
</Modal>

<Modal bind:open={confirmOpen} size="sm" title="Clear the queue?" description="This removes all 8 files from the list. Converted files you already downloaded stay on your device.">
	{#snippet footer()}
		<Button variant="ghost" onclick={() => (confirmOpen = false)}>Keep files</Button>
		<Button variant="danger" onclick={() => (confirmOpen = false)}>Clear queue</Button>
	{/snippet}
</Modal>

<CommandPalette bind:open={paletteOpen} items={paletteItems} groups={['Recent', 'Converters', 'Categories']} onselect={onPick} footerNote="Runs locally" />
<DropOverlay onfiles={addFiles} preview={overlayPreview} />
<Toaster />

<style>
	.page {
		max-width: var(--layout-max);
		margin: 0 auto;
		padding: var(--space-8) var(--layout-gutter) var(--space-16);
	}
	.hero {
		display: grid;
		gap: var(--space-4);
		padding: var(--space-10) var(--space-8);
		margin-bottom: var(--space-8);
		background: var(--color-cat-tint);
		border: var(--border);
		border-radius: var(--radius-xl);
		box-shadow: var(--shadow-sm);
	}
	.hero .u-lead {
		max-width: 52ch;
	}
	.switches {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-6);
		margin-top: var(--space-4);
	}
	.switch {
		display: grid;
		gap: var(--space-2);
		align-content: start;
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
	}
	.h-sm {
		font-size: var(--text-lg);
		font-weight: var(--weight-bold);
	}
	.small {
		font-size: var(--text-sm);
	}
	.spec {
		font-family: var(--font-mono);
		font-size: var(--text-xs);
		color: var(--color-ink-subtle);
		margin-bottom: var(--space-4);
	}
	.type {
		display: grid;
		gap: var(--space-2);
		min-width: 0;
		overflow-wrap: anywhere;
	}
	/* swatches */
	.sw-group {
		display: grid;
		gap: var(--space-3);
	}
	.swatches {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
		gap: var(--space-3);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.swatch {
		display: grid;
		gap: 2px;
		font-size: var(--text-xs);
	}
	.swatch code {
		font-size: var(--text-xs);
		overflow-wrap: anywhere;
	}
	.chipcol {
		display: grid;
		place-items: center;
		height: 64px;
		margin-bottom: var(--space-1);
		border: var(--border-strong);
		border-radius: var(--radius);
		font-family: var(--font-display);
		font-size: var(--text-xl);
		font-weight: var(--weight-display);
	}
	.tints {
		display: grid;
		gap: var(--space-2);
	}
	.tint-row {
		display: grid;
		grid-template-columns: 8rem 1fr 1fr;
		align-items: center;
		gap: var(--space-3);
	}
	.tint-head {
		padding-bottom: 0;
	}
	.tint-name {
		font-weight: var(--weight-semibold);
		font-size: var(--text-sm);
	}
	.tint-set {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		overflow: hidden;
		border: var(--border-strong);
		border-radius: var(--radius);
	}
	/* fixed swatch text colours: these rows show both themes at once regardless of the page theme */
	.tint-set span {
		display: grid;
		place-items: center;
		height: 44px;
		font-size: var(--text-xs);
		font-weight: var(--weight-semibold);
	}
	.light-set span { color: #1e1b16; }
	.dark-set span { color: #efe8da; }
	.dark-set span.on-pastel { color: #16130f; }
	/* buttons and states */
	.grid-states {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr));
		gap: var(--space-6);
	}
	.keys {
		display: inline-flex;
	}
	.cards {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(15rem, 1fr));
		gap: var(--space-4);
	}
	.optform {
		display: grid;
		gap: var(--space-3);
		width: 100%;
	}
	.optout {
		margin: 0;
		padding: var(--space-2) var(--space-3);
		border-radius: var(--radius-sm);
		background: var(--color-bg-2);
		font-size: var(--text-xs);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	.forms {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(16rem, 1fr));
		gap: var(--space-6) var(--space-8);
		align-items: start;
	}
	.stack {
		display: grid;
		gap: var(--space-3);
		align-content: start;
	}
	.drops {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(20rem, 1fr));
		gap: var(--space-6);
	}
	.fill {
		width: 100%;
		min-width: 0;
	}
	.overlay-demo {
		position: relative;
		width: 100%;
		height: 22rem;
		padding: var(--space-4);
		overflow: hidden;
		border: var(--border);
		border-radius: var(--radius-lg);
		background: var(--color-bg-2);
	}
	.narrow {
		display: grid;
		gap: var(--space-2);
		max-width: 390px;
	}
	.foot {
		padding-top: var(--space-12);
	}
	/* logo */
	.logo {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		color: var(--color-ink);
		text-decoration: none;
	}
	.sb-demo {
		/* a containing block, so the phone tab bar stays inside the specimen instead of fixing to the viewport */
		transform: translateZ(0);
		width: min(100%, 17rem);
		height: 15rem;
		overflow: hidden;
		border: var(--border);
		border-radius: var(--radius);
	}
	.logo-word {
		font-family: var(--font-display);
		font-size: var(--text-xl);
		font-weight: var(--weight-display);
		letter-spacing: var(--tracking-heading);
	}
	.top-logo {
		display: none;
	}
	.side-note {
		display: flex;
		gap: var(--space-2);
		align-items: flex-start;
		font-size: var(--text-xs);
		color: var(--color-ink-muted);
	}
	@media (max-width: 47.99rem) {
		.top-logo { display: inline-flex; }
		.hero { padding: var(--space-6) var(--space-5); }
		.tint-row { grid-template-columns: 1fr; gap: var(--space-1); }
		.tint-head { display: none; }
	}
</style>
