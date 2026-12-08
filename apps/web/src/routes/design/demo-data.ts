// Sample data for the /design style guide only.
import type { Category, OptionSchema } from '@univerter/core';
import type { NavItem, Option, PaletteItem, QueueRowData } from '@univerter/ui';
import FileText from '@lucide/svelte/icons/file-text';
import ImageIcon from '@lucide/svelte/icons/image';
import AudioLines from '@lucide/svelte/icons/audio-lines';
import Video from '@lucide/svelte/icons/video';
import Database from '@lucide/svelte/icons/database';
import Palette from '@lucide/svelte/icons/palette';
import TypeIcon from '@lucide/svelte/icons/type';
import MousePointerClick from '@lucide/svelte/icons/mouse-pointer-click';
import Tag from '@lucide/svelte/icons/tag';
import LayoutGrid from '@lucide/svelte/icons/layout-grid';
import SlidersHorizontal from '@lucide/svelte/icons/sliders-horizontal';
import Loader from '@lucide/svelte/icons/loader';
import Upload from '@lucide/svelte/icons/upload';
import ListChecks from '@lucide/svelte/icons/list-checks';
import Layers from '@lucide/svelte/icons/layers';
import Keyboard from '@lucide/svelte/icons/keyboard';

export const catIcons = { documents: FileText, images: ImageIcon, audio: AudioLines, video: Video, data: Database };

export const sections: NavItem[] = [
	{ id: 'colour', label: 'Colour', short: 'Colour', href: '#colour', icon: Palette, cat: 'images' },
	{ id: 'type', label: 'Typography', short: 'Type', href: '#type', icon: TypeIcon, cat: 'documents' },
	{ id: 'buttons', label: 'Buttons', short: 'Buttons', href: '#buttons', icon: MousePointerClick, cat: 'audio' },
	{ id: 'chips', label: 'Chips', short: 'Chips', href: '#chips', icon: Tag, cat: 'video' },
	{ id: 'cards', label: 'Cards', short: 'Cards', href: '#cards', icon: LayoutGrid, cat: 'data' },
	{ id: 'forms', label: 'Form controls', short: 'Forms', href: '#forms', icon: SlidersHorizontal, cat: 'images' },
	{ id: 'progress', label: 'Progress', short: 'Progress', href: '#progress', icon: Loader, cat: 'documents' },
	{ id: 'drop', label: 'Drop zone', short: 'Drop', href: '#drop', icon: Upload, cat: 'audio' },
	{ id: 'queue', label: 'Batch queue', short: 'Queue', href: '#queue', icon: ListChecks, cat: 'video' },
	{ id: 'overlays', label: 'Overlays', short: 'Overlays', href: '#overlays', icon: Layers, cat: 'data' },
	{ id: 'misc', label: 'Keys and badges', short: 'Keys', href: '#misc', icon: Keyboard }
];

const docTargets: Option[] = [
	{ value: 'md', label: 'Markdown' },
	{ value: 'txt', label: 'Plain text' },
	{ value: 'png', label: 'PNG pages' }
];
const imgTargets: Option[] = [
	{ value: 'webp', label: 'WebP' },
	{ value: 'jpg', label: 'JPG' },
	{ value: 'png', label: 'PNG' },
	{ value: 'avif', label: 'AVIF' }
];
const audioTargets: Option[] = [
	{ value: 'mp3', label: 'MP3' },
	{ value: 'ogg', label: 'OGG' },
	{ value: 'flac', label: 'FLAC' }
];
const videoTargets: Option[] = [
	{ value: 'webm', label: 'WebM' },
	{ value: 'gif', label: 'GIF' },
	{ value: 'mp3', label: 'MP3 (audio)' }
];
const dataTargets: Option[] = [
	{ value: 'json', label: 'JSON' },
	{ value: 'yaml', label: 'YAML' },
	{ value: 'xml', label: 'XML' }
];
export const targetsByCat: Record<Category, Option[]> = {
	documents: docTargets,
	images: imgTargets,
	audio: audioTargets,
	video: videoTargets,
	data: dataTargets
};

export function sampleRows(): QueueRowData[] {
	return [
		{ id: 'r1', name: 'quarterly-report-final-v3 (approved by finance).pdf', size: 4_821_331, type: 'PDF', cat: 'documents', target: 'md', targets: docTargets, status: 'converting', progress: 0.62, selected: true },
		{ id: 'r2', name: 'week-06-notes.pdf', size: 12_400_112, type: 'PDF', cat: 'documents', target: 'md', targets: docTargets, status: 'queued' },
		{ id: 'r3', name: 'IMG_2041.HEIC', size: 3_120_554, type: 'HEIC', cat: 'images', target: 'jpg', targets: imgTargets, status: 'done', outputSize: 1_204_993 },
		{ id: 'r4', name: 'screenshot 2026-11-30 at 09.41.12.png', size: 884_120, type: 'PNG', cat: 'images', target: 'webp', targets: imgTargets, status: 'failed', error: 'The file ended early. It may be damaged or still downloading.' },
		{ id: 'r5', name: 'interview-raw.m4a', size: 48_330_000, type: 'M4A', cat: 'audio', target: 'mp3', targets: audioTargets, status: 'cancelled' },
		{ id: 'r6', name: 'drone-flyover-4k.mov', size: 612_000_000, type: 'MOV', cat: 'video', target: 'webm', targets: videoTargets, status: 'needs-fallback', fallbackBytes: 31_457_280 },
		{ id: 'r7', name: 'customers.csv', size: 52_812, type: 'CSV', cat: 'data', target: 'json', targets: dataTargets, status: 'converting' },
		{ id: 'r8', name: 'Thumbs.db', size: 7_680, type: 'DB', target: '', targets: [], status: 'unsupported', error: 'No converter reads this file type yet.' },
		{ id: 'r9', name: 'scans/2026/contract-signed.pdf', size: 2_120_440, type: 'PDF', cat: 'documents', target: 'md', targets: docTargets, status: 'probing' },
		{ id: 'r10', name: 'conference-keynote.pdf', size: 880_000_000, type: 'PDF', cat: 'documents', target: 'md', targets: docTargets, status: 'queued', note: 'Needs the fallback engine (~12 MB download)', warning: 'This file may be too large for this device (needs about 5.4 GB of memory).' },
		{ id: 'r11', name: 'week-07-notes.pdf', size: 9_800_120, type: 'PDF', cat: 'documents', target: 'md', targets: docTargets, status: 'converting', progress: 0.35, label: 'Page 14 of 40' }
	];
}

export const paletteItems: PaletteItem[] = [
	{ id: 'recent-1', group: 'Recent', label: 'PDF to Markdown', description: 'Headings, lists and tables kept', cat: 'documents', icon: FileText, meta: 'PDF → MD' },
	{ id: 'recent-2', group: 'Recent', label: 'HEIC to JPG', description: 'iPhone photos to JPG', cat: 'images', icon: ImageIcon, meta: 'HEIC → JPG' },
	{ id: 'c-pdf-txt', group: 'Converters', label: 'PDF to text', description: 'Plain text, reading order kept', cat: 'documents', icon: FileText, meta: 'PDF → TXT', keywords: ['pdf', 'txt'] },
	{ id: 'c-docx-md', group: 'Converters', label: 'Word to Markdown', description: 'DOCX documents to Markdown', cat: 'documents', icon: FileText, meta: 'DOCX → MD', keywords: ['docx', 'word'] },
	{ id: 'c-png-webp', group: 'Converters', label: 'PNG to WebP', description: 'Smaller images, same look', cat: 'images', icon: ImageIcon, meta: 'PNG → WEBP', keywords: ['png', 'webp'] },
	{ id: 'c-wav-mp3', group: 'Converters', label: 'WAV to MP3', description: 'Choose the bitrate', cat: 'audio', icon: AudioLines, meta: 'WAV → MP3', keywords: ['wav', 'mp3'] },
	{ id: 'c-mov-mp4', group: 'Converters', label: 'MOV to MP4', description: 'Plays everywhere', cat: 'video', icon: Video, meta: 'MOV → MP4', keywords: ['mov', 'mp4'] },
	{ id: 'c-csv-json', group: 'Converters', label: 'CSV to JSON', description: 'Rows to an array of objects', cat: 'data', icon: Database, meta: 'CSV → JSON', keywords: ['csv', 'json'] },
	{ id: 'cat-documents', group: 'Categories', label: 'Documents', description: 'PDF, Word, Markdown, HTML', cat: 'documents', icon: FileText },
	{ id: 'cat-images', group: 'Categories', label: 'Images', description: 'PNG, JPG, WebP, AVIF, HEIC, SVG', cat: 'images', icon: ImageIcon },
	{ id: 'cat-audio', group: 'Categories', label: 'Audio', description: 'MP3, WAV, OGG, FLAC, M4A', cat: 'audio', icon: AudioLines },
	{ id: 'cat-video', group: 'Categories', label: 'Video', description: 'MP4, WebM, MOV, GIF', cat: 'video', icon: Video },
	{ id: 'cat-data', group: 'Categories', label: 'Data', description: 'CSV, JSON, YAML, XML, XLSX', cat: 'data', icon: Database }
];

/** Token swatches. Live ones read CSS variables; the tint table repeats tokens.css values so both themes show at once. */
export const swatchGroups: { title: string; items: { token: string; note: string; text?: string }[] }[] = [
	{
		title: 'Paper and ink',
		items: [
			{ token: '--color-bg', note: 'Page paper' },
			{ token: '--color-bg-2', note: 'Sidebar, wells' },
			{ token: '--color-surface', note: 'Cards, bars' },
			{ token: '--color-field', note: 'Inputs' },
			{ token: '--color-ink', note: 'Text', text: '--color-bg' },
			{ token: '--color-ink-muted', note: 'Secondary text', text: '--color-bg' },
			{ token: '--color-ink-subtle', note: 'Captions', text: '--color-bg' },
			{ token: '--color-control', note: 'Control borders', text: '--color-bg' }
		]
	},
	{
		title: 'Accent and status',
		items: [
			{ token: '--color-accent', note: 'Links, focus', text: '--color-on-accent' },
			{ token: '--color-accent-soft', note: 'Default slab', text: '--color-on-cat' },
			{ token: '--color-lock', note: 'On-device', text: '--color-on-cat' },
			{ token: '--color-danger', note: 'Errors', text: '--color-on-danger' },
			{ token: '--color-danger-soft', note: 'Error fill' },
			{ token: '--color-success-soft', note: 'Success fill' },
			{ token: '--color-warning-soft', note: 'Warning fill' }
		]
	},
	{
		title: 'Category pastels',
		items: [
			{ token: '--color-cat-documents', note: 'Documents', text: '--color-on-cat' },
			{ token: '--color-cat-images', note: 'Images', text: '--color-on-cat' },
			{ token: '--color-cat-audio', note: 'Audio', text: '--color-on-cat' },
			{ token: '--color-cat-video', note: 'Video', text: '--color-on-cat' },
			{ token: '--color-cat-data', note: 'Data', text: '--color-on-cat' }
		]
	}
];

export const tintTable: { name: string; light: [string, string, string]; dark: [string, string, string] }[] = [
	{ name: 'Documents', light: ['#FBE38A', '#FEF7E0', '#FDF3CC'], dark: ['#E2CB62', '#2E2617', '#3D311A'] },
	{ name: 'Images', light: ['#FFB5CF', '#FFEDEF', '#FFE0E8'], dark: ['#E79AB8', '#2F1F28', '#432A38'] },
	{ name: 'Audio', light: ['#A8E6A1', '#ECF8E5', '#DCF4D5'], dark: ['#8FCB88', '#1F2A1F', '#2A3B29'] },
	{ name: 'Video', light: ['#A9D4FF', '#ECF4FA', '#DDEDFB'], dark: ['#8DB9E8', '#1B2431', '#253447'] },
	{ name: 'Data', light: ['#FFB98A', '#FFEEE0', '#FFE2CC'], dark: ['#E99D6A', '#30221A', '#45301F'] },
	{ name: 'None (teal)', light: ['#BDEDE4', '#F0F9F4', '#E5F7F0'], dark: ['#7FCFC2', '#172A27', '#203B37'] }
];

/** One field of every kind, for the OptionsForm specimen. */
export const demoSchema: OptionSchema = {
	fields: [
		{ kind: 'select', id: 'flavor', label: 'Markdown flavour', default: 'gfm', choices: [{ value: 'gfm', label: 'GitHub (GFM)' }, { value: 'commonmark', label: 'CommonMark' }] },
		{ kind: 'number', id: 'quality', label: 'Quality', default: 85, min: 1, max: 100, unit: '%', control: 'slider' },
		{ kind: 'number', id: 'width', label: 'Max width', default: 0, min: 16, max: 8000, unit: 'px', control: 'input', optional: true, help: 'Empty keeps the original size.' },
		{ kind: 'boolean', id: 'images', label: 'Include images', default: true, help: 'Saves pictures into an images/ folder.' },
		{ kind: 'text', id: 'pages', label: 'Pages', default: '', placeholder: 'All pages, or e.g. 1-3, 5', pattern: '\\s*\\d+\\s*(-\\s*\\d*\\s*)?(,\\s*\\d+\\s*(-\\s*\\d*\\s*)?)*', advanced: true },
		{ kind: 'multiselect', id: 'sheets', label: 'Sheets', default: ['s1'], choices: [{ value: 's1', label: 'Sheet 1' }, { value: 's2', label: 'Sheet 2' }], advanced: true },
		{ kind: 'number', id: 'dpi', label: 'Image resolution', default: 150, min: 72, max: 300, step: 6, unit: 'dpi', control: 'input', visibleWhen: { field: 'images', equals: true } }
	]
};
