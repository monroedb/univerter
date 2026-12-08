/**
 * Plain data passed between the extraction layer (pdf.js adapter, `extract.ts`) and the layout / Markdown layers
 * (pure TypeScript, no pdf.js). Coordinates are in PDF points in a top-down page space: (0, 0) is the top-left
 * corner of the visible page, `y` grows downwards (pdf.js viewport at scale 1, so page rotation is applied).
 */

export interface FontInfo {
	/** PostScript name without the subset prefix, e.g. "Carlito-Bold", "SymbolMT". */
	readonly name: string;
	readonly bold: boolean;
	readonly italic: boolean;
	/** Monospace by name (Courier, Consolas, "Mono"...). pdf.js's own flag is unreliable. */
	readonly mono: boolean;
	/** Symbol / Wingdings / OpenSymbol family: glyph codes go through the Symbol map. */
	readonly symbol: boolean;
}

/** One positioned run of text as pdf.js reports it (already mapped to real Unicode where possible). */
export interface TextItem {
	readonly str: string;
	/** Left edge of the run. */
	readonly x: number;
	/** Baseline. */
	readonly y: number;
	/** Advance width of the run. */
	readonly w: number;
	/** Font size (vertical scale of the text matrix). */
	readonly size: number;
	readonly font: FontInfo;
	/**
	 * Tagged PDFs: id of the structure element (P, LBody, H1, TD…) that contains this run, unique per page.
	 * Runs with the same tag belong to one paragraph; different tags are different paragraphs.
	 */
	readonly tag?: number;
	/** Role of that structure element ("P", "LBody", "Lbl", "H2"…). */
	readonly role?: string;
	/** Tagged PDFs: the run sits inside a table (an enclosing Table / TR / TD / TH element). */
	readonly cell?: boolean;
	/** Language declared on that element or an enclosing one below the document root (`/Lang`, BCP 47). */
	readonly lang?: string;
	/** A rebuilt equation (`math.ts`): already-rendered Markdown and plain text that replace `str` on output. */
	readonly math?: MathText;
}

export interface MathText {
	readonly md: string;
	readonly txt: string;
	/** A low-confidence equation (`*[Equation]*`): its id and region, so "Include images" can render it (iteration 4). */
	readonly id?: string;
	readonly box?: Box;
}

/** Axis-aligned rectangle, top-down coordinates. */
export interface Box {
	x0: number;
	y0: number;
	x1: number;
	y1: number;
}

export interface PageData {
	/** 1-based page number in the document. */
	readonly num: number;
	readonly width: number;
	readonly height: number;
	readonly items: readonly TextItem[];
	/** Painted raster images (merged when they touch), after the per-page operator cap. */
	readonly images: readonly Box[];
	/** Small painted shapes (≤ 9 pt, roughly square): candidates for vector list bullets. */
	readonly marks?: readonly Box[];
	/** Each painted picture's own box (identical boxes merged, touching ones kept apart): template logos (iteration 4.3). */
	readonly imageParts?: readonly Box[];
	/** True when the page had more image operators than we examine one by one. */
	readonly imageOpsCapped?: boolean;
	/**
	 * Thin axis-aligned painted segments (stroked lines, hairline fills, rectangle edges): table rulings, underlines,
	 * fraction bars. `h` = horizontal (width ≫ height), `v` = vertical.
	 */
	readonly rules?: readonly Rule[];
	/** Filled rectangles bigger than a rule (cell shading, text-box fills), not page backgrounds. */
	readonly fills?: readonly Box[];
	/** Link annotations with an external URL (never fetched; only written into the Markdown). */
	readonly links?: readonly LinkBox[];
	/** Upright glyphs with exact positions (equation rebuilding). */
	readonly glyphs?: readonly Glyph[];
	/** Language declared on the page's structure root (the Document element), if any. */
	readonly lang?: string;
	/** Tables rebuilt from a table screenshot's OCR words (iteration 4): rows × columns × the cell's items. */
	readonly ocrTables?: readonly OcrTable[];
}

export interface OcrTable {
	readonly box: Box;
	readonly cells: readonly (readonly (readonly TextItem[])[])[];
}

/** One positioned glyph (viewport coordinates), used to rebuild equations where pdf.js merges runs. */
export interface Glyph {
	readonly ch: string;
	readonly x0: number;
	readonly x1: number;
	/** Baseline. */
	readonly y: number;
	readonly size: number;
	readonly font: FontInfo;
}

export interface Rule extends Box {
	readonly dir: 'h' | 'v';
}

export interface LinkBox {
	readonly box: Box;
	readonly url: string;
}

export type Flavor = 'gfm' | 'commonmark';
export type PageBreaks = 'none' | 'hr';

export interface RenderOptions {
	readonly target: 'md' | 'txt';
	readonly flavor: Flavor;
	readonly pageBreaks: PageBreaks;
	/** Figure id → relative image path ("images/figure-1.png") when "Include images" is on. */
	readonly figureImages?: ReadonlyMap<string, string>;
	/** Equation id → relative image path ("images/equation-1.png"): unread equations rendered (iteration 4). */
	readonly equationImages?: ReadonlyMap<string, string>;
	/**
	 * Iteration 4.1: image credit lines follow "Include images" (`images: true` keeps them after their picture,
	 * otherwise they are left out). Undefined: credit lines are ordinary text (the switch is off).
	 */
	readonly credits?: { images: boolean };
}
