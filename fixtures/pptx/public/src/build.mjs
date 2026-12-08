// Builds the made-up PowerPoint fixtures in fixtures/pptx/public/ from hand-written PresentationML (no PowerPoint,
// no new packages: fflate for the zip). Every deck is synthetic; the pictures are the image fixtures' own generated
// photo (CC0) and text pictures drawn here with @napi-rs/canvas (pdf.js's canvas, already installed).
//
//   node fixtures/pptx/public/src/build.mjs [name ...]
//
// Expected outputs (*.expected.md and variants) are checked by eye and kept next to the decks; the engine tests
// compare them exactly. Re-run this script only when a deck's content changes, then re-check those files.
import { zipSync, strToU8 } from 'fflate';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(HERE, '..');
const ROOT = resolve(HERE, '../../../..');
const only = process.argv.slice(2);
const require = createRequire(import.meta.url);

const EMU = 12700; // per point
const W = 960;
const H = 540;
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

// ---------------------------------------------------------------- text

/** A run: text plus { b, i, u, sz, baseline, font, sym, lang, href (rId), cap }. */
const r = (text, o = {}) => ({ text, ...o });
const br = { br: true };
const math = (omml) => ({ math: omml });

function rPr(o, tag = 'a:rPr') {
	const attrs = [`lang="${o.lang ?? 'en-US'}"`];
	if (o.sz) attrs.push(`sz="${o.sz * 100}"`);
	if (o.b) attrs.push('b="1"');
	if (o.i) attrs.push('i="1"');
	if (o.u) attrs.push('u="sng"');
	if (o.baseline) attrs.push(`baseline="${o.baseline}"`);
	if (o.cap) attrs.push(`cap="${o.cap}"`);
	const kids = [];
	if (o.font) kids.push(`<a:latin typeface="${esc(o.font)}"/>`);
	if (o.sym) kids.push(`<a:sym typeface="${esc(o.sym)}"/>`);
	if (o.href) kids.push(`<a:hlinkClick r:id="${o.href}"/>`);
	return kids.length ? `<${tag} ${attrs.join(' ')}>${kids.join('')}</${tag}>` : `<${tag} ${attrs.join(' ')}/>`;
}

function runXml(x) {
	if (x.br) return '<a:br><a:rPr lang="en-US"/></a:br>';
	if (x.math) return `<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice xmlns:a14="http://schemas.microsoft.com/office/drawing/2010/main" Requires="a14"><a14:m><m:oMath xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">${x.math}</m:oMath></a14:m></mc:Choice><mc:Fallback><a:r><a:rPr lang="en-US"/><a:t>[equation image]</a:t></a:r></mc:Fallback></mc:AlternateContent>`;
	if (x.field) return `<a:fld id="{B6F15528-21DE-4FAA-801E-634DDDAF4B2B}" type="${x.field}">${rPr(x)}<a:t>${esc(x.text)}</a:t></a:fld>`;
	return `<a:r>${rPr(x)}<a:t>${esc(x.text)}</a:t></a:r>`;
}

/** A paragraph: { lvl, bullet: 'none' | 'char' | { auto, startAt }, runs } or a plain string / array of runs. */
function paraXml(p) {
	if (typeof p === 'string') p = { runs: [r(p)] };
	else if (Array.isArray(p)) p = { runs: p };
	const attrs = p.lvl ? ` lvl="${p.lvl}"` : '';
	let bu = '';
	if (p.bullet === 'none') bu = '<a:buNone/>';
	else if (p.bullet === 'char') bu = '<a:buFont typeface="Arial"/><a:buChar char="•"/>';
	else if (p.bullet && p.bullet.auto) bu = `<a:buFont typeface="+mj-lt"/><a:buAutoNum type="${p.bullet.auto}"${p.bullet.startAt ? ` startAt="${p.bullet.startAt}"` : ''}/>`;
	const pPr = attrs || bu ? `<a:pPr${attrs}>${bu}</a:pPr>` : '';
	return `<a:p>${pPr}${p.runs.map(runXml).join('')}</a:p>`;
}

const body = (paras, lst = '') => `<p:txBody><a:bodyPr/><a:lstStyle>${lst}</a:lstStyle>${paras.map(paraXml).join('')}</p:txBody>`;
const xfrm = (b) => (b ? `<a:xfrm><a:off x="${Math.round(b[0] * EMU)}" y="${Math.round(b[1] * EMU)}"/><a:ext cx="${Math.round(b[2] * EMU)}" cy="${Math.round(b[3] * EMU)}"/></a:xfrm>` : '');

// ---------------------------------------------------------------- shapes

let nextId = 2;
/** A text shape: { ph: 'title' | 'body' | {type, idx}, box: [x, y, w, h], paras, name } */
function sp(o) {
	const id = nextId++;
	let ph = '';
	if (o.ph) {
		const t = typeof o.ph === 'string' ? { type: o.ph } : o.ph;
		ph = `<p:ph${t.type && t.type !== 'obj' ? ` type="${t.type}"` : ''}${t.idx !== undefined ? ` idx="${t.idx}"` : ''}/>`;
	}
	const txBox = o.ph ? '' : ' txBox="1"';
	return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${esc(o.name ?? `Shape ${id}`)}"/><p:cNvSpPr${txBox}/><p:nvPr>${ph}</p:nvPr></p:nvSpPr><p:spPr>${xfrm(o.box)}</p:spPr>${body(o.paras ?? [], o.lst ?? '')}</p:sp>`;
}

/** A picture: { rid, box, descr, crop } */
function pic(o) {
	const id = nextId++;
	const crop = o.crop ? `<a:srcRect l="${o.crop[0]}" t="${o.crop[1]}" r="${o.crop[2]}" b="${o.crop[3]}"/>` : '';
	return `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="Picture ${id}"${o.descr ? ` descr="${esc(o.descr)}"` : ''}/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${o.rid}"/>${crop}<a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${xfrm(o.box)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;
}

/** An OLE object with a metafile preview: { progId, rid (preview), box } */
function ole(o) {
	const id = nextId++;
	return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="Object ${id}"/><p:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="${Math.round(o.box[0] * EMU)}" y="${Math.round(o.box[1] * EMU)}"/><a:ext cx="${Math.round(o.box[2] * EMU)}" cy="${Math.round(o.box[3] * EMU)}"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/presentationml/2006/ole"><mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice xmlns:v="urn:schemas-microsoft-com:vml" Requires="v"><p:oleObj spid="_x0000_s${id}" name="Equation" r:id="${o.bin}" imgW="1" imgH="1" progId="${o.progId}"><p:embed/></p:oleObj></mc:Choice><mc:Fallback><p:oleObj name="Equation" r:id="${o.bin}" imgW="1" imgH="1" progId="${o.progId}"><p:embed/><p:pic><p:nvPicPr><p:cNvPr id="0" name=""/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${o.rid}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${xfrm(o.box)}</p:spPr></p:pic></p:oleObj></mc:Fallback></mc:AlternateContent></a:graphicData></a:graphic></p:graphicFrame>`;
}

/** A table: rows of cells; a cell is a string or { text, gridSpan, rowSpan, hMerge, vMerge, b } */
function table(o) {
	const id = nextId++;
	const cols = Math.max(...o.rows.map((row) => row.length));
	const cw = Math.round((o.box[2] / cols) * EMU);
	const rh = Math.round((o.box[3] / o.rows.length) * EMU);
	const tc = (c) => {
		const x = typeof c === 'string' ? { text: c } : c;
		const a = [x.gridSpan ? ` gridSpan="${x.gridSpan}"` : '', x.rowSpan ? ` rowSpan="${x.rowSpan}"` : '', x.hMerge ? ' hMerge="1"' : '', x.vMerge ? ' vMerge="1"' : ''].join('');
		const paras = (x.text ?? '').split('\n').map((t) => ({ runs: t ? [r(t, { b: x.b })] : [] }));
		return `<a:tc${a}><a:txBody><a:bodyPr/><a:lstStyle/>${paras.map(paraXml).join('')}</a:txBody><a:tcPr/></a:tc>`;
	};
	return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="Table ${id}"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="${Math.round(o.box[0] * EMU)}" y="${Math.round(o.box[1] * EMU)}"/><a:ext cx="${Math.round(o.box[2] * EMU)}" cy="${Math.round(o.box[3] * EMU)}"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1" bandRow="1"/><a:tblGrid>${'<a:gridCol w="' + cw + '"/>'.repeat(cols)}</a:tblGrid>${o.rows.map((row) => `<a:tr h="${rh}">${row.map(tc).join('')}</a:tr>`).join('')}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
}

function chartFrame(o) {
	const id = nextId++;
	return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="Chart ${id}"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="${Math.round(o.box[0] * EMU)}" y="${Math.round(o.box[1] * EMU)}"/><a:ext cx="${Math.round(o.box[2] * EMU)}" cy="${Math.round(o.box[3] * EMU)}"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="${o.rid}"/></a:graphicData></a:graphic></p:graphicFrame>`;
}

function diagramFrame(o) {
	const id = nextId++;
	return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="Diagram ${id}"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="${Math.round(o.box[0] * EMU)}" y="${Math.round(o.box[1] * EMU)}"/><a:ext cx="${Math.round(o.box[2] * EMU)}" cy="${Math.round(o.box[3] * EMU)}"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/diagram"><dgm:relIds xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" r:dm="${o.rid}" r:lo="" r:qs="" r:cs=""/></a:graphicData></a:graphic></p:graphicFrame>`;
}

/** A straight connector (a line shape). */
function cxn(o) {
	const id = nextId++;
	return `<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="${id}" name="Connector ${id}"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr><p:spPr>${xfrm(o.box)}<a:prstGeom prst="line"><a:avLst/></a:prstGeom></p:spPr></p:cxnSp>`;
}

/** A group whose child space is scaled ×0.5 and offset: its children are written in child coordinates. */
function group(o, kids) {
	const id = nextId++;
	const [x, y, w, h] = o.box;
	return `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="${id}" name="Group ${id}"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="${x * EMU}" y="${y * EMU}"/><a:ext cx="${w * EMU}" cy="${h * EMU}"/><a:chOff x="0" y="0"/><a:chExt cx="${w * 2 * EMU}" cy="${h * 2 * EMU}"/></a:xfrm></p:grpSpPr>${kids.join('')}</p:grpSp>`;
}

const FOOTERS = () => [
	sp({ ph: { type: 'dt', idx: 10 }, paras: [[{ field: 'datetimeFigureOut', text: '12/7/2026' }]] }),
	sp({ ph: { type: 'ftr', idx: 11 }, paras: ['COMM 000 – Made-up course'] }),
	sp({ ph: { type: 'sldNum', idx: 12 }, paras: [[{ field: 'slidenum', text: '‹#›' }]] })
];

// ---------------------------------------------------------------- package parts

const masterXml = `${XML}<p:sldMaster ${NS}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${[
	sp({ ph: 'title', box: [48, 24, 864, 80], paras: [] }),
	sp({ ph: { type: 'body', idx: 1 }, box: [48, 120, 864, 360], paras: [] }),
	sp({ ph: { type: 'dt', idx: 10 }, box: [48, 500, 200, 24], paras: [] }),
	sp({ ph: { type: 'ftr', idx: 11 }, box: [300, 500, 360, 24], paras: [] }),
	sp({ ph: { type: 'sldNum', idx: 12 }, box: [712, 500, 200, 24], paras: [] }),
	// master art: never content
	sp({ box: [860, 10, 90, 20], paras: ['LOGO TEXT'] })
].join('')}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/><p:sldLayoutId id="2147483650" r:id="rId2"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle><a:lvl1pPr><a:defRPr sz="4000"><a:latin typeface="+mj-lt"/></a:defRPr></a:lvl1pPr></p:titleStyle><p:bodyStyle><a:lvl1pPr marL="228600" indent="-228600"><a:buFont typeface="Arial"/><a:buChar char="•"/><a:defRPr sz="2400"/></a:lvl1pPr><a:lvl2pPr marL="685800" indent="-228600"><a:buFont typeface="Arial"/><a:buChar char="–"/><a:defRPr sz="2000"/></a:lvl2pPr><a:lvl3pPr marL="1143000" indent="-228600"><a:buFont typeface="Wingdings"/><a:buChar char="§"/><a:defRPr sz="1800"/></a:lvl3pPr></p:bodyStyle><p:otherStyle><a:lvl1pPr><a:defRPr sz="1800"/></a:lvl1pPr></p:otherStyle></p:txStyles></p:sldMaster>`;

const layoutXml = (kind) =>
	`${XML}<p:sldLayout ${NS} type="${kind === 'title' ? 'title' : 'obj'}"><p:cSld name="${kind}"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${
		kind === 'title'
			? [sp({ ph: 'ctrTitle', box: [120, 140, 720, 120], paras: [] }), sp({ ph: { type: 'subTitle', idx: 1 }, box: [120, 280, 720, 80], paras: [], lst: '<a:lvl1pPr marL="0" indent="0" algn="ctr"><a:buNone/><a:defRPr sz="2400"/></a:lvl1pPr>' })].join('')
			: [sp({ ph: 'title', paras: [] }), sp({ ph: { idx: 1 }, paras: [] }), sp({ ph: { type: 'dt', idx: 10 }, paras: [] }), sp({ ph: { type: 'ftr', idx: 11 }, paras: [] }), sp({ ph: { type: 'sldNum', idx: 12 }, paras: [] })].join('')
	}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;

const themeXml = `${XML}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Made-up"><a:themeElements><a:clrScheme name="x"><a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="1F1F1F"/></a:dk2><a:lt2><a:srgbClr val="EEEEEE"/></a:lt2><a:accent1><a:srgbClr val="0B6E68"/></a:accent1><a:accent2><a:srgbClr val="FFB5CF"/></a:accent2><a:accent3><a:srgbClr val="A8E6A1"/></a:accent3><a:accent4><a:srgbClr val="A9D4FF"/></a:accent4><a:accent5><a:srgbClr val="FFB98A"/></a:accent5><a:accent6><a:srgbClr val="D9CCFF"/></a:accent6><a:hlink><a:srgbClr val="0B6E68"/></a:hlink><a:folHlink><a:srgbClr val="6B4E9B"/></a:folHlink></a:clrScheme><a:fontScheme name="x"><a:majorFont><a:latin typeface="Georgia"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Verdana"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="x"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;

const notesMasterXml = `${XML}<p:notesMaster ${NS}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:notesStyle><a:lvl1pPr><a:defRPr sz="1200"/></a:lvl1pPr><a:lvl2pPr><a:defRPr sz="1200"/></a:lvl2pPr></p:notesStyle></p:notesMaster>`;

const rels = (list) => `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([id, type, target, ext]) => `<Relationship Id="${id}" Type="${type.includes('/') ? type : `${REL}/${type}`}" Target="${esc(target)}"${ext ? ' TargetMode="External"' : ''}/>`).join('')}</Relationships>`;

/**
 * A deck: slides = [{ layout: 'title' | 'content', shapes: [...xml], rels: [[id, type, target, external]], notes:
 * [paras], hidden }], media: { 'image1.png': bytes }, extra parts: { path: xml or bytes }.
 */
function buildDeck(def) {
	const files = {};
	const ct = new Set();
	const over = [];
	const add = (path, data, type) => {
		files[path] = typeof data === 'string' ? strToU8(data) : data;
		if (type) over.push(`<Override PartName="/${path}" ContentType="${type}"/>`);
	};
	const PML = 'application/vnd.openxmlformats-officedocument.presentationml';
	add('_rels/.rels', rels([['rId1', 'officeDocument', 'ppt/presentation.xml']]));
	add('ppt/presentation.xml', `${XML}<p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>${def.slides.some((s) => s.notes) ? '<p:notesMasterIdLst><p:notesMasterId r:id="rId99"/></p:notesMasterIdLst>' : ''}<p:sldIdLst>${def.slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${10 + i}"/>`).join('')}</p:sldIdLst><p:sldSz cx="${W * EMU}" cy="${H * EMU}"/><p:notesSz cx="6858000" cy="9144000"/><p:defaultTextStyle><a:lvl1pPr><a:defRPr sz="1800"/></a:lvl1pPr></p:defaultTextStyle></p:presentation>`, `${PML}.presentation.main+xml`);
	add('ppt/_rels/presentation.xml.rels', rels([['rId1', 'slideMaster', 'slideMasters/slideMaster1.xml'], ['rId2', 'theme', 'theme/theme1.xml'], ...def.slides.map((_, i) => [`rId${10 + i}`, 'slide', `slides/slide${i + 1}.xml`]), ...(def.slides.some((s) => s.notes) ? [['rId99', 'notesMaster', 'notesMasters/notesMaster1.xml']] : [])]));
	add('ppt/slideMasters/slideMaster1.xml', masterXml, `${PML}.slideMaster+xml`);
	add('ppt/slideMasters/_rels/slideMaster1.xml.rels', rels([['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'], ['rId2', 'slideLayout', '../slideLayouts/slideLayout2.xml'], ['rId3', 'theme', '../theme/theme1.xml']]));
	add('ppt/slideLayouts/slideLayout1.xml', layoutXml('title'), `${PML}.slideLayout+xml`);
	add('ppt/slideLayouts/slideLayout2.xml', layoutXml('content'), `${PML}.slideLayout+xml`);
	for (const n of [1, 2]) add(`ppt/slideLayouts/_rels/slideLayout${n}.xml.rels`, rels([['rId1', 'slideMaster', '../slideMasters/slideMaster1.xml']]));
	add('ppt/theme/theme1.xml', themeXml, 'application/vnd.openxmlformats-officedocument.theme+xml');
	if (def.slides.some((s) => s.notes)) {
		add('ppt/notesMasters/notesMaster1.xml', notesMasterXml, `${PML}.notesMaster+xml`);
		add('ppt/notesMasters/_rels/notesMaster1.xml.rels', rels([['rId1', 'theme', '../theme/theme1.xml']]));
	}
	def.slides.forEach((s, i) => {
		const n = i + 1;
		const tree = s.shapes.join('');
		add(`ppt/slides/slide${n}.xml`, `${XML}<p:sld ${NS}${s.hidden ? ' show="0"' : ''}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${tree}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`, `${PML}.slide+xml`);
		const rl = [['rIdL', 'slideLayout', `../slideLayouts/slideLayout${s.layout === 'title' ? 1 : 2}.xml`], ...(s.rels ?? [])];
		if (s.notes) {
			rl.push(['rIdN', 'notesSlide', `../notesSlides/notesSlide${n}.xml`]);
			const notesTree = [
				`<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image"/><p:cNvSpPr/><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp>`,
				sp({ ph: { type: 'body', idx: 1 }, paras: s.notes }),
				sp({ ph: { type: 'sldNum', idx: 5 }, paras: [[{ field: 'slidenum', text: String(n) }]] })
			].join('');
			add(`ppt/notesSlides/notesSlide${n}.xml`, `${XML}<p:notes ${NS}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${notesTree}</p:spTree></p:cSld></p:notes>`, `${PML}.notesSlide+xml`);
			add(`ppt/notesSlides/_rels/notesSlide${n}.xml.rels`, rels([['rId1', 'notesMaster', '../notesMasters/notesMaster1.xml'], ['rId2', 'slide', `../slides/slide${n}.xml`]]));
		}
		add(`ppt/slides/_rels/slide${n}.xml.rels`, rels(rl));
	});
	for (const [name, bytes] of Object.entries(def.media ?? {})) {
		add(`ppt/media/${name}`, bytes);
		ct.add(name.slice(name.lastIndexOf('.') + 1));
	}
	for (const [path, data] of Object.entries(def.parts ?? {})) add(path, data.xml ?? data.bytes, data.type);
	const defaults = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', emf: 'image/x-emf', wmf: 'image/x-wmf', bin: 'application/vnd.openxmlformats-officedocument.oleObject' };
	add('[Content_Types].xml', `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${[...ct, 'bin'].map((e) => `<Default Extension="${e}" ContentType="${defaults[e] ?? 'application/octet-stream'}"/>`).join('')}${over.join('')}</Types>`);
	// stable bytes: fixed timestamps, sorted entries ([Content_Types].xml first, as Office writes it)
	const names = Object.keys(files).sort((a, b) => (a === '[Content_Types].xml' ? -1 : b === '[Content_Types].xml' ? 1 : a.localeCompare(b)));
	const ordered = {};
	for (const k of names) ordered[k] = [files[k], { mtime: new Date('2026-12-07T12:00:00Z'), level: 6 }];
	return zipSync(ordered);
}

// ---------------------------------------------------------------- pictures

function canvasPng(w, h, draw) {
	const { createCanvas } = require('@napi-rs/canvas');
	const c = createCanvas(w, h);
	const ctx = c.getContext('2d');
	ctx.fillStyle = '#ffffff';
	ctx.fillRect(0, 0, w, h);
	draw(ctx);
	return new Uint8Array(c.toBuffer('image/png'));
}

/** A screenshot of a text slide: a heading and bullet lines, black on white (a picture of text). */
const textPicture = () =>
	canvasPng(1200, 640, (ctx) => {
		ctx.fillStyle = '#111111';
		ctx.font = 'bold 46px Helvetica';
		ctx.fillText('Why diversify a portfolio', 60, 90);
		ctx.font = '34px Helvetica';
		const lines = ['Returns of different stocks do not move together.', 'Gains on one stock offset the drop of another.', 'The total risk of the portfolio falls as stocks are added.', 'Only market risk remains when the portfolio is large.'];
		lines.forEach((t, i) => {
			ctx.beginPath();
			ctx.arc(80, 180 + i * 100 - 11, 7, 0, Math.PI * 2);
			ctx.fill();
			ctx.fillText(t, 110, 180 + i * 100);
		});
	});

/** A screenshot of a ruled table: a header and three rows of numbers (a table picture for OCR). */
const tablePicture = () =>
	canvasPng(1000, 420, (ctx) => {
		ctx.fillStyle = '#111111';
		ctx.strokeStyle = '#111111';
		ctx.lineWidth = 1.5;
		const rows = [['Year', 'Return', 'Deviation'], ['1', '0.15', '0.045'], ['2', '0.09', '-0.015'], ['3', '0.06', '-0.045']];
		const colX = [40, 340, 660, 960];
		rows.forEach((row, i) => {
			const y = 40 + i * 90;
			ctx.font = `${i === 0 ? 'bold ' : ''}40px Helvetica`;
			row.forEach((t, j) => ctx.fillText(t, colX[j] + 30, y + 60));
		});
		for (let i = 0; i <= rows.length; i++) {
			ctx.beginPath();
			ctx.moveTo(40, 40 + i * 90);
			ctx.lineTo(960, 40 + i * 90);
			ctx.stroke();
		}
		for (const x of colX) {
			ctx.beginPath();
			ctx.moveTo(x, 40);
			ctx.lineTo(x, 40 + rows.length * 90);
			ctx.stroke();
		}
	});

// ---------------------------------------------------------------- metafiles

/** A placeable WMF drawing σ² = 0.04 the way Equation Editor does (one text record per run, explicit advances). */
function wmfEquation() {
	const recs = [];
	const rec = (fn, words) => {
		const b = new Uint8Array(6 + words.length * 2);
		const dv = new DataView(b.buffer);
		dv.setUint32(0, 3 + words.length, true);
		dv.setUint16(4, fn, true);
		words.forEach((w, i) => dv.setInt16(6 + i * 2, w, true));
		recs.push(b);
	};
	const bytesToWords = (bytes) => {
		const out = [];
		for (let i = 0; i < bytes.length; i += 2) out.push((bytes[i] ?? 0) | ((bytes[i + 1] ?? 0) << 8));
		return out.map((w) => (w > 0x7fff ? w - 0x10000 : w));
	};
	const font = (height, face, charset, italic = 0) => {
		const lf = new Uint8Array(18 + 32);
		const dv = new DataView(lf.buffer);
		dv.setInt16(0, height, true);
		dv.setInt16(8, 400, true);
		lf[10] = italic;
		lf[13] = charset;
		for (let i = 0; i < face.length; i++) lf[18 + i] = face.charCodeAt(i);
		rec(0x02fb, bytesToWords(lf));
	};
	const text = (x, y, s, dx) => {
		const str = [...s].map((c) => c.charCodeAt(0));
		if (str.length & 1) str.push(0);
		rec(0x0a32, [y, x, s.length, 0, ...bytesToWords(str), ...dx]);
	};
	rec(0x020b, [0, 0]); // window org
	rec(0x020c, [600, 2400]); // window ext (y, x)
	rec(0x012e, [24]); // TA_BASELINE
	font(-400, 'Symbol', 2);
	rec(0x012d, [0]);
	text(100, 420, 's', [240]); // σ
	font(-240, 'Times New Roman', 0);
	rec(0x012d, [1]);
	rec(0x01f0, [0]);
	text(350, 260, '2', [120]); // raised, smaller
	font(-400, 'Symbol', 2);
	rec(0x012d, [0]);
	rec(0x01f0, [1]);
	text(620, 420, '=', [220]);
	font(-400, 'Times New Roman', 0);
	rec(0x012d, [1]);
	rec(0x01f0, [0]);
	text(980, 420, '0.04', [200, 100, 200, 200]);
	rec(0x0000, []);
	const header = new Uint8Array(22 + 18);
	const dv = new DataView(header.buffer);
	dv.setUint32(0, 0x9ac6cdd7, true);
	dv.setInt16(10, 2400, true);
	dv.setInt16(12, 600, true);
	dv.setUint16(14, 1440, true);
	dv.setUint16(22, 1, true); // type: memory
	dv.setUint16(24, 9, true); // header words
	dv.setUint16(26, 0x0300, true);
	const total = header.length + recs.reduce((n, r) => n + r.length, 0);
	dv.setUint32(28, (total - 22) / 2, true);
	dv.setUint16(32, 2, true);
	dv.setUint32(34, Math.max(...recs.map((r) => r.length / 2)), true);
	return concat([header, ...recs]);
}

/**
 * An EMF drawn the way MathType does (text at the current position, TA_UPDATECP, after a MoveTo; wide strings; the
 * Symbol font for Greek): σ² = a/b + xᵢ, with the fraction's bar a filled rectangle.
 */
function emfEquation() {
	const recs = [];
	const rec = (type, body) => {
		const b = new Uint8Array(8 + body.length);
		const dv = new DataView(b.buffer);
		dv.setUint32(0, type, true);
		dv.setUint32(4, b.length, true);
		b.set(body, 8);
		recs.push(b);
	};
	const ints = (...v) => {
		const b = new Uint8Array(v.length * 4);
		v.forEach((x, i) => new DataView(b.buffer).setInt32(i * 4, x, true));
		return b;
	};
	let ih = 1;
	const font = (height, face, italic = 0, charset = 0) => {
		const lf = new Uint8Array(4 + 92);
		const dv = new DataView(lf.buffer);
		dv.setUint32(0, ih, true);
		dv.setInt32(4, height, true);
		dv.setInt32(20, 400, true);
		lf[24] = italic;
		lf[27] = charset;
		for (let i = 0; i < face.length; i++) dv.setUint16(32 + i * 2, face.charCodeAt(i), true);
		rec(82, lf);
		rec(37, ints(ih));
		return ih++;
	};
	const text = (x, y, s, dx) => {
		rec(27, ints(x, y)); // MOVETOEX
		const n = s.length;
		const strBytes = Math.ceil((n * 2) / 4) * 4;
		const head = 16 + 12 + 40; // bounds, mode + scales, EMRTEXT
		const body = new Uint8Array(head + strBytes + n * 4);
		const dv = new DataView(body.buffer);
		dv.setUint32(16, 1, true); // GM_COMPATIBLE
		dv.setFloat32(20, 1, true);
		dv.setFloat32(24, 1, true);
		dv.setInt32(28, 0, true); // reference (ignored with TA_UPDATECP)
		dv.setInt32(32, 0, true);
		dv.setUint32(36, n, true);
		dv.setUint32(40, 8 + head, true); // offString from the record start
		dv.setUint32(64, 8 + head + strBytes, true); // offDx
		for (let i = 0; i < n; i++) dv.setUint16(head + i * 2, s.charCodeAt(i), true);
		dx.forEach((d, i) => dv.setInt32(head + strBytes + i * 4, d, true));
		rec(84, body);
	};
	rec(10, ints(0, 0)); // SETWINDOWORGEX
	rec(9, ints(1500, 500)); // SETWINDOWEXTEX
	rec(22, ints(25)); // TA_BASELINE | TA_UPDATECP
	font(-150, 'Symbol', 0, 2);
	text(50, 300, '\uf073', [90]); // σ
	font(-90, 'Times New Roman');
	text(145, 225, '2', [50]);
	font(-150, 'Symbol', 0, 2);
	text(225, 300, '=', [100]);
	font(-150, 'Times New Roman', 1);
	text(370, 215, 'a', [70]);
	text(370, 400, 'b', [75]);
	rec(43, ints(345, 252, 465, 260)); // the fraction's bar
	font(-150, 'Symbol', 0, 2);
	text(495, 300, '+', [100]);
	font(-150, 'Times New Roman', 1);
	text(630, 300, 'x', [70]);
	font(-90, 'Times New Roman', 1);
	text(700, 340, 'i', [30]);
	const eof = new Uint8Array(12);
	rec(14, eof);
	const head = new Uint8Array(88);
	const hdv = new DataView(head.buffer);
	hdv.setUint32(0, 1, true);
	hdv.setUint32(4, 88, true);
	hdv.setInt32(16, 750, true);
	hdv.setInt32(20, 250, true);
	hdv.setUint32(40, 0x464d4520, true);
	hdv.setUint32(44, 0x10000, true);
	const out = concat([head, ...recs]);
	new DataView(out.buffer).setUint32(48, out.length, true);
	new DataView(out.buffer).setUint32(52, recs.length + 1, true);
	new DataView(out.buffer).setUint16(56, ih, true);
	return out;
}

/** A WMF preview with no text at all (two lines and a box): its equation cannot be read. */
function wmfNoText() {
	const recs = [];
	const rec = (fn, words) => {
		const b = new Uint8Array(6 + words.length * 2);
		const dv = new DataView(b.buffer);
		dv.setUint32(0, 3 + words.length, true);
		dv.setUint16(4, fn, true);
		words.forEach((w, i) => dv.setInt16(6 + i * 2, w, true));
		recs.push(b);
	};
	rec(0x020b, [0, 0]);
	rec(0x020c, [400, 1200]);
	rec(0x02fa, [0, 20, 0, 0x2020, 0x0020]); // pen: solid, width 20, dark grey
	rec(0x012d, [0]);
	rec(0x0214, [200, 100]); // MOVETO (y, x)
	rec(0x0213, [200, 1100]); // LINETO
	rec(0x0324, [4, 300, 50, 500, 50, 500, 350, 300, 350]); // POLYGON (a box)
	rec(0x0000, []);
	const header = new Uint8Array(22 + 18);
	const dv = new DataView(header.buffer);
	dv.setUint32(0, 0x9ac6cdd7, true);
	dv.setInt16(10, 1200, true);
	dv.setInt16(12, 400, true);
	dv.setUint16(14, 1440, true);
	dv.setUint16(22, 1, true);
	dv.setUint16(24, 9, true);
	dv.setUint16(26, 0x0300, true);
	const total = header.length + recs.reduce((n, r) => n + r.length, 0);
	dv.setUint32(28, (total - 22) / 2, true);
	dv.setUint16(32, 1, true);
	dv.setUint32(34, Math.max(...recs.map((r) => r.length / 2)), true);
	return concat([header, ...recs]);
}

/** An EMF holding one 4 × 2 bitmap (StretchDIBits): "Include images" exports it as a PNG. */
function emfBitmap() {
	const w = 4;
	const h = 2;
	const bmi = new Uint8Array(40);
	const bdv = new DataView(bmi.buffer);
	bdv.setUint32(0, 40, true);
	bdv.setInt32(4, w, true);
	bdv.setInt32(8, h, true);
	bdv.setUint16(12, 1, true);
	bdv.setUint16(14, 24, true);
	const stride = 12;
	const bits = new Uint8Array(stride * h);
	const colours = [[230, 30, 30], [30, 160, 60], [30, 80, 220], [250, 200, 0]];
	for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
		const [R, G, B] = y === 0 ? colours[x] : colours[3 - x];
		bits.set([B, G, R], y * stride + x * 3);
	}
	const sdib = new Uint8Array(80 + bmi.length + bits.length);
	const sdv = new DataView(sdib.buffer);
	sdv.setUint32(0, 81, true);
	sdv.setUint32(4, sdib.length, true);
	sdv.setInt32(40, w, true);
	sdv.setInt32(44, h, true);
	sdv.setUint32(48, 80, true);
	sdv.setUint32(52, bmi.length, true);
	sdv.setUint32(56, 80 + bmi.length, true);
	sdv.setUint32(60, bits.length, true);
	sdv.setUint32(68, 0x00cc0020, true);
	sdv.setInt32(72, 400, true);
	sdv.setInt32(76, 200, true);
	sdib.set(bmi, 80);
	sdib.set(bits, 80 + bmi.length);
	const head = new Uint8Array(88);
	const hdv = new DataView(head.buffer);
	hdv.setUint32(0, 1, true);
	hdv.setUint32(4, 88, true);
	hdv.setInt32(16, 400, true);
	hdv.setInt32(20, 200, true);
	hdv.setUint32(40, 0x464d4520, true);
	hdv.setUint32(44, 0x10000, true);
	const eof = new Uint8Array(20);
	new DataView(eof.buffer).setUint32(0, 14, true);
	new DataView(eof.buffer).setUint32(4, 20, true);
	const out = concat([head, sdib, eof]);
	new DataView(out.buffer).setUint32(48, out.length, true);
	new DataView(out.buffer).setUint32(52, 3, true);
	return out;
}

function concat(parts) {
	const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
	let at = 0;
	for (const p of parts) {
		out.set(p, at);
		at += p.length;
	}
	return out;
}

/**
 * A real OLE compound file holding one stream: regular 512-byte sectors for a stream of 4096 bytes or more, the mini
 * stream (64-byte sectors, mini FAT) below that, as Office writes small "Equation Native" streams.
 */
function cfbFile(streamName, data) {
	const S = 512;
	const mini = data.length < 4096;
	const sectors = [];
	const alloc = (bytes) => {
		const first = sectors.length;
		for (let o = 0; o < Math.max(1, bytes.length); o += S) {
			const sec = new Uint8Array(S);
			sec.set(bytes.subarray(o, o + S));
			sectors.push(sec);
		}
		return { first, count: sectors.length - first };
	};
	// sector 0: FAT, sector 1: directory, then the data (and the mini FAT)
	sectors.push(new Uint8Array(S), new Uint8Array(S));
	let streamStart = 0;
	let rootStart = 0xfffffffe;
	let rootSize = 0;
	let miniFat = 0xfffffffe;
	const chains = [];
	if (mini) {
		const padded = new Uint8Array(Math.ceil(data.length / 64) * 64);
		padded.set(data);
		const c = alloc(padded);
		chains.push(c);
		rootStart = c.first;
		rootSize = padded.length;
		const mf = new Uint8Array(S).fill(0xff);
		const n = padded.length / 64;
		const mdv = new DataView(mf.buffer);
		for (let i = 0; i < n; i++) mdv.setUint32(i * 4, i === n - 1 ? 0xfffffffe : i + 1, true);
		const m = alloc(mf);
		chains.push(m);
		miniFat = m.first;
	} else {
		const c = alloc(data);
		chains.push(c);
		streamStart = c.first;
	}
	const out = new Uint8Array(S * (1 + sectors.length));
	const dv = new DataView(out.buffer);
	[0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1].forEach((v, i) => (out[i] = v));
	dv.setUint16(24, 0x3e, true);
	dv.setUint16(26, 3, true);
	dv.setUint16(28, 0xfffe, true);
	dv.setUint16(30, 9, true);
	dv.setUint16(32, 6, true);
	dv.setUint32(44, 1, true);
	dv.setUint32(48, 1, true);
	dv.setUint32(56, 4096, true);
	dv.setUint32(60, miniFat, true);
	dv.setUint32(64, mini ? 1 : 0, true);
	dv.setUint32(68, 0xfffffffe, true);
	dv.setUint32(76, 0, true);
	for (let i = 1; i < 109; i++) dv.setUint32(76 + i * 4, 0xffffffff, true);
	const fat = new DataView(sectors[0].buffer);
	for (let i = 0; i < 128; i++) fat.setUint32(i * 4, 0xffffffff, true);
	fat.setUint32(0, 0xfffffffd, true);
	fat.setUint32(4, 0xfffffffe, true);
	for (const c of chains) for (let k = 0; k < c.count; k++) fat.setUint32((c.first + k) * 4, k === c.count - 1 ? 0xfffffffe : c.first + k + 1, true);
	const dir = new DataView(sectors[1].buffer);
	const entry = (k, name, type, child, start, size) => {
		for (let i = 0; i < name.length; i++) dir.setUint16(k * 128 + i * 2, name.charCodeAt(i), true);
		dir.setUint16(k * 128 + 64, (name.length + 1) * 2, true);
		sectors[1][k * 128 + 66] = type;
		sectors[1][k * 128 + 67] = 1;
		dir.setUint32(k * 128 + 68, 0xffffffff, true);
		dir.setUint32(k * 128 + 72, 0xffffffff, true);
		dir.setUint32(k * 128 + 76, child, true);
		dir.setUint32(k * 128 + 116, start, true);
		dir.setUint32(k * 128 + 120, size, true);
	};
	entry(0, 'Root Entry', 5, 1, rootStart, rootSize);
	entry(1, streamName, 2, 0xffffffff, streamStart, data.length);
	for (let k = 2; k < 4; k++) dir.setUint32(k * 128 + 68, 0xffffffff, true);
	sectors.forEach((sec, i) => out.set(sec, S * (i + 1)));
	return out;
}

/** An "Equation Native" stream: the 28-byte EQNOLEFILEHDR, then MTEF. */
function equationNative(mtef, pad = 0) {
	const out = new Uint8Array(28 + mtef.length + pad);
	const dv = new DataView(out.buffer);
	dv.setUint16(0, 28, true);
	dv.setUint32(2, 0x00020000, true);
	dv.setUint32(8, mtef.length, true);
	out.set(mtef, 28);
	return out;
}

const u16 = (v) => [v & 0xff, v >> 8];
/** MTEF 3 (Equation Editor 3.0): σ² = (a+b)/c + xᵢ + √y. */
const MTEF3 = new Uint8Array([
	3, 1, 1, 3, 0, // version 3, Windows, Equation Editor 3.0
	0x0a, 0x01, // FULL, LINE
	0x02, 0x84, ...u16(0x03c3), // σ (lower-case Greek)
	0x03, 15, 0, 0, 0x0b, 0x11, 0x01, 0x02, 0x88, ...u16(0x32), 0x00, 0x00, 0x0a, // scripts: no sub, sup "2"
	0x02, 0x86, ...u16(0x3d), // =
	0x03, 14, 0, 0, 0x01, 0x02, 0x83, ...u16(0x61), 0x02, 0x86, ...u16(0x2b), 0x02, 0x83, ...u16(0x62), 0x00, 0x01, 0x02, 0x83, ...u16(0x63), 0x00, 0x00, // fraction
	0x02, 0x86, ...u16(0x2b),
	0x02, 0x83, ...u16(0x78), 0x03, 15, 1, 0, 0x0b, 0x01, 0x02, 0x83, ...u16(0x69), 0x00, 0x11, 0x00, 0x0a, // x, sub "i"
	0x02, 0x86, ...u16(0x2b),
	0x03, 13, 0, 0, 0x01, 0x02, 0x83, ...u16(0x79), 0x00, 0x11, 0x00, // root of y, no index
	0x00, 0x00
]);
const str0 = (t) => [...t].map((c) => c.charCodeAt(0)).concat(0);
/** MTEF 5 (MathType 6): P₀ = 1/r, with the definition records MathType writes first. */
const MTEF5 = new Uint8Array([
	5, 1, 0, 6, 7, ...str0('DSMT6'), 1,
	19, ...str0('WinAllBasicCodePages'), // ENCODING_DEF
	17, 1, ...str0('Times New Roman'), // FONT_DEF
	18, 0, 0, 0, 0, // EQN_PREFS: options, no sizes, no spaces, no styles
	10, // FULL
	1, 0, // LINE
	2, 0, 0x83, ...u16(0x50), // P
	3, 0, 27, 0, 0, 1, 0, 2, 0, 0x88, ...u16(0x30), 0, 1, 1, 0, // sub template: "0", no sup
	2, 0, 0x86, ...u16(0x3d), // =
	3, 0, 11, 0, 0, 1, 0, 2, 0, 0x88, ...u16(0x31), 0, 1, 0, 2, 0, 0x83, ...u16(0x72), 0, 0, // fraction 1 / r
	0, 0
]);

/** A WMF with each listed character in its own text record, left to right (a stand-in preview for its letters). */
function wmfChars(chars, charset = 0, face = 'Times New Roman') {
	const recs = [];
	const rec = (fn, words) => {
		const b = new Uint8Array(6 + words.length * 2);
		const dv = new DataView(b.buffer);
		dv.setUint32(0, 3 + words.length, true);
		dv.setUint16(4, fn, true);
		words.forEach((w, i) => dv.setInt16(6 + i * 2, w, true));
		recs.push(b);
	};
	const toWords = (bytes) => {
		const out = [];
		for (let i = 0; i < bytes.length; i += 2) out.push((bytes[i] ?? 0) | ((bytes[i + 1] ?? 0) << 8));
		return out.map((w) => (w > 0x7fff ? w - 0x10000 : w));
	};
	rec(0x020b, [0, 0]);
	rec(0x020c, [600, 300 * chars.length + 200]);
	rec(0x012e, [24]);
	const lf = new Uint8Array(50);
	const ldv = new DataView(lf.buffer);
	ldv.setInt16(0, -400, true);
	ldv.setInt16(8, 400, true);
	lf[13] = charset;
	for (let i = 0; i < face.length; i++) lf[18 + i] = face.charCodeAt(i);
	rec(0x02fb, toWords(lf));
	rec(0x012d, [0]);
	chars.forEach((code, i) => rec(0x0a32, [420, 100 + i * 300, 1, 0, ...toWords([code, 0]), 280]));
	rec(0x0000, []);
	return withPlaceable(recs, 300 * chars.length + 200, 600);
}

/** One record drawing three characters far apart, as MathType writes every "=" of an equation at once. */
function wmfScattered() {
	const recs = [];
	const rec = (fn, words) => {
		const b = new Uint8Array(6 + words.length * 2);
		const dv = new DataView(b.buffer);
		dv.setUint32(0, 3 + words.length, true);
		dv.setUint16(4, fn, true);
		words.forEach((w, i) => dv.setInt16(6 + i * 2, w, true));
		recs.push(b);
	};
	rec(0x020b, [0, 0]);
	rec(0x020c, [600, 3000]);
	rec(0x012e, [24]);
	const lf = new Uint8Array(50);
	new DataView(lf.buffer).setInt16(0, -400, true);
	const face = 'Times New Roman';
	for (let i = 0; i < face.length; i++) lf[18 + i] = face.charCodeAt(i);
	const words = [];
	for (let i = 0; i < 50; i += 2) words.push(lf[i] | (lf[i + 1] << 8));
	rec(0x02fb, words);
	rec(0x012d, [0]);
	rec(0x0a32, [420, 100, 3, 0, 0x3d78, 0x0079, 1200, 1200, 300]); // "x", "=", "y" drawn 1200 units apart
	rec(0x0000, []);
	return withPlaceable(recs, 3000, 600);
}

function withPlaceable(recs, w, h) {
	const header = new Uint8Array(22 + 18);
	const dv = new DataView(header.buffer);
	dv.setUint32(0, 0x9ac6cdd7, true);
	dv.setInt16(10, w, true);
	dv.setInt16(12, h, true);
	dv.setUint16(14, 1440, true);
	dv.setUint16(22, 1, true);
	dv.setUint16(24, 9, true);
	dv.setUint16(26, 0x0300, true);
	const total = header.length + recs.reduce((n, r) => n + r.length, 0);
	dv.setUint32(28, (total - 22) / 2, true);
	dv.setUint16(32, 1, true);
	dv.setUint32(34, Math.max(...recs.map((r) => r.length / 2)), true);
	return concat([header, ...recs]);
}

/** An EMF drawing 8-bit text (EXTTEXTOUTA) in a Greek-charset font: "σ = 0.2" written as code page 1253 bytes. */
function emfGreek() {
	const recs = [];
	const rec = (type, body) => {
		const b = new Uint8Array(8 + body.length);
		new DataView(b.buffer).setUint32(0, type, true);
		new DataView(b.buffer).setUint32(4, b.length, true);
		b.set(body, 8);
		recs.push(b);
	};
	const ints = (...v) => {
		const b = new Uint8Array(v.length * 4);
		v.forEach((x, i) => new DataView(b.buffer).setInt32(i * 4, x, true));
		return b;
	};
	rec(10, ints(0, 0));
	rec(9, ints(1200, 300));
	rec(22, ints(24));
	const lf = new Uint8Array(4 + 92);
	const ldv = new DataView(lf.buffer);
	ldv.setUint32(0, 1, true);
	ldv.setInt32(4, -150, true);
	ldv.setInt32(20, 400, true);
	lf[27] = 161; // GREEK_CHARSET
	const face = 'Times New Roman';
	for (let i = 0; i < face.length; i++) ldv.setUint16(32 + i * 2, face.charCodeAt(i), true);
	rec(82, lf);
	rec(37, ints(1));
	const bytes = [0xf3, 0x20, 0x3d, 0x20, 0x30, 0x2e, 0x32]; // σ = 0.2 in windows-1253
	const n = bytes.length;
	const head = 16 + 12 + 40;
	const body = new Uint8Array(head + Math.ceil(n / 4) * 4 + n * 4);
	const dv = new DataView(body.buffer);
	dv.setUint32(16, 1, true);
	dv.setInt32(28, 50, true);
	dv.setInt32(32, 200, true);
	dv.setUint32(36, n, true);
	dv.setUint32(40, 8 + head, true);
	dv.setUint32(64, 8 + head + Math.ceil(n / 4) * 4, true);
	body.set(bytes, head);
	bytes.forEach((_, i) => dv.setInt32(head + Math.ceil(n / 4) * 4 + i * 4, 80, true));
	rec(83, body);
	rec(14, new Uint8Array(12));
	const h = new Uint8Array(88);
	const hdv = new DataView(h.buffer);
	hdv.setUint32(0, 1, true);
	hdv.setUint32(4, 88, true);
	hdv.setInt32(16, 1200, true);
	hdv.setInt32(20, 300, true);
	hdv.setUint32(40, 0x464d4520, true);
	hdv.setUint32(44, 0x10000, true);
	const out = concat([h, ...recs]);
	new DataView(out.buffer).setUint32(48, out.length, true);
	return out;
}

/** A minimal OLE compound file whose directory names one stream (enough for the format checks). */
function oleFile(streamName) {
	const sector = 512;
	const out = new Uint8Array(sector * 4);
	const dv = new DataView(out.buffer);
	[0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1].forEach((v, i) => (out[i] = v));
	dv.setUint16(24, 0x3e, true);
	dv.setUint16(26, 3, true);
	dv.setUint16(28, 0xfffe, true);
	dv.setUint16(30, 9, true);
	dv.setUint16(32, 6, true);
	dv.setUint32(44, 1, true); // FAT sectors
	dv.setUint32(48, 1, true); // first directory sector
	dv.setUint32(56, 4096, true);
	dv.setUint32(60, 0xfffffffe, true);
	dv.setUint32(68, 0xfffffffe, true);
	dv.setUint32(76, 0, true); // DIFAT[0] = sector 0
	for (let i = 1; i < 109; i++) dv.setUint32(76 + i * 4, 0xffffffff, true);
	const fat = sector * 1;
	dv.setUint32(fat, 0xfffffffd, true);
	dv.setUint32(fat + 4, 0xfffffffe, true);
	dv.setUint32(fat + 8, 0xfffffffe, true);
	for (let i = 3; i < 128; i++) dv.setUint32(fat + i * 4, 0xffffffff, true);
	const dir = sector * 2;
	const entry = (k, name, type, child) => {
		const o = dir + k * 128;
		for (let i = 0; i < name.length; i++) dv.setUint16(o + i * 2, name.charCodeAt(i), true);
		dv.setUint16(o + 64, (name.length + 1) * 2, true);
		out[o + 66] = type;
		out[o + 67] = 1;
		dv.setUint32(o + 68, 0xffffffff, true);
		dv.setUint32(o + 72, 0xffffffff, true);
		dv.setUint32(o + 76, child, true);
		dv.setUint32(o + 116, type === 5 ? 0xfffffffe : 2, true);
		dv.setUint32(o + 120, type === 5 ? 0 : 16, true);
	};
	entry(0, 'Root Entry', 5, 1);
	entry(1, streamName, 2, 0xffffffff);
	return out;
}

// ---------------------------------------------------------------- decks

const LINK = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink';
const decks = {};

decks['titles-lists'] = () => ({
	slides: [
		{ layout: 'title', shapes: [sp({ ph: 'ctrTitle', paras: ['Garden Planning Basics', [r('Textbook: Chapters 1, 2', { sz: 20, b: true })]] }), sp({ ph: { type: 'subTitle', idx: 1 }, paras: ['Week 1', 'Made-up talk'] })] },
		{
			layout: 'content',
			shapes: [
				sp({ ph: 'title', paras: ['Time Value of Money'] }),
				sp({ ph: { type: 'subTitle', idx: 1 }, box: [48, 100, 864, 40], paras: ['Why a dollar today is worth more'] }),
				sp({ box: [48, 160, 864, 300], paras: [{ bullet: 'char', runs: [r('Money can earn interest')] }, { bullet: 'char', runs: [r('Prices rise over time')] }] }),
				...FOOTERS()
			]
		},
		{
			layout: 'content',
			shapes: [
				sp({ ph: 'title', paras: ['Three Levels of Bullets'] }),
				sp({
					ph: { idx: 1 },
					paras: [
						'Bonds pay coupons',
						{ lvl: 1, runs: [r('Fixed coupon bonds')] },
						{ lvl: 2, runs: [r('Paid twice a year')] },
						{ lvl: 2, runs: [r('Quoted as an annual rate')] },
						{ lvl: 1, runs: [r('Zero coupon bonds')] },
						'Stocks pay dividends',
						{ bullet: 'none', runs: [r('A plain paragraph without a bullet.')] },
						{ bullet: 'none', runs: [r('- A typed dash reads as a bullet')] }
					]
				}),
				...FOOTERS()
			]
		},
		{
			layout: 'content',
			shapes: [
				sp({ ph: 'title', paras: ['Numbered Steps'] }),
				sp({
					ph: { idx: 1 },
					paras: [
						{ bullet: { auto: 'arabicPeriod' }, runs: [r('Find the cash flows')] },
						{ bullet: { auto: 'arabicPeriod' }, runs: [r('Pick a discount rate')] },
						{ lvl: 1, bullet: { auto: 'alphaLcParenR' }, runs: [r('Use the market rate')] },
						{ lvl: 1, bullet: { auto: 'alphaLcParenR' }, runs: [r('Adjust for risk')] },
						{ bullet: { auto: 'arabicPeriod' }, runs: [r('Discount and add up')] },
						{ bullet: 'none', runs: [r('Then start again:')] },
						{ bullet: { auto: 'arabicPeriod', startAt: 4 }, runs: [r('Check the answer')] }
					]
				})
			]
		},
		{
			layout: 'content',
			shapes: [
				sp({ ph: 'title', paras: ['Inline Formatting'] }),
				sp({
					ph: { idx: 1 },
					paras: [
						[r('Some '), r('bold', { b: true }), r(' and '), r('italic', { i: true }), r(' and '), r('underlined', { u: true }), r(' words.')],
						[r('Read the '), r('course page', { href: 'rId5' }), r(' first.')],
						[r('Water is H'), r('2', { baseline: -25000 }), r('O and x'), r('3', { baseline: 30000 }), r(' is a cube.')],
						[r('First line'), br, r('second line after a break')],
						[r('Small caps go '), r('loud', { cap: 'all' }), r('.')]
					]
				})
			],
			rels: [['rId5', LINK, 'https://example.com/course', true]]
		}
	]
});

decks['table-merged'] = () => ({
	slides: [
		{
			layout: 'content',
			shapes: [
				sp({ ph: 'title', paras: ['Bond Ratings'] }),
				table({
					box: [48, 120, 864, 300],
					rows: [
						[{ text: 'Agency', b: true }, { text: 'Investment grade', b: true, gridSpan: 2 }, { text: '', hMerge: true }, { text: 'Junk', b: true }],
						['S&P', 'AAA', 'BBB', 'BB'],
						[{ text: "Moody's", rowSpan: 2 }, 'Aaa', 'Baa', 'Ba'],
						[{ text: '', vMerge: true }, 'Aa1', 'Baa3', 'B | C'],
						['Note', 'Two\nlines', '', '']
					]
				})
			]
		},
		{
			layout: 'content',
			shapes: [
				sp({ ph: 'title', paras: ['A Table Typed with Tabs'] }),
				sp({
					ph: { idx: 1 },
					paras: [
						'Consider the following:',
						{ lvl: 1, runs: [r('\tSpread\tScore')] },
						{ lvl: 1, runs: [r('Item C\t\t25%\t1.40')] },
						{ lvl: 1, runs: [r('Item K\t\t35%\t'), r('0.85', { b: true })] },
						'Columns lined up with spaces, a blank line between rows:',
						{ bullet: 'none', runs: [r('                    Store C          Store T')] },
						{ bullet: 'none', runs: [r('Average yield        8.4%            15.2%')] },
						{ bullet: 'none', runs: [] },
						{ bullet: 'none', runs: [r('Variance '), math('<m:sSup><m:e><m:r><m:t>𝜎</m:t></m:r></m:e><m:sup><m:r><m:t>2</m:t></m:r></m:sup></m:sSup>'), r('      .003118          .006254')] },
						'A lone tab line keeps its pieces apart:',
						{ runs: [r('Left\tRight')] },
						'Lines that start with a list marker are never table rows:',
						{ bullet: 'none', runs: [r('1- The cost of the first sample is 1.\t\tWhy?')] },
						{ bullet: 'none', runs: [r('2- The cost of the spare sample is 0.\t\tWhy?')] }
					]
				})
			]
		}
	]
});

decks['images'] = () => ({
	slides: [
		{
			layout: 'content',
			shapes: [
				sp({ ph: 'title', paras: ['A Photo With Credits'] }),
				pic({ rid: 'rId2', box: [200, 110, 400, 300], descr: 'A made-up photo' }),
				sp({ box: [200, 415, 500, 24], paras: [[r('Image: '), r('https://example.com/photo', { href: 'rId3' })]] }),
				sp({ box: [48, 450, 864, 24], paras: [[r('This Photo', { href: 'rId3' }), r(' by Unknown Author is licensed under '), r('CC BY-SA', { href: 'rId4' })]] }),
				sp({ box: [48, 480, 864, 24], paras: ['Source: Made-up Statistics Office, 2026'] })
			],
			rels: [['rId2', 'image', '../media/image1.png'], ['rId3', LINK, 'https://example.com/photo', true], ['rId4', LINK, 'https://creativecommons.org/licenses/by-sa/3.0/', true]]
		},
		{
			layout: 'content',
			shapes: [sp({ ph: 'title', paras: ['Two Pictures and a Logo'] }), pic({ rid: 'rId2', box: [60, 120, 400, 300] }), pic({ rid: 'rId3', box: [500, 120, 400, 300], crop: [10000, 0, 10000, 0] }), pic({ rid: 'rId2', box: [900, 480, 40, 40] }), pic({ rid: 'rId4', box: [60, 430, 300, 100] })],
			rels: [['rId2', 'image', '../media/image1.png'], ['rId3', 'image', '../media/image2.jpg'], ['rId4', 'image', '../media/image3.emf']]
		}
	],
	media: {
		'image1.png': new Uint8Array(readFileSync(join(ROOT, 'fixtures/images/public/photo.png'))),
		'image2.jpg': new Uint8Array(readFileSync(join(ROOT, 'fixtures/images/public/photo-exif-gps.jpg'))),
		'image3.emf': emfBitmap()
	}
});

decks['notes'] = () => ({
	slides: [
		{ layout: 'title', shapes: [sp({ ph: 'ctrTitle', paras: ['Speaker Notes'] })], notes: ['Welcome everyone.', 'Introduce the course.'] },
		{
			layout: 'content',
			shapes: [sp({ ph: 'title', paras: ['Risk and Return'] }), sp({ ph: { idx: 1 }, paras: ['Higher risk, higher expected return'] })],
			notes: [{ bullet: 'char', runs: [r('Ask the class for an example')] }, { bullet: 'char', runs: [r('Mention ', {}), r('Week 6', { b: true })] }, [r('Time: 5 minutes')]]
		},
		{ layout: 'content', shapes: [sp({ ph: 'title', paras: ['No Notes Here'] }), sp({ ph: { idx: 1 }, paras: ['Just slide text'] })], notes: [] }
	]
});

decks['symbols'] = () => ({
	slides: [
		{
			layout: 'content',
			shapes: [
				sp({ ph: 'title', paras: ['Symbols and Scripts'] }),
				sp({
					ph: { idx: 1 },
					paras: [
						[r('Variance: '), r('', { sym: 'Symbol' }), r('2', { baseline: 30000 }), r(' = 0.04')],
						[r('Beta '), r('b', { font: 'Symbol' }), r(' and alpha '), r('a', { font: 'Symbol' }), r(' are Greek.')],
						[r('Check '), r('', { sym: 'Wingdings' }), r(' done, then '), r('', { sym: 'Wingdings' }), r(' next.')],
						[r('An unknown glyph '), r('', { sym: 'Wingdings 3' }), r('leaves nothing behind.')],
						[r('Sum: '), math('<m:nary><m:naryPr><m:chr m:val="∑"/></m:naryPr><m:sub><m:r><m:t>i=1</m:t></m:r></m:sub><m:sup><m:r><m:t>n</m:t></m:r></m:sup><m:e><m:sSub><m:e><m:r><m:t>𝑋</m:t></m:r></m:e><m:sub><m:r><m:t>𝑖</m:t></m:r></m:sub></m:sSub></m:e></m:nary>')],
						[r('Fraction: '), math('<m:r><m:t>𝑃𝑉=</m:t></m:r><m:f><m:num><m:r><m:t>𝐹𝑉</m:t></m:r></m:num><m:den><m:sSup><m:e><m:d><m:e><m:r><m:t>1+𝑟</m:t></m:r></m:e></m:d></m:e><m:sup><m:r><m:t>𝑛</m:t></m:r></m:sup></m:sSup></m:den></m:f>')],
						[r('Root: '), math('<m:r><m:t>𝜎=</m:t></m:r><m:rad><m:radPr><m:degHide m:val="1"/></m:radPr><m:deg/><m:e><m:r><m:t>0.04</m:t></m:r></m:e></m:rad>')]
					]
				}),
				ole({ progId: 'Equation.3', rid: 'rId2', bin: 'rId3', box: [600, 420, 240, 60] })
			],
			rels: [['rId2', 'image', '../media/image1.wmf'], ['rId3', 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/oleObject', '../embeddings/oleObject1.bin']]
		}
	],
	media: { 'image1.wmf': wmfEquation() },
	parts: { 'ppt/embeddings/oleObject1.bin': { bytes: oleFile('Equation Native') } }
});

const OLE_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/oleObject';
decks['equations'] = () => ({
	slides: [
		{
			layout: 'content',
			shapes: [sp({ ph: 'title', paras: ['Equation Editor 3.0'] }), sp({ box: [60, 120, 840, 40], paras: ['The variance of returns:'] }), ole({ progId: 'Equation.3', rid: 'rId2', bin: 'rId3', box: [200, 180, 240, 60] })],
			rels: [['rId2', 'image', '../media/image1.wmf'], ['rId3', OLE_REL, '../embeddings/oleObject1.bin']]
		},
		{
			layout: 'content',
			shapes: [sp({ ph: 'title', paras: ['MathType'] }), ole({ progId: 'Equation.DSMT4', rid: 'rId2', bin: 'rId3', box: [200, 160, 300, 100] }), sp({ box: [60, 300, 840, 40], paras: ['Text after the equation.'] })],
			rels: [['rId2', 'image', '../media/image2.emf'], ['rId3', OLE_REL, '../embeddings/oleObject2.bin']]
		},
		{
			layout: 'content',
			shapes: [sp({ ph: 'title', paras: ['An Equation Without Readable Text'] }), ole({ progId: 'Equation.DSMT4', rid: 'rId2', bin: 'rId3', box: [200, 160, 300, 100] })],
			rels: [['rId2', 'image', '../media/image3.wmf'], ['rId3', OLE_REL, '../embeddings/oleObject3.bin']]
		},
		{
			layout: 'content',
			shapes: [sp({ ph: 'title', paras: ['Read from Equation Native (MTEF 3)'] }), ole({ progId: 'Equation.3', rid: 'rId2', bin: 'rId3', box: [200, 160, 400, 80] })],
			rels: [['rId2', 'image', '../media/image4.wmf'], ['rId3', OLE_REL, '../embeddings/oleObject4.bin']]
		},
		{
			layout: 'content',
			shapes: [sp({ ph: 'title', paras: ['Read from Equation Native (MTEF 5)'] }), ole({ progId: 'Equation.DSMT4', rid: 'rId2', bin: 'rId3', box: [200, 160, 300, 80] })],
			rels: [['rId2', 'image', '../media/image5.wmf'], ['rId3', OLE_REL, '../embeddings/oleObject5.bin']]
		},
		{
			layout: 'content',
			shapes: [sp({ ph: 'title', paras: ['Unparseable MTEF, Scattered Preview'] }), ole({ progId: 'Equation.DSMT4', rid: 'rId2', bin: 'rId3', box: [200, 160, 300, 80] })],
			rels: [['rId2', 'image', '../media/image6.wmf'], ['rId3', OLE_REL, '../embeddings/oleObject6.bin']]
		},
		{
			layout: 'content',
			shapes: [
				sp({ ph: 'title', paras: ['Greek Code Page Previews'] }),
				ole({ progId: 'Equation.3', rid: 'rId2', bin: 'rId3', box: [100, 160, 300, 80] }),
				ole({ progId: 'Equation.3', rid: 'rId4', bin: 'rId3', box: [100, 300, 300, 80] })
			],
			rels: [['rId2', 'image', '../media/image7.wmf'], ['rId4', 'image', '../media/image8.emf'], ['rId3', OLE_REL, '../embeddings/oleObject1.bin']]
		}
	],
	media: {
		'image1.wmf': wmfEquation(),
		'image2.emf': emfEquation(),
		'image3.wmf': wmfNoText(),
		'image4.wmf': wmfChars([0xf3, 0x32, 0x3d, 0x61, 0x2b, 0x62, 0x63, 0x2b, 0x78, 0x69, 0x2b, 0x79], 161), // σ in a Greek-charset font
		'image5.wmf': wmfChars([0x50, 0x30, 0x3d, 0x31, 0x72]),
		'image6.wmf': wmfScattered(),
		'image7.wmf': wmfChars([0x25, 0xc4, 0x51], 161), // %ΔQ in a Greek-charset font (windows-1253)
		'image8.emf': emfGreek()
	},
	parts: {
		...Object.fromEntries([1, 2, 3].map((n) => [`ppt/embeddings/oleObject${n}.bin`, { bytes: oleFile('Equation Native') }])),
		'ppt/embeddings/oleObject4.bin': { bytes: cfbFile('Equation Native', equationNative(MTEF3, 4200)) },
		'ppt/embeddings/oleObject5.bin': { bytes: cfbFile('Equation Native', equationNative(MTEF5)) },
		'ppt/embeddings/oleObject6.bin': { bytes: cfbFile('Equation Native', equationNative(new Uint8Array([9, 1, 1, 9, 0, 0x0a, 0x01, 0x77]))) }
	}
});

decks['emphasis-structure'] = () => ({
	slides: [
		{ layout: 'title', shapes: [sp({ ph: 'ctrTitle', paras: [[r('Week 3 – Soil'), br, r('Textbook: Chapters 6, 7', { b: true })]] })] },
		{
			layout: 'content',
			shapes: [
				sp({ ph: 'title', paras: [[r('Emphasis on Words Only :', { b: true })]] }),
				sp({
					ph: { idx: 1 },
					paras: [
						[r('Recall that A = P'), r('/', { i: true }), r('(1 + g)n')],
						[r('2'), r('.', { i: true }), r('7 = 3 '), r('→ ', { i: true }), r('next step')],
						[r('A'), r('0', { baseline: -25000 }), r('(1+'), r('k )  ', { i: true }), r('or in every case', { i: true })],
						[r('Terminology', { b: true }), r(':', { b: true }), r(' coupon, face value')]
					]
				})
			]
		},
		{
			layout: 'content',
			shapes: [
				sp({ ph: 'title', paras: ['Baselines'] }),
				sp({
					ph: { idx: 1 },
					paras: [
						{ bullet: 'none', runs: [r('A whole paragraph shifted down is not a subscript', { baseline: -25000 })] },
						[r('Sharpe ratio: '), math('<m:f><m:num><m:sSub><m:e><m:r><m:t>𝑅</m:t></m:r></m:e><m:sub><m:r><m:t>𝑖</m:t></m:r><m:r><m:t>−</m:t></m:r><m:sSub><m:e><m:r><m:t>𝑅</m:t></m:r></m:e><m:sub><m:r><m:t>𝑓</m:t></m:r></m:sub></m:sSub></m:sub></m:sSub></m:num><m:den><m:sSub><m:e><m:r><m:t>𝜎</m:t></m:r></m:e><m:sub><m:r><m:t>𝑖</m:t></m:r></m:sub></m:sSub></m:den></m:f>')],
						[r('Nested index: '), math('<m:sSub><m:e><m:r><m:t>𝑥</m:t></m:r></m:e><m:sub><m:sSub><m:e><m:r><m:t>𝑖</m:t></m:r></m:e><m:sub><m:r><m:t>𝑗</m:t></m:r></m:sub></m:sSub></m:sub></m:sSub>')]
					]
				})
			]
		},
		{
			layout: 'content',
			shapes: [
				sp({ ph: 'title', paras: ['Typed Numbering in a Series'] }),
				sp({
					ph: { idx: 1 },
					paras: [
						'1) Match the rate to the period',
						{ lvl: 1, runs: [r('Annual periods need an annual rate')] },
						{ lvl: 1, runs: [r('Monthly periods need a monthly rate')] },
						{ lvl: 1, runs: [r('2) Convert an APR before using it')] }
					]
				})
			]
		},
		{
			layout: 'content',
			shapes: [
				sp({ ph: 'title', paras: ['Emphasis Next to Punctuation'] }),
				sp({
					ph: { idx: 1 },
					paras: [
						[r('Cost includes delays', { b: true }), r('—', { b: true, i: true }), r('unplanned stops. ', { b: true }), r('Delays come in two types:', { b: true })],
						[r('Fixed cost—', { i: true }), r('a cost that stays the same at any output, also called '), r('overhead', { i: true }), r('.')],
						[r('A total of '), r('37.5%', { b: true }), r(' over four years.')]
					]
				})
			]
		},
		{
			layout: 'content',
			shapes: [
				sp({ ph: 'title', paras: ['Sentences Broken Across Lines'] }),
				sp({
					ph: { idx: 1 },
					paras: [
						{ bullet: 'none', runs: [r('So why does the bakery open early (Monday')] },
						{ bullet: 'none', runs: [r('Through Friday) each week.')] },
						{ bullet: 'none', runs: [r('A usual outcome of this plan is')] },
						{ bullet: 'none', runs: [r('overtime!')] },
						{ bullet: 'none', runs: [r('Any shortcut skips the checks and is not a'), br, r('Lasting solution')] },
						{ bullet: 'none', runs: [r('Example')] },
						{ bullet: 'none', runs: [r('Suppose the price rises')] },
						'First bullet without a full stop',
						'Second bullet with its own bullet'
					]
				})
			]
		},
		{
			layout: 'content',
			shapes: [
				sp({ ph: 'title', paras: ['A Timeline Drawn with Lines'] }),
				group({ box: [100, 140, 600, 120] }, [
					cxn({ box: [40, 120, 1100, 0] }),
					cxn({ box: [40, 100, 0, 40] }),
					cxn({ box: [1140, 100, 0, 40] }),
					sp({ box: [20, 30, 60, 50], paras: ['0'] }),
					sp({ box: [1110, 30, 60, 50], paras: ['1'] }),
					sp({ box: [10, 160, 120, 60], paras: ['Value today'] }),
					sp({ box: [1040, 160, 200, 60], paras: ['Fruit + wood'] })
				]),
				sp({ box: [250, 300, 460, 40], paras: ['Value today = (Fruit + wood) / (1 + r)'] }),
				sp({ box: [60, 400, 840, 60], paras: ['The value of a tree today is what its fruit and wood are worth next season.'] })
			]
		},
		{
			layout: 'content',
			shapes: [
				sp({ ph: 'title', paras: ['A Typed Exponent'] }),
				sp({
					ph: { idx: 1 },
					paras: [
						{ bullet: 'none', runs: [r('Then A = P(1 + g )n for each loan')] },
						{ bullet: 'none', runs: [r('Without an equals sign (1 + g)n stays as typed')] },
						{ bullet: 'none', runs: [r('With a space, A = P(1 + g) n stays too')] }
					]
				})
			]
		},
		{
			layout: 'content',
			shapes: [
				sp({ ph: 'title', paras: ['A Total Row Under a Table'] }),
				sp({
					ph: { idx: 1 },
					paras: [
						{ bullet: 'none', runs: [r('Water level          1m        2m        Total')] },
						{ bullet: 'none', runs: [r('Days at level        30        9         39')] },
						{ bullet: 'none', runs: [r('% of time            76.9%     23.1%     100%')] },
						{ bullet: 'none', runs: [r('Cumulative %         76.9%  100%')] }
					]
				})
			]
		},
		{
			layout: 'content',
			shapes: [
				sp({ ph: 'title', paras: ['A Chart Drawn with Text Boxes'] }),
				// points as "+" text boxes; the axis titles and a note sit outside the points but in the same group
				group({ box: [100, 140, 600, 300] }, [
					sp({ box: [0, 0, 300, 60], paras: ['Cups sold'] }),
					sp({ box: [900, 0, 300, 60], paras: ['slope = 2'] }),
					...[[100, 450], [200, 400], [300, 380], [400, 300], [500, 280], [600, 220], [700, 200], [800, 150], [900, 120]].map(([x, y]) => sp({ box: [x, y, 40, 40], paras: ['+'] })),
					sp({ box: [900, 540, 300, 60], paras: ['Hours of sun'] })
				]),
				sp({ box: [60, 470, 840, 50], paras: ['More sun, more cups: the points rise to the right.'] })
			]
		}
	]
});

decks['picture-text'] = () => ({
	slides: [
		{ layout: 'content', shapes: [sp({ ph: 'title', paras: ['A Screenshot of a Slide'] }), pic({ rid: 'rId2', box: [120, 120, 720, 384] })], rels: [['rId2', 'image', '../media/image1.png']] },
		{ layout: 'content', shapes: [sp({ ph: 'title', paras: ['A Photo Is Never Read'] }), pic({ rid: 'rId2', box: [200, 120, 480, 360] })], rels: [['rId2', 'image', '../media/image2.png']] },
		{ layout: 'content', shapes: [sp({ ph: 'title', paras: ['A Table Screenshot'] }), pic({ rid: 'rId2', box: [130, 130, 700, 294] })], rels: [['rId2', 'image', '../media/image3.png']] }
	],
	media: { 'image1.png': textPicture(), 'image2.png': new Uint8Array(readFileSync(join(ROOT, 'fixtures/images/public/photo.png'))), 'image3.png': tablePicture() }
});

decks['french'] = () => ({
	slides: [
		{
			layout: 'content',
			shapes: [
				sp({ ph: 'title', paras: [[r("Qu'est-ce que la finance ?", { lang: 'fr-CA' })]] }),
				sp({
					ph: { idx: 1 },
					paras: [
						[r('La finance étudie la valeur de l’argent dans le temps : pourquoi ?', { lang: 'fr-CA' })],
						[r('Les taux montent ; les prix des obligations baissent !', { lang: 'fr-CA' })],
						[r('An English line keeps no space : like this ?', { lang: 'en-US' })]
					]
				})
			]
		},
		{
			layout: 'content',
			shapes: [
				sp({ ph: 'title', paras: [[r('Sans langue déclarée', { lang: '' })]] }),
				sp({ ph: { idx: 1 }, paras: [[r('Est-ce que le risque et le rendement vont ensemble ?', { lang: '' })], [r('Is risk rewarded in the long run ?', { lang: '' })]] })
			]
		}
	]
});

decks['chart-hidden-footer'] = () => ({
	slides: [
		{ layout: 'content', shapes: [sp({ ph: 'title', paras: ['Returns by Year'] }), chartFrame({ rid: 'rId2', box: [100, 120, 600, 340] }), sp({ box: [720, 200, 200, 100], paras: ['Bars show yearly returns.'] }), ...FOOTERS()], rels: [['rId2', 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart', '../charts/chart1.xml']] },
		{ layout: 'content', hidden: true, shapes: [sp({ ph: 'title', paras: ['A Hidden Slide'] }), sp({ ph: { idx: 1 }, paras: ['Never in the output'] })] },
		{ layout: 'content', shapes: [sp({ ph: 'title', paras: ['After the Hidden Slide'] }), chartFrame({ rid: 'rId2', box: [100, 120, 600, 340] }), ...FOOTERS()], rels: [['rId2', 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart', '../charts/chart2.xml']] },
		{ layout: 'content', shapes: [sp({ ph: 'title', paras: ['Steps as a Diagram'] }), diagramFrame({ rid: 'rId2', box: [100, 120, 700, 340] })], rels: [['rId2', 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/diagramData', '../diagrams/data1.xml']] }
	],
	parts: {
		'ppt/charts/chart1.xml': { xml: `${XML}<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><c:chart><c:title><c:tx><c:rich><a:bodyPr/><a:p><a:r><a:t>Annual Returns, 2020–2025</a:t></a:r></a:p></c:rich></c:tx></c:title><c:plotArea><c:barChart><c:ser><c:tx><c:strRef><c:strCache><c:pt idx="0"><c:v>Stocks</c:v></c:pt></c:strCache></c:strRef></c:tx></c:ser><c:ser><c:tx><c:strRef><c:strCache><c:pt idx="0"><c:v>Bonds</c:v></c:pt></c:strCache></c:strRef></c:tx></c:ser></c:barChart></c:plotArea></c:chart></c:chartSpace>`, type: 'application/vnd.openxmlformats-officedocument.drawingml.chart+xml' },
		'ppt/charts/chart2.xml': { xml: `${XML}<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart><c:autoTitleDeleted val="0"/><c:plotArea><c:lineChart><c:ser><c:tx><c:strRef><c:strCache><c:pt idx="0"><c:v>Inflation</c:v></c:pt></c:strCache></c:strRef></c:tx></c:ser></c:lineChart></c:plotArea></c:chart></c:chartSpace>`, type: 'application/vnd.openxmlformats-officedocument.drawingml.chart+xml' },
		'ppt/diagrams/data1.xml': {
			xml: `${XML}<dgm:dataModel xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><dgm:ptLst><dgm:pt modelId="0" type="doc"><dgm:prSet/><dgm:spPr/><dgm:t><a:bodyPr/><a:p><a:endParaRPr lang="en-US"/></a:p></dgm:t></dgm:pt>${[['1', 'Plan'], ['2', 'Invest'], ['3', 'Review'], ['4', 'Rebalance yearly']].map(([id, t]) => `<dgm:pt modelId="${id}"><dgm:prSet/><dgm:spPr/><dgm:t><a:bodyPr/><a:p><a:r><a:rPr lang="en-US"/><a:t>${t}</a:t></a:r></a:p></dgm:t></dgm:pt>`).join('')}<dgm:pt modelId="9" type="parTrans"><dgm:prSet/><dgm:spPr/><dgm:t><a:bodyPr/><a:p><a:r><a:t>not text</a:t></a:r></a:p></dgm:t></dgm:pt></dgm:ptLst><dgm:cxnLst><dgm:cxn modelId="20" srcId="0" destId="1" srcOrd="0"/><dgm:cxn modelId="21" srcId="0" destId="2" srcOrd="1"/><dgm:cxn modelId="22" srcId="0" destId="3" srcOrd="2"/><dgm:cxn modelId="23" srcId="3" destId="4" srcOrd="0"/></dgm:cxnLst></dgm:dataModel>`,
			type: 'application/vnd.openxmlformats-officedocument.drawingml.diagramData+xml'
		}
	}
});

decks['side-by-side'] = () => ({
	slides: [
		{
			layout: 'content',
			shapes: [
				sp({ ph: 'title', paras: ['Debt versus Equity'] }),
				// z-order puts the right box first: reading order must still be left box, then right box
				sp({ box: [500, 130, 400, 300], paras: [[r('Equity', { b: true })], { bullet: 'char', runs: [r('Ownership in the firm')] }, { bullet: 'char', runs: [r('Dividends are not promised')] }, { bullet: 'char', runs: [r('Residual claim')] }] }),
				sp({ box: [60, 130, 400, 300], paras: [[r('Debt', { b: true })], { bullet: 'char', runs: [r('Not an ownership interest')] }, { bullet: 'char', runs: [r('Interest is a promised payment')] }] }),
				sp({ box: [60, 450, 840, 40], paras: ['Both are ways to finance the firm.'] })
			]
		},
		{
			layout: 'content',
			shapes: [
				sp({ ph: 'title', paras: ['A Theme with a Blank First-Level Bullet'] }),
				// some themes give level 1 a space as its bullet character: it draws nothing, so these are paragraphs
				sp({ ph: { idx: 1 }, lst: '<a:lvl1pPr><a:buFont typeface="Calibri"/><a:buChar char=" "/></a:lvl1pPr>', paras: ['A paragraph, not a bullet', '- A typed dash is still a bullet', { lvl: 1, runs: [r('Level two keeps its bullet')] }, '1) Typed numbering is a list item', '2) Like the PDF path reads it', 'a) Letters too', { bullet: 'none', runs: [r('3. Also under an explicit buNone')] }, '1.5 million is a number, not a list'] })
			]
		},
		{
			layout: 'content',
			shapes: [
				sp({ ph: 'title', paras: ['A Grouped Label'] }),
				group({ box: [100, 150, 400, 200] }, [sp({ box: [0, 0, 400, 100], paras: ['Inside a group, top'] }), sp({ box: [0, 200, 400, 100], paras: ['Inside a group, bottom'] })]),
				sp({ box: [600, 150, 300, 100], paras: ['Right of the group'] })
			]
		}
	]
});

const builds = {
	...Object.fromEntries(Object.entries(decks).map(([k, f]) => [`${k}.pptx`, () => buildDeck(f())])),
	// an old binary PowerPoint file (OLE compound file with a "PowerPoint Document" stream)
	'old-format.ppt': () => oleFile('PowerPoint Document'),
	// a password-protected .pptx: Office writes it as an OLE compound file holding "EncryptedPackage"
	'password.pptx': () => oleFile('EncryptedPackage'),
	// a .pptx cut off halfway: the zip's central directory is missing
	'damaged.pptx': () => buildDeck(decks['notes']()).slice(0, 900)
};

for (const [name, make] of Object.entries(builds)) {
	if (only.length && !only.some((o) => name.startsWith(o))) continue;
	nextId = 2;
	writeFileSync(join(OUT, name), make());
	console.log('wrote', name);
}
