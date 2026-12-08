/**
 * PresentationML → slide model. Reads the slide order from `presentation.xml`, each slide's shape tree (groups
 * flattened into slide coordinates), and resolves what the slide itself does not say from its layout and master:
 * a placeholder's position, and each paragraph's bullet and run style (slide paragraph → shape list style → layout
 * placeholder → master placeholder → master text styles → presentation defaults). Layout and master shapes are never
 * content (logos, footers, background art).
 */
import { linearMath } from './omml.ts';
import { relType, type PptxPackage } from './package.ts';
import type { Box, Bullet, Cell, Deck, Para, Placeholder, Run, RunStyle, Shape, Slide, SmartItem } from './model.ts';
import { alternate, child, children, find, findAll, num, path, textOf, type XNode } from './xml.ts';

const EMU = 12700;
const URI_TABLE = 'http://schemas.openxmlformats.org/drawingml/2006/table';
const URI_CHART = 'http://schemas.openxmlformats.org/drawingml/2006/chart';
const URI_CHARTEX = 'http://schemas.microsoft.com/office/drawing/2014/chartex';
const URI_DIAGRAM = 'http://schemas.openxmlformats.org/drawingml/2006/diagram';
const URI_OLE = 'http://schemas.openxmlformats.org/presentationml/2006/ole';

/** Markup-compatibility namespaces we can read (equations, 2010+ shape extensions); never VML. */
const understood = (req: string) => req.split(/\s+/).every((p) => ['a14', 'p14', 'p15', 'a16', 'p16', 'asvg', 'm', 'thm15', 'p159', 'aink'].includes(p));

/** 2D transform from a group's child space to slide space. */
interface Xf {
	sx: number;
	sy: number;
	tx: number;
	ty: number;
}
const IDENTITY: Xf = { sx: 1, sy: 1, tx: 0, ty: 0 };

function xfrmBox(x: XNode | undefined): { off: [number, number]; ext: [number, number]; chOff?: [number, number]; chExt?: [number, number] } | null {
	if (!x) return null;
	const off = child(x, 'a:off');
	const ext = child(x, 'a:ext');
	if (!off || !ext) return null;
	const chOff = child(x, 'a:chOff');
	const chExt = child(x, 'a:chExt');
	return {
		off: [num(off, 'x', 0), num(off, 'y', 0)],
		ext: [num(ext, 'cx', 0), num(ext, 'cy', 0)],
		...(chOff && chExt ? { chOff: [num(chOff, 'x', 0), num(chOff, 'y', 0)] as [number, number], chExt: [num(chExt, 'cx', 0), num(chExt, 'cy', 0)] as [number, number] } : {})
	};
}

function apply(t: Xf, x: number, y: number): [number, number] {
	return [t.tx + x * t.sx, t.ty + y * t.sy];
}

function boxFrom(t: Xf, off: [number, number], ext: [number, number]): Box {
	const [x0, y0] = apply(t, off[0], off[1]);
	const [x1, y1] = apply(t, off[0] + ext[0], off[1] + ext[1]);
	return { x0: Math.min(x0, x1) / EMU, y0: Math.min(y0, y1) / EMU, x1: Math.max(x0, x1) / EMU, y1: Math.max(y0, y1) / EMU };
}

/* ---------------------------------------------------------------- styles */

interface Theme {
	major: string;
	minor: string;
}

/** Where a shape's text styles come from, most specific first (after the paragraph's own pPr). */
interface StyleChain {
	/** `a:lstStyle`-like containers holding `a:lvlNpPr` children. */
	lists: XNode[];
	theme: Theme;
}

const levelPPr = (list: XNode, lvl: number) => child(list, `a:lvl${lvl + 1}pPr`);

function bulletOf(pPrs: readonly (XNode | undefined)[]): Bullet {
	for (const p of pPrs) {
		if (!p) continue;
		if (child(p, 'a:buNone')) return { kind: 'none' };
		const auto = child(p, 'a:buAutoNum');
		if (auto) return { kind: 'auto', scheme: auto.a.type ?? 'arabicPeriod', startAt: num(auto, 'startAt', 1) };
		const ch = child(p, 'a:buChar');
		// a blank bullet character (some themes' first level) draws nothing: not a bullet
		if (ch) return (ch.a.char ?? '').trim() ? { kind: 'char' } : { kind: 'none' };
		if (child(p, 'a:buBlip')) return { kind: 'char' };
	}
	return { kind: 'none' };
}

function resolveFont(face: string | undefined, theme: Theme): string | undefined {
	if (!face) return undefined;
	if (face.startsWith('+mj')) return theme.major;
	if (face.startsWith('+mn')) return theme.minor;
	return face;
}

/** A run's style: its own rPr, then the default run properties of each level in the chain. */
function runStyle(rPr: XNode | undefined, defs: readonly (XNode | undefined)[], theme: Theme): RunStyle & { cap?: string; sym?: string } {
	const all = [rPr, ...defs];
	const attr = (name: string) => {
		for (const d of all) if (d && d.a[name] !== undefined) return d.a[name];
		return undefined;
	};
	const font = (() => {
		for (const d of all) {
			const f = child(d, 'a:latin')?.a.typeface;
			if (f) return resolveFont(f, theme)!;
		}
		return theme.minor;
	})();
	const sym = (() => {
		for (const d of all) {
			const f = child(d, 'a:sym')?.a.typeface;
			if (f) return f;
		}
		return undefined;
	})();
	const flag = (name: string) => {
		const v = attr(name);
		return v === '1' || v === 'true';
	};
	const u = attr('u');
	const style: RunStyle & { cap?: string; sym?: string } = {
		b: flag('b'),
		i: flag('i'),
		u: !!u && u !== 'none',
		sz: Number(attr('sz') ?? 1800) / 100,
		baseline: Number(attr('baseline') ?? 0),
		font
	};
	const lang = rPr?.a.lang;
	if (lang) style.lang = lang;
	const cap = attr('cap');
	if (cap && cap !== 'none') style.cap = cap;
	if (sym) style.sym = sym;
	return style;
}

/* ---------------------------------------------------------------- text */

/** Symbol-encoded fonts: their plain ASCII letters are Greek / pictographs (the PDF engine maps the same fonts). */
export interface RawRunStyle extends RunStyle {
	cap?: string;
	sym?: string;
}

interface TextCtx {
	pkg: PptxPackage;
	part: string;
	chain: StyleChain;
}

function hrefOf(ctx: TextCtx, rPr: XNode | undefined): string | undefined {
	const h = child(rPr, 'a:hlinkClick');
	const id = h?.a['r:id'];
	if (!id) return undefined;
	const rel = ctx.pkg.rel(ctx.part, id);
	if (!rel?.external) return undefined;
	return /^(?:https?|mailto|ftp):/i.test(rel.target) ? rel.target : undefined;
}

function paraRuns(p: XNode, ctx: TextCtx, defs: readonly (XNode | undefined)[], out: Run[]): void {
	for (const c of p.c) {
		switch (c.n) {
			case 'a:r':
			case 'a:fld': {
				if (c.n === 'a:fld' && /^slidenum$/i.test(c.a.type ?? '')) break;
				const rPr = child(c, 'a:rPr');
				const style = runStyle(rPr, defs, ctx.chain.theme);
				let text = textOf(child(c, 'a:t'));
				if (style.cap === 'all') text = text.toUpperCase();
				if (!text) break;
				const href = hrefOf(ctx, rPr);
				out.push(href ? { kind: 'text', text, style, href } : { kind: 'text', text, style });
				break;
			}
			case 'a:br':
				out.push({ kind: 'break' });
				break;
			case 'mc:AlternateContent': {
				const pick = alternate(c, understood);
				if (!pick) break;
				const math = find(pick, 'm:oMathPara') ?? find(pick, 'm:oMath');
				if (math) {
					const m = linearMath(math);
					if (m.txt) out.push({ kind: 'math', md: m.md, txt: m.txt, style: runStyle(undefined, defs, ctx.chain.theme) });
				} else paraRuns(pick, ctx, defs, out);
				break;
			}
			case 'a14:m': {
				const math = find(c, 'm:oMathPara') ?? find(c, 'm:oMath');
				if (math) {
					const m = linearMath(math);
					if (m.txt) out.push({ kind: 'math', md: m.md, txt: m.txt, style: runStyle(undefined, defs, ctx.chain.theme) });
				}
				break;
			}
		}
	}
}

/** Paragraphs of a text body (`p:txBody`, `a:txBody`), with bullets and styles resolved through the chain. */
function readParas(body: XNode | undefined, ctx: TextCtx, opts: { bullets?: boolean } = {}): Para[] {
	if (!body) return [];
	const own = child(body, 'a:lstStyle');
	const lists = own ? [own, ...ctx.chain.lists] : ctx.chain.lists;
	const out: Para[] = [];
	for (const p of children(body, 'a:p')) {
		const pPr = child(p, 'a:pPr');
		const lvl = Math.max(0, Math.min(8, num(pPr, 'lvl', 0)));
		const levels = lists.map((l) => levelPPr(l, lvl));
		const bullet = opts.bullets === false ? { kind: 'none' as const } : bulletOf([pPr, ...levels]);
		const runs: Run[] = [];
		paraRuns(p, ctx, levels.map((l) => child(l, 'a:defRPr')), runs);
		out.push({ runs, lvl, bullet });
	}
	return out;
}

/* ---------------------------------------------------------------- placeholders */

interface PhShape {
	ph: Placeholder;
	node: XNode;
}

function phOf(node: XNode): Placeholder | undefined {
	const nv = node.c.find((c) => c.n.startsWith('p:nv'));
	const ph = path(nv, 'p:nvPr', 'p:ph');
	if (!ph) return undefined;
	const out: Placeholder = { type: ph.a.type ?? 'obj' };
	if (ph.a.idx !== undefined) out.idx = ph.a.idx;
	return out;
}

function placeholders(root: XNode | null): PhShape[] {
	const tree = path(root ?? undefined, 'p:cSld', 'p:spTree');
	const out: PhShape[] = [];
	const walk = (x: XNode | undefined) => {
		for (const c of x?.c ?? []) {
			if (c.n === 'p:grpSp') walk(c);
			else if (c.n === 'p:sp' || c.n === 'p:pic' || c.n === 'p:graphicFrame') {
				const ph = phOf(c);
				if (ph) out.push({ ph, node: c });
			}
		}
	};
	walk(tree);
	return out;
}

const masterType = (t: string) => (t === 'ctrTitle' ? 'title' : t === 'subTitle' || t === 'obj' || t === 'tbl' || t === 'chart' || t === 'dgm' || t === 'media' || t === 'clipArt' || t === 'pic' ? 'body' : t);

/** The layout placeholder a slide placeholder inherits from: same idx, else same type. */
function matchLayout(list: PhShape[], ph: Placeholder): PhShape | undefined {
	if (ph.idx !== undefined) {
		const byIdx = list.find((l) => l.ph.idx === ph.idx);
		if (byIdx) return byIdx;
	}
	return list.find((l) => l.ph.type === ph.type) ?? list.find((l) => masterType(l.ph.type) === masterType(ph.type) && (ph.type !== 'obj' || l.ph.idx === undefined || ph.idx === undefined));
}

/** The master placeholder: same type (ctrTitle → title, content types → body). */
function matchMaster(list: PhShape[], ph: Placeholder): PhShape | undefined {
	const t = masterType(ph.type);
	return list.find((l) => masterType(l.ph.type) === t);
}

/* ---------------------------------------------------------------- slides */

interface Template {
	layout: PhShape[];
	master: PhShape[];
	txStyles?: XNode;
	theme: Theme;
	defaults?: XNode;
}

function themeOf(pkg: PptxPackage, master: string): Theme {
	const rel = pkg.rels(master).find((r) => relType(r) === 'theme');
	const fonts = path(pkg.xml(rel?.target ?? '') ?? undefined, 'a:themeElements', 'a:fontScheme');
	return {
		major: path(fonts, 'a:majorFont', 'a:latin')?.a.typeface ?? 'Calibri Light',
		minor: path(fonts, 'a:minorFont', 'a:latin')?.a.typeface ?? 'Calibri'
	};
}

function chainFor(tpl: Template, ph: Placeholder | undefined): StyleChain {
	const lists: XNode[] = [];
	if (ph) {
		const lay = matchLayout(tpl.layout, ph);
		const layList = path(lay?.node, 'p:txBody', 'a:lstStyle');
		if (layList) lists.push(layList);
		const mas = matchMaster(tpl.master, lay?.ph ?? ph);
		const masList = path(mas?.node, 'p:txBody', 'a:lstStyle');
		if (masList) lists.push(masList);
		const t = masterType(ph.type);
		const style = child(tpl.txStyles, t === 'title' ? 'p:titleStyle' : t === 'body' ? 'p:bodyStyle' : 'p:otherStyle');
		if (style) lists.push(style);
	} else {
		const other = child(tpl.txStyles, 'p:otherStyle');
		if (other) lists.push(other);
	}
	if (tpl.defaults) lists.push(tpl.defaults);
	return { lists, theme: tpl.theme };
}

/** A placeholder's box: its own `a:xfrm`, else the layout's, else the master's. */
function phBox(tpl: Template, ph: Placeholder): ReturnType<typeof xfrmBox> {
	const lay = matchLayout(tpl.layout, ph);
	const fromNode = (n: XNode | undefined) => xfrmBox(path(n, 'p:spPr', 'a:xfrm') ?? path(n, 'p:xfrm'));
	return fromNode(lay?.node) ?? fromNode(matchMaster(tpl.master, lay?.ph ?? ph)?.node);
}

interface ShapeCtx {
	pkg: PptxPackage;
	part: string;
	tpl: Template;
	z: { n: number };
	out: Shape[];
	/** Top-level group numbering: the group being walked, and the next number. */
	group?: number;
	groups: { n: number };
}

/** Preset geometries that are lines, connectors or arrows. */
const LINE_GEOMS = /^(?:line|lineInv|straightConnector1|bentConnector[2-5]|curvedConnector[2-5]|(?:left|right|up|down|leftRight|upDown)Arrow|arc)$/;

function ownXfrm(node: XNode): ReturnType<typeof xfrmBox> {
	switch (node.n) {
		case 'p:graphicFrame':
			return xfrmBox(child(node, 'p:xfrm'));
		case 'p:grpSp':
			return xfrmBox(path(node, 'p:grpSpPr', 'a:xfrm'));
		default:
			return xfrmBox(path(node, 'p:spPr', 'a:xfrm'));
	}
}

function nameOf(node: XNode): string {
	const nv = node.c.find((c) => c.n.startsWith('p:nv'));
	return child(nv, 'p:cNvPr')?.a.name ?? '';
}

function altOf(node: XNode): string | undefined {
	const nv = node.c.find((c) => c.n.startsWith('p:nv'));
	const d = child(nv, 'p:cNvPr')?.a.descr;
	return d?.trim() ? d.trim() : undefined;
}

function blipOf(ctx: ShapeCtx, fill: XNode | undefined): { media?: string; crop?: { l: number; t: number; r: number; b: number } } {
	const blip = child(fill, 'a:blip');
	if (!blip) return {};
	// SVG pictures carry a PNG fallback in the blip itself; the SVG is an extension we do not need
	const id = blip.a['r:embed'] ?? blip.a['r:link'];
	const rel = ctx.pkg.rel(ctx.part, id);
	const media = rel && !rel.external ? rel.target : undefined;
	const src = child(fill, 'a:srcRect');
	const crop = src ? { l: num(src, 'l', 0) / 1e5, t: num(src, 't', 0) / 1e5, r: num(src, 'r', 0) / 1e5, b: num(src, 'b', 0) / 1e5 } : undefined;
	return { ...(media ? { media } : {}), ...(crop && (crop.l || crop.t || crop.r || crop.b) ? { crop } : {}) };
}

function walkTree(ctx: ShapeCtx, tree: XNode | undefined, xf: Xf): void {
	for (const node of tree?.c ?? []) {
		if (node.n === 'mc:AlternateContent') {
			const pick = alternate(node, understood);
			if (pick) walkTree(ctx, pick, xf);
			continue;
		}
		if (node.n === 'p:grpSp') {
			const g = ownXfrm(node);
			let inner = xf;
			if (g?.chOff && g.chExt) {
				const sx = g.chExt[0] ? g.ext[0] / g.chExt[0] : 1;
				const sy = g.chExt[1] ? g.ext[1] / g.chExt[1] : 1;
				// child (cx, cy) → group space: off + (c − chOff) × s → slide space through xf
				inner = { sx: xf.sx * sx, sy: xf.sy * sy, tx: xf.tx + xf.sx * (g.off[0] - g.chOff[0] * sx), ty: xf.ty + xf.sy * (g.off[1] - g.chOff[1] * sy) };
			}
			const from = ctx.out.length;
			const top = ctx.group === undefined;
			if (top) ctx.group = ctx.groups.n++;
			walkTree(ctx, node, inner);
			if (top) {
				for (const sh of ctx.out.slice(from)) sh.group = ctx.group;
				ctx.group = undefined;
			}
			continue;
		}
		if (node.n === 'p:cxnSp') {
			// connectors: lines that say where a drawing is
			const geo = ownXfrm(node);
			if (geo) ctx.out.push({ kind: 'line', box: boxFrom(xf, geo.off, geo.ext), z: ctx.z.n++ });
			continue;
		}
		if (node.n !== 'p:sp' && node.n !== 'p:pic' && node.n !== 'p:graphicFrame') continue;
		const ph = phOf(node);
		const geo = ownXfrm(node) ?? (ph ? phBox(ctx.tpl, ph) : null);
		const box = geo ? boxFrom(xf, geo.off, geo.ext) : { x0: 0, y0: 0, x1: 0, y1: 0 };
		const z = ctx.z.n++;
		const tctx: TextCtx = { pkg: ctx.pkg, part: ctx.part, chain: chainFor(ctx.tpl, ph) };
		if (node.n === 'p:sp') {
			const paras = readParas(child(node, 'p:txBody'), tctx);
			const hasText = paras.some((p) => p.runs.length);
			const fill = path(node, 'p:spPr', 'a:blipFill');
			const prst = path(node, 'p:spPr', 'a:prstGeom')?.a.prst ?? '';
			if (!hasText && LINE_GEOMS.test(prst) && geo) {
				ctx.out.push({ kind: 'line', box, z });
				continue;
			}
			if (!hasText && fill) {
				ctx.out.push({ kind: 'picture', box, z, ...blipOf(ctx, fill), ...(ph ? { ph } : {}), ...(altOf(node) ? { alt: altOf(node)! } : {}) });
				continue;
			}
			ctx.out.push({ kind: 'text', box, paras, z, name: nameOf(node), ...(ph ? { ph } : {}) });
			continue;
		}
		if (node.n === 'p:pic') {
			ctx.out.push({ kind: 'picture', box, z, ...blipOf(ctx, child(node, 'p:blipFill')), ...(ph ? { ph } : {}), ...(altOf(node) ? { alt: altOf(node)! } : {}) });
			continue;
		}
		// graphic frames: tables, charts, SmartArt, OLE objects
		const data = path(node, 'a:graphic', 'a:graphicData');
		const uri = data?.a.uri ?? '';
		if (uri === URI_TABLE) {
			const tbl = child(data, 'a:tbl');
			if (tbl) ctx.out.push({ kind: 'table', box, rows: readTable(tbl, tctx), z });
		} else if (uri === URI_CHART || uri === URI_CHARTEX) {
			const ref = find(data, 'c:chart') ?? find(data, 'cx:chart');
			const rel = ctx.pkg.rel(ctx.part, ref?.a['r:id']);
			ctx.out.push({ kind: 'chart', box, title: rel ? chartTitle(ctx.pkg.xml(rel.target)) : '', z });
		} else if (uri === URI_DIAGRAM) {
			const ids = find(data, 'dgm:relIds');
			const rel = ctx.pkg.rel(ctx.part, ids?.a['r:dm']);
			const items = rel ? smartArt(ctx.pkg.xml(rel.target), { ...tctx, part: rel.target }) : [];
			ctx.out.push({ kind: 'diagram', box, items, z });
		} else if (uri === URI_OLE) {
			let ole = child(data, 'p:oleObj');
			const alt = child(data, 'mc:AlternateContent');
			if (alt) ole = find(alternate(alt, understood), 'p:oleObj') ?? ole;
			const progId = ole?.a.progId ?? find(data, 'p:oleObj')?.a.progId ?? '';
			const pic = find(ole, 'p:pic');
			const dataRel = ctx.pkg.rel(ctx.part, ole?.a['r:id']);
			ctx.out.push({ kind: 'picture', box, z, ...blipOf(ctx, child(pic, 'p:blipFill')), ole: progId || 'OLE', ...(dataRel && !dataRel.external ? { oleData: dataRel.target } : {}), ...(altOf(node) ? { alt: altOf(node)! } : {}) });
		}
	}
}

function readTable(tbl: XNode, ctx: TextCtx): Cell[][] {
	const rows: Cell[][] = [];
	for (const tr of children(tbl, 'a:tr')) {
		const row: Cell[] = [];
		for (const tc of children(tr, 'a:tc')) {
			const merged = tc.a.hMerge === '1' || tc.a.hMerge === 'true' || tc.a.vMerge === '1' || tc.a.vMerge === 'true';
			row.push({ paras: readParas(child(tc, 'a:txBody'), { ...ctx, chain: { lists: [], theme: ctx.chain.theme } }, { bullets: false }), gridSpan: num(tc, 'gridSpan', 1), rowSpan: num(tc, 'rowSpan', 1), merged });
		}
		rows.push(row);
	}
	return rows;
}

/** A chart's title: its own rich text, else the single series' name (PowerPoint's automatic title). */
function chartTitle(root: XNode | null): string {
	if (!root) return '';
	const chart = child(root, 'c:chart') ?? find(root, 'cx:chart');
	const title = child(chart, 'c:title') ?? find(chart, 'cx:title');
	if (title) {
		const t = findAll(title, 'a:t')
			.map((x) => textOf(x))
			.join('')
			.replace(/\s+/g, ' ')
			.trim();
		if (t) return t;
	}
	if (child(chart, 'c:autoTitleDeleted')?.a.val === '1') return '';
	const series = findAll(chart, 'c:ser');
	if (series.length === 1) {
		const v = find(child(series[0], 'c:tx'), 'c:v');
		return textOf(v).trim();
	}
	return '';
}

/** SmartArt: the data model's text points as a tree (doc → nodes by `parOf` connections, in order). */
function smartArt(root: XNode | null, ctx: TextCtx): SmartItem[] {
	if (!root) return [];
	const pts = findAll(child(root, 'dgm:ptLst'), 'dgm:pt');
	const byId = new Map(pts.map((p) => [p.a.modelId ?? '', p]));
	const kids = new Map<string, Array<{ id: string; ord: number }>>();
	for (const c of findAll(child(root, 'dgm:cxnLst'), 'dgm:cxn')) {
		if ((c.a.type ?? 'parOf') !== 'parOf') continue;
		const src = c.a.srcId ?? '';
		(kids.get(src) ?? kids.set(src, []).get(src)!).push({ id: c.a.destId ?? '', ord: num(c, 'srcOrd', 0) });
	}
	const doc = pts.find((p) => p.a.type === 'doc');
	const out: SmartItem[] = [];
	const seen = new Set<string>();
	const visit = (id: string, depth: number) => {
		for (const k of (kids.get(id) ?? []).sort((a, b) => a.ord - b.ord)) {
			if (seen.has(k.id)) continue;
			seen.add(k.id);
			const p = byId.get(k.id);
			if (!p || (p.a.type && p.a.type !== 'node')) continue;
			const paras = readParas(child(p, 'dgm:t'), ctx, { bullets: false });
			const runs: Run[] = [];
			for (const para of paras) {
				if (runs.length && para.runs.length) runs.push({ kind: 'break' });
				runs.push(...para.runs);
			}
			if (runs.some((r) => r.kind !== 'break')) out.push({ text: runs, depth });
			visit(k.id, depth + 1);
		}
	};
	if (doc) visit(doc.a.modelId ?? '', 0);
	return out;
}

/* ---------------------------------------------------------------- deck */

function layoutAndMaster(pkg: PptxPackage, slidePart: string, defaults: XNode | undefined): Template {
	const layoutPart = pkg.rels(slidePart).find((r) => relType(r) === 'slideLayout')?.target ?? '';
	const masterPart = pkg.rels(layoutPart).find((r) => relType(r) === 'slideMaster')?.target ?? '';
	const master = pkg.xml(masterPart);
	return {
		layout: placeholders(pkg.xml(layoutPart)),
		master: placeholders(master),
		txStyles: child(master ?? undefined, 'p:txStyles'),
		theme: themeOf(pkg, masterPart),
		...(defaults ? { defaults } : {})
	};
}

function readNotes(pkg: PptxPackage, slidePart: string): Para[] {
	const rel = pkg.rels(slidePart).find((r) => relType(r) === 'notesSlide');
	if (!rel) return [];
	const root = pkg.xml(rel.target);
	const masterPart = pkg.rels(rel.target).find((r) => relType(r) === 'notesMaster')?.target ?? '';
	const nm = pkg.xml(masterPart);
	const notesStyle = child(nm ?? undefined, 'p:notesStyle');
	const theme = themeOf(pkg, masterPart);
	const out: Para[] = [];
	const walk = (x: XNode | undefined) => {
		for (const c of x?.c ?? []) {
			if (c.n === 'p:grpSp') walk(c);
			if (c.n !== 'p:sp') continue;
			const ph = phOf(c);
			// the notes text only: not the slide image, slide number, header, footer or date
			if (ph && ph.type !== 'body' && ph.type !== 'obj') continue;
			out.push(...readParas(child(c, 'p:txBody'), { pkg, part: rel.target, chain: { lists: notesStyle ? [notesStyle] : [], theme } }));
		}
	};
	walk(path(root ?? undefined, 'p:cSld', 'p:spTree'));
	return out;
}

/** Read the whole deck (slide order from `presentation.xml`). `onSlide` reports progress and may throw to cancel. */
export function readDeck(pkg: PptxPackage, onSlide?: (i: number, n: number) => void): Deck {
	const pres = pkg.xml(pkg.main);
	const size = child(pres ?? undefined, 'p:sldSz');
	const width = num(size, 'cx', 9144000) / EMU;
	const height = num(size, 'cy', 6858000) / EMU;
	const defaults = child(pres ?? undefined, 'p:defaultTextStyle');
	const ids = children(child(pres ?? undefined, 'p:sldIdLst'), 'p:sldId');
	const slides: Slide[] = [];
	ids.forEach((sid, i) => {
		onSlide?.(i, ids.length);
		const rel = pkg.rel(pkg.main, sid.a['r:id']);
		if (!rel) return;
		const root = pkg.xml(rel.target);
		if (!root) return;
		const tpl = layoutAndMaster(pkg, rel.target, defaults);
		const shapes: Shape[] = [];
		walkTree({ pkg, part: rel.target, tpl, z: { n: 0 }, out: shapes, groups: { n: 0 } }, path(root, 'p:cSld', 'p:spTree'), IDENTITY);
		slides.push({ num: i + 1, part: rel.target, hidden: root.a.show === '0' || root.a.show === 'false', shapes, notes: readNotes(pkg, rel.target) });
	});
	return { width, height, slides };
}
