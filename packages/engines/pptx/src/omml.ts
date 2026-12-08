/**
 * Office Math (OMML, `m:oMath`) → linear text, written the way the PDF engine writes a rebuilt equation:
 * scripts as `<sup>` / `<sub>` (plain text `^x` / `_x`, bracketed when longer), fractions as `a / b` (bracketed
 * when compound), radicals as `√(x)` with an index as `<sup>n</sup>√(x)`, big operators with their limits as
 * scripts, and spaces around binary operators on the main line.
 */
import { normalizeChars } from '@univerter/engine-pdf-md/shared';
import { child, children, type XNode } from './xml.ts';

export interface MathOut {
	md: string;
	txt: string;
}

const EMPTY: MathOut = { md: '', txt: '' };
const RELATIONS = /^[=≡≈≠≤≥<>±∓×÷→⇒⇔∈∉⊂⊆∝∼≅·∙]$/u;
const SIGNS = /^[+\-−]$/u;

/** Markdown-escape plain math text (it is written verbatim, not through the inline renderer). */
function esc(s: string): string {
	return s
		.replace(/\\/g, '\\\\')
		.replace(/([*_`])/g, '\\$1')
		.replace(/<(?=[A-Za-z/!?])/g, '\\<')
		.replace(/\[(?=[^\]]*\]\()/g, '\\[');
}

/** Compound text gets brackets in a fraction or a long script: "a + b", "x/y", "2n". */
function compound(t: string): boolean {
	// a script on a single group or token does not make it compound: (1+r)^n, x_i
	const s = t.trim().replace(/(?:[\^_](?:[\p{L}\p{N}]+|\([^()]*\)))+$/u, '');
	if (!s) return false;
	if (/^\(.*\)$/.test(s) && balanced(s.slice(1, -1))) return false;
	return /[\s+\-−=/×·]/u.test(s);
}

function balanced(s: string): boolean {
	let d = 0;
	for (const ch of s) {
		if (ch === '(') d++;
		else if (ch === ')' && --d < 0) return false;
	}
	return d === 0;
}

const wrap = (o: MathOut): MathOut => (compound(o.txt) ? { md: `(${o.md})`, txt: `(${o.txt})` } : o);
const cat = (...xs: MathOut[]): MathOut => ({ md: xs.map((x) => x.md).join(''), txt: xs.map((x) => x.txt).join('') });
/** Scripts never nest: a script inside a script is written inline (`_f`, `^2`), as plain text writes every script. */
const flat = (md: string) => md.replace(/<(sub|sup)>(.*?)<\/\1>/g, (_m, k: string, x: string) => `${k === 'sub' ? '\\_' : '^'}${/^[\p{L}\p{N}]+$/u.test(x) ? x : `(${x})`}`);
const sup = (o: MathOut): MathOut => (o.txt.trim() ? { md: `<sup>${flat(o.md.trim())}</sup>`, txt: /^\w+$/u.test(o.txt.trim()) ? `^${o.txt.trim()}` : `^(${o.txt.trim()})` } : EMPTY);
const sub = (o: MathOut): MathOut => (o.txt.trim() ? { md: `<sub>${flat(o.md.trim())}</sub>`, txt: /^\w+$/u.test(o.txt.trim()) ? `_${o.txt.trim()}` : `_(${o.txt.trim()})` } : EMPTY);

const SCRIPTS = new Set(['m:sSub', 'm:sSup', 'm:sSubSup']);
const textNode = (t: string): XNode => ({ n: 'm:r', a: {}, c: [{ n: 'm:t', a: {}, c: [{ n: '#text', a: {}, c: [], t }] }] });

/**
 * A script that runs on past an operator into another scripted term ("R" with subscript "i − R_f", typed for
 * R_i − R_f) is cut at the operator: the part before it is the script, the operator and the rest continue the line.
 */
function splitScript(script: XNode | undefined): { script: XNode[]; rest: XNode[] } | null {
	const kids = script?.c.filter((c) => c.n !== '#text' && c.n !== 'm:ctrlPr') ?? [];
	for (let i = 0; i < kids.length; i++) {
		const k = kids[i]!;
		if (k.n !== 'm:r') continue;
		const t = k.c.filter((c) => c.n === 'm:t').map((c) => c.c.map((x) => x.t ?? '').join('')).join('');
		const at = t.search(/[−+=\-]/u);
		if (at < 0 || (at === 0 && i === 0)) continue;
		const rest = kids.slice(i + 1);
		if (!rest.some((r) => SCRIPTS.has(r.n))) return null;
		const before = t.slice(0, at);
		return { script: [...kids.slice(0, i), ...(before ? [textNode(before)] : [])], rest: [textNode(t.slice(at)), ...rest] };
	}
	return null;
}

const val = (x: XNode | undefined, name: string): string | undefined => child(x, name)?.a['m:val'];

interface Ctx {
	/** Inside a script, a limit or a fraction: no spaces around operators. */
	inner: boolean;
}

/** The text of an `m:r` run, with spaces around binary operators on the main line. */
function runText(r: XNode, prev: string, ctx: Ctx): MathOut {
	let s = '';
	for (const c of r.c) if (c.n === 'm:t') s += c.c.map((t) => t.t ?? '').join('');
	// math italic letters (𝑟, 𝑋) are plain letters in text, as the PDF engine writes them
	s = normalizeChars(s);
	if (!ctx.inner) {
		let out = '';
		const chars = [...s];
		chars.forEach((ch, i) => {
			const before = (prev + out).trimEnd();
			const operand = /[\p{L}\p{N})\]}>.%′″]$/u.test(before);
			if (RELATIONS.test(ch) || (SIGNS.test(ch) && operand)) {
				out = out.trimEnd() + (before ? ' ' : '') + ch + ' ';
				return;
			}
			if (ch === ' ' && /\s$/.test(prev + out)) return;
			out += ch;
		});
		s = out;
	}
	return { md: esc(s), txt: s };
}

/** Linearise a sequence of OMML elements (the children of `m:oMath`, `m:e`, `m:num`…). */
function seq(x: XNode | undefined, ctx: Ctx): MathOut {
	if (!x) return EMPTY;
	let acc: MathOut = { md: '', txt: '' };
	for (const c of x.c) acc = cat(acc, elem(c, acc.txt, ctx));
	return acc;
}

function elem(x: XNode, prev: string, ctx: Ctx): MathOut {
	const inner: Ctx = { inner: true };
	switch (x.n) {
		case 'm:r':
			return runText(x, prev, ctx);
		case 'm:sSup':
			return cat(seq(child(x, 'm:e'), ctx), sup(seq(child(x, 'm:sup'), inner)));
		case 'm:sSub': {
			const split = splitScript(child(x, 'm:sub'));
			if (split) {
				const holder = (c: XNode[]): XNode => ({ n: 'm:e', a: {}, c });
				const head = cat(seq(child(x, 'm:e'), ctx), sub(seq(holder(split.script), inner)));
				return cat(head, seq(holder(split.rest), ctx));
			}
			return cat(seq(child(x, 'm:e'), ctx), sub(seq(child(x, 'm:sub'), inner)));
		}
		case 'm:sSubSup':
			return cat(seq(child(x, 'm:e'), ctx), sub(seq(child(x, 'm:sub'), inner)), sup(seq(child(x, 'm:sup'), inner)));
		case 'm:sPre':
			return cat(sub(seq(child(x, 'm:sub'), inner)), sup(seq(child(x, 'm:sup'), inner)), seq(child(x, 'm:e'), ctx));
		case 'm:f': {
			const n = wrap(trim(seq(child(x, 'm:num'), inner)));
			const d = wrap(trim(seq(child(x, 'm:den'), inner)));
			return { md: `${n.md} / ${d.md}`, txt: `${n.txt} / ${d.txt}` };
		}
		case 'm:rad': {
			const pr = child(x, 'm:radPr');
			const deg = val(pr, 'm:degHide') === '1' ? EMPTY : trim(seq(child(x, 'm:deg'), inner));
			const e = trim(seq(child(x, 'm:e'), ctx));
			const body = /^[\p{L}\p{N}.]+$/u.test(e.txt) || (/^\(.*\)$/.test(e.txt) && balanced(e.txt.slice(1, -1))) ? e : { md: `(${e.md})`, txt: `(${e.txt})` };
			return cat(sup(deg), { md: '√', txt: '√' }, body);
		}
		case 'm:d': {
			const pr = child(x, 'm:dPr');
			const beg = val(pr, 'm:begChr') ?? '(';
			const end = val(pr, 'm:endChr') ?? ')';
			const sep = val(pr, 'm:sepChr') ?? '|';
			const parts = children(x, 'm:e').map((e) => trim(seq(e, ctx)));
			const mid = parts.reduce<MathOut>((a, p, i) => (i ? cat(a, { md: esc(sep), txt: sep }, p) : p), EMPTY);
			return { md: esc(beg) + mid.md + esc(end), txt: beg + mid.txt + end };
		}
		case 'm:nary': {
			const pr = child(x, 'm:naryPr');
			const op = val(pr, 'm:chr') ?? '∫';
			const lo = val(pr, 'm:subHide') === '1' ? EMPTY : sub(seq(child(x, 'm:sub'), inner));
			const hi = val(pr, 'm:supHide') === '1' ? EMPTY : sup(seq(child(x, 'm:sup'), inner));
			const e = trim(seq(child(x, 'm:e'), ctx));
			return cat({ md: op, txt: op }, lo, hi, e.txt ? { md: ' ', txt: ' ' } : EMPTY, e);
		}
		case 'm:func': {
			const name = trim(seq(child(x, 'm:fName'), ctx));
			const e = trim(seq(child(x, 'm:e'), ctx));
			const gap = /^[([]/.test(e.txt) ? EMPTY : { md: ' ', txt: ' ' };
			return cat(name, gap, e);
		}
		case 'm:acc': {
			const ch = val(child(x, 'm:accPr'), 'm:chr') ?? '̂';
			return cat(seq(child(x, 'm:e'), ctx), { md: ch, txt: ch });
		}
		case 'm:bar': {
			const top = (val(child(x, 'm:barPr'), 'm:pos') ?? 'bot') === 'top';
			return cat(seq(child(x, 'm:e'), ctx), { md: top ? '̅' : '̲', txt: top ? '̅' : '̲' });
		}
		case 'm:limLow':
			return cat(seq(child(x, 'm:e'), ctx), sub(seq(child(x, 'm:lim'), inner)));
		case 'm:limUpp':
			return cat(seq(child(x, 'm:e'), ctx), sup(seq(child(x, 'm:lim'), inner)));
		case 'm:m': {
			const rows = children(x, 'm:mr').map((r) => children(r, 'm:e').map((e) => trim(seq(e, inner))));
			const md = rows.map((r) => r.map((c) => c.md).join(', ')).join('; ');
			const txt = rows.map((r) => r.map((c) => c.txt).join(', ')).join('; ');
			return { md: `[${md}]`, txt: `[${txt}]` };
		}
		case 'm:eqArr': {
			const rows = children(x, 'm:e').map((e) => trim(seq(e, ctx)));
			return { md: rows.map((r) => r.md).join('; '), txt: rows.map((r) => r.txt).join('; ') };
		}
		case 'm:box':
		case 'm:borderBox':
		case 'm:phant':
		case 'm:groupChr':
			return seq(child(x, 'm:e'), ctx);
		case 'm:oMath':
			return seq(x, ctx);
		default:
			return EMPTY;
	}
}

function trim(o: MathOut): MathOut {
	return { md: o.md.replace(/\s+/g, ' ').trim(), txt: o.txt.replace(/\s+/g, ' ').trim() };
}

/** One equation (`m:oMath`) or a display block (`m:oMathPara`: its equations joined with "; "). */
export function linearMath(x: XNode): MathOut {
	if (x.n === 'm:oMathPara') {
		const parts = children(x, 'm:oMath').map((m) => trim(seq(m, { inner: false })));
		return { md: parts.map((p) => p.md).join('; '), txt: parts.map((p) => p.txt).join('; ') };
	}
	return trim(seq(x, { inner: false }));
}
