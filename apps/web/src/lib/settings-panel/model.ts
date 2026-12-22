/**
 * The Settings panel's sections and rows, as plain data: the panel renders them, and search matches a row's name and
 * description. No Svelte, no storage, so it is easy to test.
 */
import { CATEGORIES, FORMATS, type Category, type FormatId } from '@univerter/core';

export type SectionId = 'general' | 'formats' | 'appearance' | 'privacy' | 'updates' | 'about';

export interface Section {
	readonly id: SectionId;
	readonly label: string;
}

const SECTIONS: readonly Section[] = [
	{ id: 'general', label: 'General' },
	{ id: 'formats', label: 'Formats' },
	{ id: 'appearance', label: 'Appearance' },
	{ id: 'privacy', label: 'Privacy' },
	{ id: 'updates', label: 'Updates' },
	{ id: 'about', label: 'About' }
];

/** The sections shown: Updates only exists in the Mac app. */
export function sectionsFor(desktop: boolean): readonly Section[] {
	return SECTIONS.filter((s) => desktop || s.id !== 'updates');
}

export interface Entry {
	/** Unique per row; format rows are `format:<id>`. */
	readonly id: string;
	readonly section: SectionId;
	/** Card heading the row sits under (Formats groups by category). */
	readonly group?: string;
	readonly name: string;
	readonly description: string;
}

/** Input formats whose output can be chosen (more than one converter), grouped by category in catalogue order. */
export function formatGroups(targetsFor: (f: FormatId) => readonly unknown[], accepted: readonly FormatId[]): { category: Category; label: string; formats: FormatId[] }[] {
	return CATEGORIES.map((c) => ({
		category: c.id,
		label: c.label,
		formats: accepted.filter((f) => FORMATS[f].category === c.id && targetsFor(f).length > 1)
	})).filter((g) => g.formats.length > 0);
}

/** The description line of a format row: its file extensions, e.g. ".heic, .heif files". */
export const formatDescription = (f: FormatId): string => `${FORMATS[f].extensions.map((e) => `.${e}`).join(', ')} files`;

/** Every row of the panel, for search. */
export function entries(o: { desktop: boolean; groups: ReturnType<typeof formatGroups> }): Entry[] {
	const list: Entry[] = [
		{ id: 'auto-download', section: 'general', name: "Download each file when it's done", description: 'Save each result as soon as it is converted, instead of waiting for Download all.' },
		{ id: 'concurrency', section: 'general', name: 'Files at once', description: 'How many files convert at the same time. More can be faster, but uses more memory.' },
		...o.groups.flatMap((g) =>
			g.formats.map((f): Entry => ({ id: `format:${f}`, section: 'formats', group: g.label, name: FORMATS[f].label, description: formatDescription(f) }))
		),
		{ id: 'reset-options', section: 'formats', name: 'Converter options', description: 'Quality, page ranges, OCR and the other choices each converter remembers.' },
		{ id: 'theme', section: 'appearance', name: 'Theme', description: "System follows your device's light or dark setting." },
		{ id: 'on-device', section: 'privacy', name: 'Your files stay on this device', description: 'Every conversion runs here. Nothing is uploaded, and there is no analytics.' },
		{ id: 'recent', section: 'privacy', name: 'Recent converters', description: 'The last few converters you used, shown first in search. Never file names.' },
		{ id: 'privacy-page', section: 'privacy', name: 'Privacy details', description: 'What runs where and what is stored on this device.' }
	];
	if (o.desktop) {
		list.push(
			{ id: 'auto-updates', section: 'updates', name: 'Check for updates automatically', description: 'Once a day, Univerter asks GitHub whether a newer version exists. It always asks before installing.' },
			{ id: 'check-now', section: 'updates', name: 'Check for updates', description: 'Ask GitHub now whether a newer version exists.' }
		);
	}
	list.push(
		{ id: 'about', section: 'about', name: 'Univerter', description: 'Free, private file conversion. Open source under the MIT licence.' },
		{ id: 'website', section: 'about', name: 'Website', description: 'univerter.app: the same converter in any browser.' },
		{ id: 'source', section: 'about', name: 'Source code', description: 'On GitHub. Issues and suggestions are welcome.' },
		{ id: 'coffee', section: 'about', name: 'Buy Me a Coffee', description: 'Univerter is free with no ads. A coffee helps keep it that way.' }
	);
	if (!o.desktop) list.push({ id: 'mac-app', section: 'about', name: 'Mac app', description: 'The same converter as a free Mac app that works offline from the first launch.' });
	return list;
}

const fold = (s: string) =>
	s
		.normalize('NFD')
		.replace(/\p{Diacritic}/gu, '')
		.toLowerCase();

/** Rows whose name or description contains every word of the query (case and accents ignored). Empty query: none. */
export function search(list: readonly Entry[], query: string): Entry[] {
	const words = fold(query).split(/\s+/).filter(Boolean);
	if (!words.length) return [];
	return list.filter((e) => {
		const text = fold(`${e.name} ${e.description}`);
		return words.every((w) => text.includes(w));
	});
}
