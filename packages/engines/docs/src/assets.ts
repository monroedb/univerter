/**
 * Where the documents engine loads its runtime files from. pdf.js's worker, CMaps, standard fonts, WASM decoders
 * and ICC profiles are copied into the app at /engines/pdfjs/ (see apps/web/scripts/copy-engine-assets.mjs and the
 * pdf-md engine's engine-assets.json). Tests point these elsewhere with `configureDocsAssets`.
 * (PDF fonts for Markdown → PDF are Vite `?url` assets instead: see fonts.generated.ts.)
 */
export interface DocsAssets {
	/** pdf.js worker script (module). */
	pdfjsWorker: string;
	/** Folders, with a trailing slash. */
	pdfjsCMaps: string;
	pdfjsStandardFonts: string;
	pdfjsWasm: string;
	pdfjsIccs: string;
}

const PDFJS_BASE = '/engines/pdfjs/';
let assets: DocsAssets = {
	pdfjsWorker: `${PDFJS_BASE}pdf.worker.min.mjs`,
	pdfjsCMaps: `${PDFJS_BASE}cmaps/`,
	pdfjsStandardFonts: `${PDFJS_BASE}standard_fonts/`,
	pdfjsWasm: `${PDFJS_BASE}wasm/`,
	pdfjsIccs: `${PDFJS_BASE}iccs/`
};

export function configureDocsAssets(overrides: Partial<DocsAssets>): void {
	assets = { ...assets, ...overrides };
}

/** Asset URLs made absolute (pdf.js's own worker resolves relative URLs against its script, not our page). */
export function docsAssets(): DocsAssets {
	const base = typeof self !== 'undefined' && self.location ? self.location.href : 'http://localhost/';
	const abs = (u: string) => new URL(u, base).href;
	return {
		pdfjsWorker: abs(assets.pdfjsWorker),
		pdfjsCMaps: abs(assets.pdfjsCMaps),
		pdfjsStandardFonts: abs(assets.pdfjsStandardFonts),
		pdfjsWasm: abs(assets.pdfjsWasm),
		pdfjsIccs: abs(assets.pdfjsIccs)
	};
}
