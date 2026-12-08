/**
 * The registry collects every ConverterSpec. Routes, search, category pages and "convert to…" menus are all
 * generated from it, so adding a converter means adding a spec, nothing else.
 */
import type { AnyConverterSpec } from './converter.ts';
import { FORMATS, slugFor, type Category, type FormatId } from './formats.ts';
import { validateSchema } from './options.ts';

/** One `/convert/<slug>/` page: a concrete from → to pair served by a converter. */
export interface RouteEntry {
	/** e.g. "heic-to-jpg", "pdf-to-markdown". */
	readonly slug: string;
	readonly converterId: string;
	readonly from: FormatId;
	readonly to: FormatId;
	/** e.g. "HEIC to JPG". */
	readonly title: string;
	readonly category: Category;
}

export class RegistryError extends Error {
	override readonly name = 'RegistryError';
}

const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export class Registry {
	readonly #specs = new Map<string, AnyConverterSpec>();
	readonly #routes = new Map<string, RouteEntry>();

	constructor(specs: Iterable<AnyConverterSpec> = []) {
		for (const s of specs) this.register(s);
	}

	/** Adds a spec after validating it. Throws RegistryError on duplicates or malformed specs. */
	register(spec: AnyConverterSpec): void {
		const problems: string[] = [];
		if (!ID_PATTERN.test(spec.id)) problems.push('id must be kebab-case');
		if (this.#specs.has(spec.id)) problems.push('duplicate id');
		if (spec.from.length === 0) problems.push('"from" is empty');
		for (const f of [...spec.from, spec.to]) if (!Object.hasOwn(FORMATS, f)) problems.push(`unknown format "${f}"`);
		if (typeof spec.engine !== 'function') problems.push('"engine" must be a lazy loader function');
		problems.push(...validateSchema(spec.options));
		if (problems.length) throw new RegistryError(`Converter "${spec.id}": ${problems.join('; ')}`);

		const newRoutes: RouteEntry[] = [];
		for (const from of spec.hidden ? [] : spec.from) {
			if (from === spec.to) continue; // same-format "converters" (e.g. image re-encode) get no pair route
			const slug = `${slugFor(from)}-to-${slugFor(spec.to)}`;
			const existing = this.#routes.get(slug);
			if (existing) throw new RegistryError(`Converter "${spec.id}": route /convert/${slug}/ already belongs to "${existing.converterId}"`);
			newRoutes.push({
				slug,
				converterId: spec.id,
				from,
				to: spec.to,
				title: `${FORMATS[from].label} to ${FORMATS[spec.to].label}`,
				category: spec.category
			});
		}
		this.#specs.set(spec.id, spec);
		for (const r of newRoutes) this.#routes.set(r.slug, r);
	}

	/** Every listed converter (hidden ones excluded): category pages, search, sitemap. */
	all(): readonly AnyConverterSpec[] {
		return [...this.#specs.values()].filter((s) => !s.hidden);
	}

	/** Every converter including hidden (dev) ones. */
	allIncludingHidden(): readonly AnyConverterSpec[] {
		return [...this.#specs.values()];
	}

	get(id: string): AnyConverterSpec | undefined {
		return this.#specs.get(id);
	}

	/** Like `get` but throws, for code paths where a missing converter is a bug. */
	require(id: string): AnyConverterSpec {
		const s = this.#specs.get(id);
		if (!s) throw new RegistryError(`Unknown converter "${id}"`);
		return s;
	}

	byCategory(category: Category): readonly AnyConverterSpec[] {
		return this.all().filter((s) => s.category === category);
	}

	/** Every converter that accepts this input format (for the per-file "convert to…" menu). */
	convertersFor(from: FormatId): readonly AnyConverterSpec[] {
		return this.allIncludingHidden().filter((s) => s.from.includes(from));
	}

	/** Output formats reachable from an input format, in registration order, without duplicates. */
	targetsFor(from: FormatId): readonly FormatId[] {
		return [...new Set(this.convertersFor(from).map((s) => s.to))];
	}

	/** The converter for an exact pair, if any. If several match, the first registered wins. */
	find(from: FormatId, to: FormatId): AnyConverterSpec | undefined {
		return this.allIncludingHidden().find((s) => s.to === to && s.from.includes(from));
	}

	/** All `/convert/<slug>/` pages, for prerendering (`entries()`), the sitemap and search. */
	routes(): readonly RouteEntry[] {
		return [...this.#routes.values()];
	}

	route(slug: string): RouteEntry | undefined {
		return this.#routes.get(slug);
	}

	/** Every input format any converter accepts (for the file picker's `accept` attribute). */
	acceptedFormats(): readonly FormatId[] {
		return [...new Set(this.all().flatMap((s) => s.from))];
	}
}
