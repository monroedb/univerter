// Univerter design system (docs/DECISIONS.md D8, reference: docs/design-system.md).
// Import the global stylesheet once in the root layout: `import '@univerter/ui/styles.css'`.

// layout
export { default as AppShell } from './components/AppShell.svelte';
export { default as Sidebar, type NavItem, type NavChild } from './components/Sidebar.svelte';
export { default as TopBar } from './components/TopBar.svelte';
export { default as SkipLink } from './components/SkipLink.svelte';

// actions and display
export { default as Button } from './components/Button.svelte';
export { default as IconButton } from './components/IconButton.svelte';
export { default as Card } from './components/Card.svelte';
export { default as ToolCard } from './components/ToolCard.svelte';
export { default as Chip } from './components/Chip.svelte';
export { default as FilterChip } from './components/FilterChip.svelte';
export { default as Icon } from './components/Icon.svelte';
export { default as IconTile } from './components/IconTile.svelte';
export { default as Kbd } from './components/Kbd.svelte';
export { default as Spinner } from './components/Spinner.svelte';
export { default as ProgressBar } from './components/ProgressBar.svelte';
export { default as OnDeviceBadge } from './components/OnDeviceBadge.svelte';
export { default as ThemeToggle } from './components/ThemeToggle.svelte';

// forms
export { default as Select } from './components/Select.svelte';
export { default as TextField } from './components/TextField.svelte';
export { default as Toggle } from './components/Toggle.svelte';
export { default as Slider } from './components/Slider.svelte';
export { default as Checkbox } from './components/Checkbox.svelte';
export { default as OptionsForm } from './components/OptionsForm.svelte';

// files and queue
export { default as DropZone } from './components/DropZone.svelte';
export { default as DropOverlay } from './components/DropOverlay.svelte';
export { default as QueueTable } from './components/QueueTable.svelte';
export { default as QueueRow } from './components/QueueRow.svelte';
export type { QueueRowData, QueueStatus, QueueCallbacks, QueueSuggestion, UnsupportedKind } from './components/queue-types.js';

// overlays
export { default as Modal } from './components/Modal.svelte';
export { default as CommandPalette, type PaletteItem } from './components/CommandPalette.svelte';
export { default as Toaster } from './components/Toaster.svelte';
export { default as Toast } from './components/Toast.svelte';
export { toaster, MAX_VISIBLE_TOASTS, type ToastItem, type ToastInput, type ToastVariant } from './toast.svelte.js';

// helpers (Category, CATEGORIES and formatBytes live in @univerter/core; import them from there)
export { type IconComponent, type Option, type PickedFile } from './lib/types.js';
export { splitForMiddleTruncate } from './lib/format.js';
export { fuzzyFilter, fuzzyScore, type Searchable } from './lib/fuzzy.js';
export { filesFromDataTransfer, filesFromInput, filesFromClipboard, dragHasFiles } from './lib/files.js';
export {
	getThemePreference,
	setThemePreference,
	watchThemePreference,
	THEME_CHANGE_EVENT,
	THEME_STORAGE_KEY,
	type ThemePreference
} from './lib/theme.js';
export { isApplePlatform } from './lib/platform.js';
export { wrapTab } from './lib/focus.js';
