/**
 * MTEF: the binary equation format inside an OLE equation's "Equation Native" stream (Equation Editor 3.0 writes
 * version 3, MathType 4+ writes version 5). It holds the equation's structure (characters, templates for fractions,
 * radicals, scripts, fences, big operators, piles and matrices), so it reads exactly where the preview's drawing only
 * gives positions. Our own reader, after Design Science's published MTEF 3 / 5 descriptions; anything it does not
 * recognise makes the whole equation unreadable (`null`), never a guess.
 */

export type MNode =
	| { t: 'line'; items: MNode[]; null?: boolean }
	/** `small`: drawn at a script size on a main line (SUB / SUB2 size record); `dy`: its vertical nudge (+ = down). */
	| { t: 'char'; tf: number; code: number; embell: number[]; small?: boolean; dy?: number }
	| { t: 'tmpl'; sel: number; vari: number; kids: MNode[] }
	| { t: 'pile'; lines: MNode[] }
	| { t: 'matrix'; rows: number; cols: number; cells: MNode[] };

export interface Mtef {
	version: number;
	/** The equation's top-level objects (usually one line or one pile). */
	body: MNode[];
}

class Reader {
	at = 0;
	readonly b: Uint8Array;
	constructor(b: Uint8Array) {
		this.b = b;
	}
	get done() {
		return this.at >= this.b.length;
	}
	u8(): number {
		if (this.at >= this.b.length) throw new Error('eof');
		return this.b[this.at++]!;
	}
	u16(): number {
		const lo = this.u8();
		return lo | (this.u8() << 8);
	}
	str(): string {
		let s = '';
		for (let c = this.u8(); c; c = this.u8()) s += String.fromCharCode(c);
		return s;
	}
	skip(n: number) {
		if (this.at + n > this.b.length) throw new Error('eof');
		this.at += n;
	}
}

/** The MTEF bytes of an "Equation Native" stream (after its 28-byte header), or null. */
export function mtefOf(stream: Uint8Array): Uint8Array | null {
	if (stream.length < 34) return null;
	const hdr = stream[0]! | (stream[1]! << 8);
	if (hdr < 28 || hdr >= stream.length) return null;
	return stream.subarray(hdr);
}

/* ---------------------------------------------------------------- version 3 */

/** A nudge: two offset bytes (biased by 128), or 128, 128 then two 16-bit offsets. Returns the vertical offset. */
function nudge3(r: Reader): number {
	const dx = r.u8();
	const dy = r.u8();
	if (dx === 128 && dy === 128) {
		r.u16();
		const y = r.u16();
		return y > 0x7fff ? y - 0x10000 : y;
	}
	return dy - 128;
}

function ruler3(r: Reader) {
	const n = r.u8();
	r.skip(n * 3);
}

/** Records until END (version 3: type in the low nibble, options in the high nibble). */
function list3(r: Reader): MNode[] {
	const out: MNode[] = [];
	let small = false;
	for (let guard = 0; guard < 100_000; guard++) {
		const tag = r.u8();
		const type = tag & 0x0f;
		const opt = tag >> 4;
		if (type === 0) return out;
		let dy = 0;
		if (type <= 7 && opt & 0x8) dy = nudge3(r);
		if (type >= 9 && type <= 14) small = type === 11 || type === 12;
		switch (type) {
			case 1: {
				if (opt & 0x4) r.u16();
				if (opt & 0x2) ruler3(r);
				out.push(opt & 0x1 ? { t: 'line', items: [], null: true } : { t: 'line', items: list3(r) });
				break;
			}
			case 2: {
				const tf = r.u8() - 128;
				const code = r.u16();
				const embell: number[] = [];
				if (opt & 0x2) for (const e of list3(r)) if (e.t === 'char') embell.push(e.code);
				out.push({ t: 'char', tf, code, embell, ...(small ? { small } : {}), ...(dy ? { dy } : {}) });
				break;
			}
			case 3: {
				const sel = r.u8();
				const vari = r.u8();
				r.u8(); // template-specific options
				out.push({ t: 'tmpl', sel, vari, kids: list3(r) });
				break;
			}
			case 4: {
				r.u8();
				r.u8();
				if (opt & 0x2) ruler3(r);
				out.push({ t: 'pile', lines: list3(r) });
				break;
			}
			case 5: {
				r.u8();
				r.u8();
				r.u8();
				const rows = r.u8();
				const cols = r.u8();
				r.skip(Math.ceil(((rows + 1) * 2) / 8) + Math.ceil(((cols + 1) * 2) / 8));
				out.push({ t: 'matrix', rows, cols, cells: list3(r) });
				break;
			}
			case 6: {
				// an embellishment: reported to its character as a pseudo-char with the embellishment type as code
				out.push({ t: 'char', tf: -999, code: r.u8(), embell: [] });
				break;
			}
			case 7:
				ruler3(r);
				break;
			case 8:
				r.u8();
				r.u8();
				r.str();
				break;
			case 9: {
				const b = r.u8();
				if (b === 101) r.u16();
				else if (b === 100) {
					r.u8();
					r.u16();
				} else r.u8();
				break;
			}
			case 10:
			case 11:
			case 12:
			case 13:
			case 14:
				break;
			default:
				throw new Error(`MTEF 3: unknown record ${type}`);
		}
	}
	throw new Error('MTEF 3: too many records');
}

/* ---------------------------------------------------------------- version 5 */

function uint5(r: Reader): number {
	const b = r.u8();
	return b === 255 ? r.u16() : b;
}

function nudge5(r: Reader, opts: number): number {
	return opts & 0x08 ? nudge3(r) : 0;
}

/** A nibble-encoded dimension array (EQN_PREFS): `count` values, each a unit nibble then digits up to 0xF. */
function dims5(r: Reader) {
	const count = r.u8();
	let values = 0;
	let high = true;
	let byte = 0;
	let inValue = false;
	while (values < count) {
		let nib: number;
		if (high) {
			byte = r.u8();
			nib = byte >> 4;
		} else nib = byte & 0x0f;
		high = !high;
		if (!inValue) inValue = true; // the unit nibble
		else if (nib === 0xf) {
			values++;
			inValue = false;
		}
	}
}

function list5(r: Reader): MNode[] {
	const out: MNode[] = [];
	let small = false;
	for (let guard = 0; guard < 100_000; guard++) {
		const tag = r.u8();
		if (tag >= 9 && tag <= 14) small = tag === 11 || tag === 12;
		switch (tag) {
			case 0:
				return out;
			case 1: {
				const o = r.u8();
				nudge5(r, o);
				if (o & 0x04) r.u16();
				if (o & 0x02) {
					if (r.u8() !== 7) throw new Error('MTEF 5: ruler expected');
					ruler3(r);
				}
				out.push(o & 0x01 ? { t: 'line', items: [], null: true } : { t: 'line', items: list5(r) });
				break;
			}
			case 2: {
				const o = r.u8();
				const dy = nudge5(r, o);
				const tf = r.u8() - 128;
				let code = 0;
				if (!(o & 0x20)) code = r.u16();
				if (o & 0x04) {
					const c8 = r.u8();
					if (o & 0x20) code = c8;
				}
				if (o & 0x10) {
					const c16 = r.u16();
					if (o & 0x20) code = c16;
				}
				const embell: number[] = [];
				if (o & 0x01) for (const e of list5(r)) if (e.t === 'char') embell.push(e.code);
				out.push({ t: 'char', tf, code, embell, ...(small ? { small } : {}), ...(dy ? { dy } : {}) });
				break;
			}
			case 3: {
				const o = r.u8();
				nudge5(r, o);
				const sel = r.u8();
				let vari = r.u8();
				if (vari & 0x80) vari = (vari & 0x7f) | (r.u8() << 7);
				r.u8();
				out.push({ t: 'tmpl', sel, vari, kids: list5(r) });
				break;
			}
			case 4: {
				const o = r.u8();
				nudge5(r, o);
				r.u8();
				r.u8();
				if (o & 0x02) {
					if (r.u8() !== 7) throw new Error('MTEF 5: ruler expected');
					ruler3(r);
				}
				out.push({ t: 'pile', lines: list5(r) });
				break;
			}
			case 5: {
				const o = r.u8();
				nudge5(r, o);
				r.u8();
				r.u8();
				r.u8();
				const rows = r.u8();
				const cols = r.u8();
				r.skip(Math.ceil(((rows + 1) * 2) / 8) + Math.ceil(((cols + 1) * 2) / 8));
				out.push({ t: 'matrix', rows, cols, cells: list5(r) });
				break;
			}
			case 6: {
				const o = r.u8();
				nudge5(r, o);
				out.push({ t: 'char', tf: -999, code: r.u8(), embell: [] });
				break;
			}
			case 7:
				ruler3(r);
				break;
			case 8:
				uint5(r);
				r.u8();
				break;
			case 9: {
				const b = r.u8();
				if (b === 101) r.u16();
				else if (b === 100) {
					r.u8();
					r.u16();
				} else r.u8();
				break;
			}
			case 10:
			case 11:
			case 12:
			case 13:
			case 14:
				break;
			case 15:
				uint5(r);
				break;
			case 16: {
				const o = r.u8();
				r.skip(o & 0x01 ? 8 : 6);
				if (o & 0x04) r.str();
				break;
			}
			case 17:
				uint5(r);
				r.str();
				break;
			case 18: {
				r.u8();
				dims5(r);
				dims5(r);
				const n = r.u8();
				for (let k = 0; k < n; k++) if (r.u8()) r.u8();
				break;
			}
			case 19:
				r.str();
				break;
			default:
				if (tag >= 100) {
					r.skip(uint5(r));
					break;
				}
				throw new Error(`MTEF 5: unknown record ${tag}`);
		}
	}
	throw new Error('MTEF 5: too many records');
}

/** Parse MTEF 3 or 5; null when the data is anything else or does not parse to the end cleanly. */
export function parseMtef(b: Uint8Array): Mtef | null {
	const version = b[0];
	if (version !== 3 && version !== 5) return null;
	const r = new Reader(b);
	try {
		r.skip(5);
		if (version === 5) {
			r.str(); // application key ("DSMT6")
			r.u8(); // equation options
		}
		const body = version === 3 ? list3(r) : list5(r);
		return { version, body };
	} catch {
		return null;
	}
}

/* ---------------------------------------------------------------- linear text */

export interface MathOut {
	md: string;
	txt: string;
}

const EMPTY: MathOut = { md: '', txt: '' };
const BIG_OPS = new Set(['∑', '∏', '∐', '∫', '∬', '∭', '∮', '⋃', '⋂', '⋁', '⋀']);
const FENCES = new Set(['(', ')', '[', ']', '{', '}', '|', '‖', '⟨', '⟩', '〈', '〉', '⌊', '⌋', '⌈', '⌉', ' ', '']);
const RELATIONS = /^[=≡≈≠≤≥<>±∓×÷→⇒⇔∈∉⊂⊆∝∼≅·]$/u;
const SIGNS = /^[+\-−]$/u;
/** Embellishments (MTEF types) → combining marks or primes. */
const EMBELL: Record<number, string> = { 2: '\u0307', 3: '\u0308', 4: '\u20db', 5: '′', 6: '″', 7: '‵', 8: '\u0303', 9: '\u0302', 11: '\u20d7', 12: '\u20d6', 13: '\u20e1', 17: '\u0305', 18: '‴', 24: '\u0332' };

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/([*_`])/g, '\\$1').replace(/<(?=[A-Za-z/!?])/g, '\\<').replace(/\[(?=[^\]]*\]\()/g, '\\[');
const cat = (...xs: MathOut[]): MathOut => ({ md: xs.map((x) => x.md).join(''), txt: xs.map((x) => x.txt).join('') });
const trim = (o: MathOut): MathOut => ({ md: o.md.replace(/\s+/g, ' ').trim(), txt: o.txt.replace(/\s+/g, ' ').trim() });

function balanced(s: string): boolean {
	let d = 0;
	for (const ch of s) {
		if (ch === '(') d++;
		else if (ch === ')' && --d < 0) return false;
	}
	return d === 0;
}
function compound(t: string): boolean {
	const s = t.trim().replace(/(?:[\^_](?:[\p{L}\p{N}]+|\([^()]*\)))+$/u, '');
	if (!s) return false;
	if (/^\(.*\)$/.test(s) && balanced(s.slice(1, -1))) return false;
	return /[\s+\-−=/×·]/u.test(s);
}
const wrap = (o: MathOut): MathOut => (compound(o.txt) ? { md: `(${o.md})`, txt: `(${o.txt})` } : o);

/** A script: `<sup>`/`<sub>` on the main line; inside another script, plain `^x` / `_x` (scripts never nest). */
function script(kind: 'sup' | 'sub', o: MathOut, inScript: boolean): MathOut {
	const t = trim(o);
	if (!t.txt) return EMPTY;
	const mark = kind === 'sup' ? '^' : '_';
	const plain = /^[\p{L}\p{N}]+$/u.test(t.txt) ? `${mark}${t.txt}` : `${mark}(${t.txt})`;
	if (inScript) return { md: esc(plain), txt: plain };
	return { md: `<${kind}>${t.md}</${kind}>`, txt: plain };
}

interface Ctx {
	version: number;
	/** Inside a script or a limit: no spaces around operators, no nested script tags. */
	script: boolean;
	/** Inside a fraction, root or fence: no spaces around operators. */
	tight: boolean;
}

/** A character's text: the MathType private range is spacing, dropped. */
function charText(n: Extract<MNode, { t: 'char' }>): string {
	if (n.tf === -999) return '';
	if (n.code >= 0xe000 && n.code <= 0xf8ff) return '';
	let s = n.code < 32 ? '' : String.fromCodePoint(n.code);
	for (const e of n.embell) s += EMBELL[e] ?? '';
	return s;
}

class Unknown extends Error {}

const isFraction = (n: MNode | undefined, version: number) => n?.t === 'tmpl' && (version === 3 ? n.sel === 14 || n.sel === 41 : n.sel === 11) && !n.kids.some((k) => k.t === 'char');
const OPERAND_END = /[\p{L}\p{N})\]}%$>]$/u;
const OPERAND_START = /^[\p{L}\p{N}(\[{$√<∑∏∫∮]/u;

function line(n: MNode | undefined, c: Ctx): MathOut {
	if (!n || n.t !== 'line' || n.null) return n && n.t !== 'line' ? obj(n, c, '') : EMPTY;
	const items = n.items;
	let acc: MathOut = EMPTY;
	for (let i = 0; i < items.length; i++) {
		const it = items[i]!;
		// characters set at a script size on a main line and nudged down (up): a subscript (superscript) typed by hand
		// (no nudge: a small character after a full-size one is still its subscript, as the preview draws it lowered)
		if (!c.script && it.t === 'char' && it.small && charText(it).trim() && i > 0) {
			const down = (it.dy ?? 0) >= 0;
			let j = i;
			let run = '';
			while (j < items.length) {
				const x = items[j]!;
				if (x.t !== 'char' || !x.small || !charText(x).trim() || (j > i && x.dy && x.dy > 0 !== down)) break;
				run += charText(x);
				j++;
			}
			acc = cat(acc, script(down ? 'sub' : 'sup', { md: esc(run), txt: run }, false));
			i = j - 1;
			continue;
		}
		let out = obj(it, c, acc.txt);
		// a fraction written next to an operand ("$1,000" then 1/(1+r)^20) is bracketed, never glued to it
		if (isFraction(it, c.version) && out.txt && (OPERAND_END.test(acc.txt) || OPERAND_START.test(items[i + 1] ? obj(items[i + 1]!, c, '').txt : ''))) out = { md: `(${out.md})`, txt: `(${out.txt})` };
		acc = cat(acc, out);
	}
	return acc;
}

function obj(n: MNode, c: Ctx, prev: string): MathOut {
	switch (n.t) {
		case 'char': {
			const ch = charText(n);
			if (!ch) return EMPTY;
			if (!c.script && !c.tight && (RELATIONS.test(ch) || (SIGNS.test(ch) && /[\p{L}\p{N})\]}>.%]$/u.test(prev.trimEnd())))) {
				const pre = prev && !/\s$/.test(prev) ? ' ' : '';
				return { md: `${pre}${esc(ch)} `, txt: `${pre}${ch} ` };
			}
			if (ch === ' ' && /\s$/.test(prev)) return EMPTY;
			return { md: esc(ch), txt: ch };
		}
		case 'line':
			return line(n, c);
		case 'pile': {
			const parts = n.lines.map((l) => trim(line(l, c))).filter((p) => p.txt);
			return { md: parts.map((p) => p.md).join('; '), txt: parts.map((p) => p.txt).join('; ') };
		}
		case 'matrix': {
			const cells = n.cells.map((l) => trim(line(l, { ...c, tight: true })));
			const rows: MathOut[][] = [];
			for (let r = 0; r < n.rows; r++) rows.push(cells.slice(r * n.cols, (r + 1) * n.cols));
			return { md: `[${rows.map((r) => r.map((x) => x.md).join(', ')).join('; ')}]`, txt: `[${rows.map((r) => r.map((x) => x.txt).join(', ')).join('; ')}]` };
		}
		case 'tmpl':
			return template(n, c);
	}
}

function template(n: Extract<MNode, { t: 'tmpl' }>, c: Ctx): MathOut {
	const lines = n.kids.filter((k) => k.t === 'line' || k.t === 'pile');
	const chars = n.kids.filter((k): k is Extract<MNode, { t: 'char' }> => k.t === 'char').map(charText);
	const tight = { ...c, tight: true };
	const inner = { ...c, script: true, tight: true };
	// big operators: the operator character comes last, after [main][lower][upper]
	const op = chars.find((ch) => BIG_OPS.has(ch));
	if (op) {
		const [main, lo, hi] = lines;
		const body = trim(line(main, c));
		return cat({ md: op, txt: op }, script('sub', line(lo, inner), c.script), script('sup', line(hi, inner), c.script), body.txt ? { md: ' ', txt: ' ' } : EMPTY, body);
	}
	const fraction = (num: MNode | undefined, den: MNode | undefined): MathOut => {
		const a = wrap(trim(line(num, tight)));
		const b = wrap(trim(line(den, tight)));
		return { md: `${a.md} / ${b.md}`, txt: `${a.txt} / ${b.txt}` };
	};
	const root = (rad: MNode | undefined, idx: MNode | undefined): MathOut => {
		const e = trim(line(rad, tight));
		const body = /^[\p{L}\p{N}.]+$/u.test(e.txt) || (/^\(.*\)$/.test(e.txt) && balanced(e.txt.slice(1, -1))) ? e : { md: `(${e.md})`, txt: `(${e.txt})` };
		return cat(script('sup', line(idx, inner), c.script), { md: '√', txt: '√' }, body);
	};
	const scripts = (sub: MNode | undefined, sup: MNode | undefined): MathOut => cat(script('sub', line(sub, inner), c.script), script('sup', line(sup, inner), c.script));
	const over = (main: MNode | undefined, mark: string): MathOut => {
		const m = trim(line(main, c));
		return m.txt.length === 1 ? { md: m.md + mark, txt: m.txt + mark } : m;
	};
	// fences: one line and its delimiter characters
	if (lines.length === 1 && chars.length >= 1 && chars.every((ch) => FENCES.has(ch))) {
		const [l = '', r = ''] = chars.map((ch) => ch.trim());
		const m = trim(line(lines[0], tight));
		return { md: esc(l) + m.md + esc(r), txt: l + m.txt + r };
	}
	if (c.version === 3) {
		switch (n.sel) {
			case 13:
				return root(lines[0], lines[1]);
			case 14:
			case 41:
				return fraction(lines[0], lines[1]);
			case 15:
				return scripts(lines[0], lines[1]);
			case 16:
				return over(lines[0], '\u0332');
			case 17:
				return over(lines[0], '\u0305');
		}
	} else {
		switch (n.sel) {
			case 10:
				return root(lines[0], lines[1]);
			case 11:
				return fraction(lines[0], lines[1]);
			case 12:
				return over(lines[0], '\u0332');
			case 13:
				return over(lines[0], '\u0305');
			case 27:
				return script('sub', line(lines[0], inner), c.script);
			case 28:
				return script('sup', line(lines[1], inner), c.script);
			case 29:
				return scripts(lines[0], lines[1]);
		}
	}
	throw new Unknown(`template ${n.sel}`);
}

/**
 * An equation as linear text, one entry per top-level line (a pile of lines → several), or null when a template is
 * not one we know (then the equation is not read from MTEF at all).
 */
export function linearMtef(m: Mtef): MathOut[] | null {
	const c: Ctx = { version: m.version, script: false, tight: false };
	try {
		const out: MathOut[] = [];
		for (const n of m.body) {
			if (n.t === 'pile') for (const l of n.lines) out.push(trim(line(l, c)));
			else out.push(trim(obj(n, c, '')));
		}
		return out.filter((o) => o.txt);
	} catch (e) {
		if (e instanceof Unknown) return null;
		throw e;
	}
}

/** Letters and digits of an equation's text, for comparing it with what its preview draws. */
export function signature(s: string): string[] {
	return [...s.normalize('NFKC')].filter((ch) => /[\p{L}\p{N}]/u.test(ch));
}
