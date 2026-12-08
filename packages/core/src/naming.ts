/**
 * Output naming: keep the original base name (`report.pdf` → `report.md`), make names safe on every OS, and
 * resolve collisions across a batch (`report (1).md`).
 */
import type { OutputFile } from './converter.ts';

const RESERVED_WINDOWS = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const MAX_NAME = 180;

/** Split "a.tar.gz" → { base: "a.tar", ext: "gz" }. Dotfiles (".env") have no extension. */
export function splitName(name: string): { base: string; ext: string } {
	const dot = name.lastIndexOf('.');
	if (dot <= 0 || dot === name.length - 1) return { base: name, ext: '' };
	return { base: name.slice(0, dot), ext: name.slice(dot + 1) };
}

/** Make one path segment safe for Windows, macOS, Linux and zip readers. */
export function sanitizeFileName(name: string): string {
	let s = name
		.normalize('NFC')
		// eslint-disable-next-line no-control-regex
		.replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, '_')
		.replace(/[. ]+$/g, '')
		.trim();
	if (!s || s === '.' || s === '..') s = 'file';
	const { base, ext } = splitName(s);
	if (RESERVED_WINDOWS.test(base)) s = `_${s}`;
	if (s.length > MAX_NAME) {
		const keep = ext ? MAX_NAME - ext.length - 1 : MAX_NAME;
		s = ext ? `${base.slice(0, keep)}.${ext}` : s.slice(0, MAX_NAME);
	}
	return s;
}

/** "report.pdf" + "md" → "report.md". */
export function replaceExtension(name: string, ext: string): string {
	const leaf = name.split(/[/\\]/).pop() ?? name;
	const { base } = splitName(leaf);
	return sanitizeFileName(ext ? `${base}.${ext}` : base);
}

/** Sanitize every segment of a relative POSIX path and drop "." / ".." / empty segments. */
export function sanitizeRelativePath(path: string): string {
	return path
		.split(/[/\\]+/)
		.filter((seg) => seg && seg !== '.' && seg !== '..')
		.map(sanitizeFileName)
		.join('/');
}

/**
 * Hands out unique names within one namespace (a zip, a target folder). Case-insensitive, because macOS and
 * Windows file systems are. `allocate("report.md")` → "report.md", then "report (1).md", "report (2).md"…
 */
export class NameAllocator {
	readonly #taken = new Set<string>();

	constructor(existing: Iterable<string> = []) {
		for (const n of existing) this.#taken.add(n.toLowerCase());
	}

	has(name: string): boolean {
		return this.#taken.has(name.toLowerCase());
	}

	/** Reserve `name` (sanitized), or the first free "name (n).ext" variant. */
	allocate(name: string): string {
		return this.#allocate(name, true);
	}

	/** Like `allocate` for a folder name: "my.notes" collides to "my.notes (1)", not "my (1).notes". */
	allocateFolder(name: string): string {
		return this.#allocate(name, false);
	}

	#allocate(name: string, hasExtension: boolean): string {
		const clean = sanitizeRelativePath(name) || 'file';
		const slash = clean.lastIndexOf('/');
		const dir = slash >= 0 ? clean.slice(0, slash + 1) : '';
		const leaf = clean.slice(slash + 1);
		const { base, ext } = hasExtension ? splitName(leaf) : { base: leaf, ext: '' };
		let candidate = clean;
		for (let n = 1; this.#taken.has(candidate.toLowerCase()); n++) {
			candidate = `${dir}${base} (${n})${ext ? `.${ext}` : ''}`;
		}
		this.#taken.add(candidate.toLowerCase());
		return candidate;
	}
}

export interface PlannedOutput {
	/** Final relative path in the download (zip entry or file under the chosen folder). */
	readonly path: string;
	readonly file: OutputFile;
}

/**
 * Decide where one input's outputs go. A single output becomes a top-level file named after the engine's path
 * (normally `<input base>.<ext>`); several outputs go into a folder named after the input, keeping the engine's
 * relative layout (`lecture/lecture.md`, `lecture/images/figure-1.png`). `folderPrefix` mirrors a dropped folder
 * structure (e.g. "photos/2024/").
 */
export function planOutputs(
	inputName: string,
	outputs: readonly OutputFile[],
	names: NameAllocator,
	folderPrefix = ''
): PlannedOutput[] {
	const prefix = folderPrefix ? `${sanitizeRelativePath(folderPrefix)}/` : '';
	if (outputs.length === 1) {
		const only = outputs[0]!;
		return [{ path: names.allocate(prefix + sanitizeRelativePath(only.path)), file: only }];
	}
	const folder = names.allocateFolder(prefix + splitName(sanitizeFileName(inputName.split(/[/\\]/).pop() ?? inputName)).base);
	const inner = new NameAllocator();
	return outputs.map((file) => ({ path: `${folder}/${inner.allocate(sanitizeRelativePath(file.path))}`, file }));
}
