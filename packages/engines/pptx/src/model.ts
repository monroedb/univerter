/**
 * The slide model the reader builds from PresentationML: shapes with their position (points, top-down, slide
 * origin), paragraphs with resolved bullet / level / run styles, tables, pictures, charts and SmartArt text.
 */

export interface Box {
	x0: number;
	y0: number;
	x1: number;
	y1: number;
}

export interface RunStyle {
	b: boolean;
	i: boolean;
	u: boolean;
	/** Font size in points. */
	sz: number;
	/** `a:rPr@baseline` in thousandths of a percent: > 0 superscript, < 0 subscript. */
	baseline: number;
	/** Latin typeface (theme fonts resolved). */
	font: string;
	/** Proofing language ("en-US", "fr-FR"). */
	lang?: string;
}

export type Run =
	| { kind: 'text'; text: string; style: RunStyle; href?: string }
	| { kind: 'break' }
	/** An equation (OMML): already linear Markdown / plain text. */
	| { kind: 'math'; md: string; txt: string; style: RunStyle };

export interface Bullet {
	kind: 'none' | 'char' | 'auto';
	/** `a:buAutoNum@type`, e.g. "arabicPeriod". */
	scheme?: string;
	startAt?: number;
}

export interface Para {
	runs: Run[];
	/** Outline level 0–8. */
	lvl: number;
	bullet: Bullet;
}

/** A placeholder's type ("title", "ctrTitle", "subTitle", "body", "obj", "dt", "ftr", "sldNum", "pic"…) and index. */
export interface Placeholder {
	type: string;
	idx?: string;
}

export interface Cell {
	paras: Para[];
	gridSpan: number;
	rowSpan: number;
	/** A cell covered by a merge (`hMerge` / `vMerge`): rendered empty. */
	merged: boolean;
}

export interface SmartItem {
	text: Run[];
	depth: number;
}

export type Shape = (
	| { kind: 'text'; box: Box; ph?: Placeholder; paras: Para[]; z: number; name: string }
	| {
			kind: 'picture';
			box: Box;
			ph?: Placeholder;
			z: number;
			/** Part name of the picture's image ("ppt/media/image3.png"), if any. */
			media?: string;
			/** Crop (`a:srcRect`, fractions 0–1 of the image from each edge). */
			crop?: { l: number; t: number; r: number; b: number };
			alt?: string;
			/** An OLE object's programme id ("Equation.3", "Excel.Sheet.8"): the picture is its preview. */
			ole?: string;
			/** An OLE object's embedded data part ("ppt/embeddings/oleObject1.bin"). */
			oleData?: string;
	  }
	| { kind: 'table'; box: Box; rows: Cell[][]; z: number }
	| { kind: 'chart'; box: Box; title: string; z: number }
	| { kind: 'diagram'; box: Box; items: SmartItem[]; z: number }
	/** A line, connector or arrow (never content; it tells where a drawing is, for its labels). */
	| { kind: 'line'; box: Box; z: number }
) & {
	/** The top-level group shape it was drawn in (groups are flattened into slide coordinates). */
	group?: number;
};

export interface Slide {
	/** 1-based position in the deck (hidden slides count). */
	num: number;
	part: string;
	hidden: boolean;
	shapes: Shape[];
	/** Speaker notes paragraphs (notes body placeholders only). */
	notes: Para[];
}

export interface Deck {
	width: number;
	height: number;
	slides: Slide[];
}

export const PLACEHOLDERS_DROPPED = new Set(['dt', 'ftr', 'sldNum', 'hdr', 'sldImg']);
export const isTitle = (ph: Placeholder | undefined) => !!ph && (ph.type === 'title' || ph.type === 'ctrTitle');
