/**
 * Tables. Two detectors, both conservative (a broken table is worse than text rows):
 *
 * 1. **Ruled tables** (`ruledTables`), found before reading order: painted rules and cell fills that touch each
 *    other form a cluster; the cluster's rule / fill edges give the column and row boundaries. Text lines whose
 *    centre lies inside the cluster are claimed by it (lines that straddle its border veto it), split at column
 *    boundaries span by span (never inside a span, so never inside a word), and every cell's lines are joined.
 * 2. **Aligned tables** (`alignedTable`), found by the layout stage in a group of rows whose gutters were rejected as
 *    "table-like" (short, row-aligned fragments): the longest run of rows with at least two fragments, columns
 *    from the modal fragment count, wrapped cell lines joined when the row pitch is bimodal.
 *
 * Grids that are too sparse, too ragged or hold prose are rejected. A grid that is plausible but irregular comes
 * back with `list: true`, and is written as one list item per row instead of a GFM table.
 */
import { finishLine, lineText, type Line, type Span } from './lines.ts';
import type { Box, Rule } from './types.ts';

export interface Table {
	box: Box;
	/** rows × columns × lines (reading order inside a cell) */
	cells: Line[][][];
	/** Low confidence: render one list item per row. */
	list?: boolean;
	ruled: boolean;
}

const median = (xs: number[]) => {
	if (!xs.length) return 0;
	const s = xs.slice().sort((a, b) => a - b);
	return s[Math.floor(s.length / 2)]!;
};
const cx = (l: Line) => (l.x0 + l.x1) / 2;
const cy = (l: Line) => (l.top + l.bottom) / 2;
const textOf = (l: Line) => l.spans.map((s) => s.text).join('').trim();

/** Merge sorted coordinates closer than `tol`. */
function cluster(vals: number[], tol: number): number[] {
	const s = vals.slice().sort((a, b) => a - b);
	const out: number[] = [];
	for (const v of s) {
		if (out.length && v - out[out.length - 1]! <= tol) continue;
		out.push(v);
	}
	return out;
}

/** Split a line's spans at the given x boundaries (by span centre); returns one line per column touched. */
function splitAt(l: Line, bounds: number[]): Array<{ col: number; line: Line }> {
	const colOf = (x: number) => {
		let c = 0;
		while (c < bounds.length - 2 && x >= bounds[c + 1]!) c++;
		return c;
	};
	const groups = new Map<number, Span[]>();
	for (const sp of l.spans) {
		const c = colOf((sp.x0 + sp.x1) / 2);
		(groups.get(c) ?? groups.set(c, []).get(c)!).push(sp);
	}
	if (groups.size === 1) return [{ col: groups.keys().next().value as number, line: l }];
	const out: Array<{ col: number; line: Line }> = [];
	for (const [col, spans] of groups) {
		const trimmed = spans.filter((s, i) => s.text.trim() || (i > 0 && i < spans.length - 1));
		if (!trimmed.some((s) => s.text.trim())) continue;
		const first = { ...trimmed[0]!, spaceBefore: false };
		out.push({ col, line: finishLine([first, ...trimmed.slice(1)], l.page) });
	}
	return out;
}

/**
 * A row's runs, each assigned to the column whose x range it overlaps most, in column order: one line per column, or
 * null when a column gets nothing, a run overlaps none, or one column's runs are not next to each other.
 */
function splitByOverlap(head: Line[], x0s: number[], x1s: number[]): Line[] | null {
	const k = x0s.length;
	const groups: Span[][] = Array.from({ length: k }, () => []);
	const order: number[] = [];
	for (const l of head)
		for (const sp of l.spans) {
			if (!sp.text.trim()) continue;
			let best = -1;
			let bestOv = 0;
			for (let c = 0; c < k; c++) {
				const ov = Math.min(sp.x1, x1s[c]!) - Math.max(sp.x0, x0s[c]!);
				if (ov > bestOv) ((bestOv = ov), (best = c));
			}
			if (best < 0) return null;
			if (order.length && order[order.length - 1] !== best && order.includes(best)) return null;
			if (order[order.length - 1] !== best) order.push(best);
			groups[best]!.push(sp);
		}
	if (groups.some((g) => !g.length)) return null;
	const page = head[0]!.page;
	return groups.map((g) => finishLine(g.map((sp, i) => (i === 0 ? { ...sp, spaceBefore: false } : sp)), page));
}

/** Order a cell's lines top to bottom, left to right. */
function sortCell(ls: Line[]): Line[] {
	return ls.sort((a, b) => (Math.abs(a.y - b.y) <= 0.3 * Math.min(a.size, b.size) ? a.x0 - b.x0 : a.y - b.y));
}

/** Drop empty rows / columns; null when fewer than 2 × 2 remain. */
function compact(cells: Line[][][]): Line[][][] | null {
	let rows = cells.filter((r) => r.some((c) => c.length));
	if (!rows.length) return null;
	const nCols = rows[0]!.length;
	const keep = [...Array(nCols).keys()].filter((c) => rows.some((r) => r[c]!.length));
	rows = rows.map((r) => keep.map((c) => r[c]!));
	if (rows.length < 2 || keep.length < 2) return null;
	return rows;
}

/** Shared sanity checks: enough filled cells, no prose paragraphs posing as cells. */
function plausible(cells: Line[][][], ruled: boolean): boolean {
	const total = cells.length * cells[0]!.length;
	const filled = cells.reduce((n, r) => n + r.filter((c) => c.length).length, 0);
	if (filled / total < (ruled ? 0.35 : 0.55)) return false;
	// at least two columns hold text in at least two rows
	const cols = cells[0]!.map((_, c) => cells.filter((r) => r[c]!.length).length);
	if (cols.filter((n) => n >= 2).length < 2) return false;
	const lens = cells.flat().filter((c) => c.length).map((c) => c.map(textOf).join(' ').length);
	if (!ruled && median(lens) > 40) return false;
	if (Math.max(...lens) > (ruled ? 600 : 200)) return false;
	return true;
}

const touches = (a: Box, b: Box, tol: number) => a.x0 <= b.x1 + tol && b.x0 <= a.x1 + tol && a.y0 <= b.y1 + tol && b.y0 <= a.y1 + tol;

/**
 * Ruled tables on one page. Returns the tables and the lines they claimed (the caller removes them from the
 * page's text flow).
 */
export function ruledTables(lines: Line[], rules: readonly Rule[], fills: readonly Box[], pageW: number, pageH: number): { tables: Table[]; used: Set<Line> } {
	const tables: Table[] = [];
	const used = new Set<Line>();
	const parts: Array<Box & { kind: 'h' | 'v' | 'f' }> = [
		...rules.map((r) => ({ x0: r.x0, y0: r.y0, x1: r.x1, y1: r.y1, kind: r.dir })),
		...fills.map((f) => ({ ...f, kind: 'f' as const }))
	];
	if (parts.length < 4 || parts.length > 4000) return { tables, used };
	// union-find over touching parts
	const parent = parts.map((_, i) => i);
	const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
	const order = parts.map((_, i) => i).sort((a, b) => parts[a]!.x0 - parts[b]!.x0);
	for (let a = 0; a < order.length; a++) {
		const pa = parts[order[a]!]!;
		for (let b = a + 1; b < order.length; b++) {
			const pb = parts[order[b]!]!;
			if (pb.x0 > pa.x1 + 2) break;
			if (touches(pa, pb, 2)) parent[find(order[a]!)] = find(order[b]!);
		}
	}
	const groups = new Map<number, typeof parts>();
	parts.forEach((p, i) => {
		const r = find(i);
		(groups.get(r) ?? groups.set(r, []).get(r)!).push(p);
	});
	for (const g of groups.values()) {
		const hs = g.filter((p) => p.kind === 'h');
		const vs = g.filter((p) => p.kind === 'v');
		const fs = g.filter((p) => p.kind === 'f');
		// a grid needs structure in both directions: rules both ways, or several fills tiling a rectangle
		if (!((hs.length >= 2 && vs.length >= 2) || fs.length >= 4 || (hs.length >= 3 && fs.length >= 2))) continue;
		const box = { x0: Math.min(...g.map((p) => p.x0)), y0: Math.min(...g.map((p) => p.y0)), x1: Math.max(...g.map((p) => p.x1)), y1: Math.max(...g.map((p) => p.y1)) };
		const w = box.x1 - box.x0;
		const h = box.y1 - box.y0;
		if (w < 40 || h < 12 || (w > pageW * 0.97 && h > pageH * 0.9)) continue;
		// horizontal rules much wider than the grid are page decoration, not part of it
		const xb = cluster([...vs.map((v) => (v.x0 + v.x1) / 2), ...fs.flatMap((f) => [f.x0, f.x1]), box.x0, box.x1], 2.5);
		const yb = cluster([...hs.map((r) => (r.y0 + r.y1) / 2), ...fs.flatMap((f) => [f.y0, f.y1]), box.y0, box.y1], 2.5);
		if (xb.length < 3 || yb.length < 3) continue;
		const inside = lines.filter((l) => !used.has(l) && cx(l) > box.x0 && cx(l) < box.x1 && cy(l) > box.y0 && cy(l) < box.y1);
		if (inside.length < 3) continue;
		// a line that sticks far out of the grid means the rules frame something else (a text box, a chart)
		const tol = 3;
		if (inside.some((l) => l.x0 < box.x0 - tol || l.x1 > box.x1 + tol || l.top < box.y0 - l.size * 0.5 || l.bottom > box.y1 + l.size * 0.5)) continue;
		const straddle = lines.some((l) => !inside.includes(l) && l.x1 > box.x0 + tol && l.x0 < box.x1 - tol && l.bottom > box.y0 + l.size * 0.3 && l.top < box.y1 - l.size * 0.3);
		if (straddle) continue;
		const rowOf = (y: number) => {
			let r = 0;
			while (r < yb.length - 2 && y >= yb[r + 1]!) r++;
			return r;
		};
		let cells: Line[][][] = Array.from({ length: yb.length - 1 }, () => Array.from({ length: xb.length - 1 }, () => [] as Line[]));
		for (const l of inside) for (const part of splitAt(l, xb)) cells[rowOf(cy(l))]![part.col]!.push(part.line);
		const compacted = compact(cells);
		if (!compacted) continue;
		cells = compacted.map((r) => r.map(sortCell));
		if (!plausible(cells, true)) continue;
		for (const l of inside) used.add(l);
		tables.push({ box, cells, ruled: true });
	}
	return { tables, used };
}

/** Rows of fragments by baseline (fragments = lines after the tab split). */
function rowsOf(lines: Line[]): Line[][] {
	const sorted = lines.slice().sort((a, b) => a.y - b.y);
	const rows: Line[][] = [];
	for (const l of sorted) {
		const r = rows[rows.length - 1];
		if (r && Math.abs(r[0]!.y - l.y) <= 0.3 * Math.min(r[0]!.size, l.size)) r.push(l);
		else rows.push([l]);
	}
	for (const r of rows) r.sort((a, b) => a.x0 - b.x0);
	return rows;
}

export interface AlignedResult {
	table: Table;
	/** Lines of the group above / below the table run (left to the normal flow). */
	before: Line[];
	after: Line[];
}

/**
 * An unruled table in a group of rows whose gutters the layout stage judged table-like. Null when the rows do not
 * form a confident grid.
 */
export function alignedTable(lines: Line[], splitRows = false): AlignedResult | null {
	if (lines.length < 6) return null;
	const rows = rowsOf(lines);
	// the longest run of rows with ≥ 2 fragments (single-fragment rows allowed inside when short: wrapped cells)
	let best: [number, number] = [0, -1];
	for (let i = 0; i < rows.length; i++) {
		if (rows[i]!.length < 2) continue;
		let j = i;
		while (j + 1 < rows.length && (rows[j + 1]!.length >= 2 || (j + 2 < rows.length && rows[j + 2]!.length >= 2 && rows[j + 1]!.length === 1))) j++;
		while (j > i && rows[j]!.length < 2) j--;
		if (j - i > best[1] - best[0]) best = [i, j];
		i = j;
	}
	const [a, b] = best;
	if (b - a + 1 < 3) return null;
	let run = rows.slice(a, b + 1);
	const size = median(run.flat().map((l) => l.size));
	// bimodal row pitch: lines closer than the regular pitch are wrapped lines of the row above
	const gaps = run.slice(1).map((r, k) => r[0]!.y - run[k]![0]!.y);
	const minGap = Math.min(...gaps);
	const maxGap = Math.max(...gaps);
	if (maxGap > minGap * 1.25 && maxGap - minGap > 0.25 * size) {
		const merged: Line[][] = [run[0]!.slice()];
		run.slice(1).forEach((r, k) => {
			if (gaps[k]! <= minGap * 1.12) merged[merged.length - 1]!.push(...r);
			else merged.push(r.slice());
		});
		run = merged;
	}
	// columns: the modal number of fragments per row (by baseline sub-row: the first line of each fragment stack)
	const counts = new Map<number, number>();
	const firstRow = (r: Line[]) => {
		const y0 = Math.min(...r.map((l) => l.y));
		return r.filter((l) => l.y - y0 <= 0.3 * l.size);
	};
	for (const r of run) {
		const k = firstRow(r).length;
		counts.set(k, (counts.get(k) ?? 0) + 1);
	}
	let k = 0;
	let kRows = 0;
	for (const [n, c] of counts) if (n >= 2 && (c > kRows || (c === kRows && n > k))) ((k = n), (kRows = c));
	if (k < 2 || kRows / run.length < 0.6 || kRows < 2) return null;
	// column centres from the rows that have exactly k fragments, assigned in order
	const modal = run.filter((r) => firstRow(r).length === k);
	const colX0 = [...Array(k).keys()].map((c) => median(modal.map((r) => firstRow(r)[c]!.x0)));
	const colX1 = [...Array(k).keys()].map((c) => median(modal.map((r) => firstRow(r)[c]!.x1)));
	// each column must be aligned (left, right or centre) in most modal rows
	for (let c = 0; c < k; c++) {
		const aligned = modal.filter((r) => {
			const f = firstRow(r)[c]!;
			const tol = 0.6 * f.size;
			return Math.abs(f.x0 - colX0[c]!) <= tol || Math.abs(f.x1 - colX1[c]!) <= tol || Math.abs(cx(f) - (colX0[c]! + colX1[c]!) / 2) <= tol;
		}).length;
		if (aligned / modal.length < 0.6) return null;
	}
	for (let c = 1; c < k; c++) if (colX0[c]! <= colX1[c - 1]! - 0.2 * size) return null;
	const nearest = (l: Line) => {
		let bestC = 0;
		let bestD = Infinity;
		for (let c = 0; c < k; c++) {
			const d = Math.min(Math.abs(l.x0 - colX0[c]!), Math.abs(l.x1 - colX1[c]!), Math.abs(cx(l) - (colX0[c]! + colX1[c]!) / 2));
			if (d < bestD) ((bestD = d), (bestC = c));
		}
		return bestC;
	};
	// a header written as one fragment just above the run ("Year Return"): split it at the column boundaries when
	// every run falls cleanly into one column and every column gets one
	let headerFrom = a;
	const above = rows[a - 1];
	if (above && above.length < k && run[0]![0]!.y - above[0]!.y <= 1.8 * Math.max(...gaps, size)) {
		const bounds = [-Infinity, ...colX0.slice(1).map((x0, c) => (colX1[c]! + x0) / 2), Infinity];
		const parts = above.flatMap((l) => splitAt(l, bounds));
		const cols = new Set(parts.map((p) => p.col));
		const clean = above.every((l) => l.spans.every((sp) => !sp.text.trim() || bounds.every((bd) => !(sp.x0 < bd - 0.2 * size && sp.x1 > bd + 0.2 * size))));
		if (clean && cols.size === k && parts.length === k) {
			const hdr: Line[] = parts.sort((p, q) => p.col - q.col).map((p) => p.line);
			run.unshift(hdr);
			headerFrom = a - 1;
		}
	}
	const cells: Line[][][] = run.map((r) => {
		const row = Array.from({ length: k }, () => [] as Line[]);
		const head = firstRow(r);
		const rest = r.filter((l) => !head.includes(l));
		// iteration 4.3 (`wrappedTables`): a row with fewer fragments than columns whose runs fall cleanly into
		// different columns is split there ("Sales Growth" over two right-aligned number columns)
		// each run goes to the column it overlaps most (a header word is wider than the right-aligned numbers under it)
		const parts = splitRows && head.length < k ? splitByOverlap(head, colX0, colX1) : null;
		if (head.length === k) head.forEach((l, c) => row[c]!.push(l));
		else if (parts) parts.forEach((l, c) => row[c]!.push(l));
		else for (const l of head) row[nearest(l)]!.push(l);
		for (const l of rest) row[nearest(l)]!.push(l);
		return row.map(sortCell);
	});
	if (!plausible(cells, false)) return null;
	const used = new Set([...run.flat(), ...(headerFrom < a ? rows[headerFrom]! : [])]);
	const all = run.flat();
	const box = { x0: Math.min(...all.map((l) => l.x0)), y0: Math.min(...all.map((l) => l.top)), x1: Math.max(...all.map((l) => l.x1)), y1: Math.max(...all.map((l) => l.bottom)) };
	const irregular = run.filter((r) => firstRow(r).length !== k).length;
	return {
		table: { box, cells, ruled: false, list: irregular / run.length > 0.34 },
		before: rows.slice(0, headerFrom).flat().filter((l) => !used.has(l)),
		after: rows.slice(b + 1).flat().filter((l) => !used.has(l))
	};
}

/**
 * Tables whose rows are separated by horizontal rules only (iteration 4.3, `wrappedTables`): a Word table with thin row
 * borders and no column borders, cells wrapping over several lines. Rows come from a stack of ≥ 3 horizontal rules over
 * the same span (± 3 pt; collinear pieces joined), plus the header band right above the first rule; columns come from
 * the gutters no text run crosses in any row (≥ 0.6 em). Lines are split at column boundaries run by run (never inside a
 * word) and the lines of one cell are joined, as in ruled tables. The same plausibility checks apply.
 */
export function bandedTables(lines: Line[], rules: readonly Rule[]): { tables: Table[]; used: Set<Line> } {
	const tables: Table[] = [];
	const used = new Set<Line>();
	// horizontal rules, collinear pieces joined (one border per cell)
	// rules that touch a vertical rule belong to a full grid (`ruledTables`), not to a table of row borders
	const vs = rules.filter((r) => r.dir === 'v');
	const hs = rules
		.filter((r) => r.dir === 'h' && !vs.some((v) => touches(r, v, 1.5)))
		.map((r) => ({ x0: r.x0, x1: r.x1, y: (r.y0 + r.y1) / 2 }))
		.sort((a, b) => a.y - b.y || a.x0 - b.x0);
	const joined: Array<{ x0: number; x1: number; y: number }> = [];
	for (const r of hs) {
		const last = joined.find((j) => Math.abs(j.y - r.y) <= 1 && r.x0 <= j.x1 + 2 && r.x1 >= j.x0 - 2);
		if (last) ((last.x0 = Math.min(last.x0, r.x0)), (last.x1 = Math.max(last.x1, r.x1)));
		else joined.push({ ...r });
	}
	const long = joined.filter((r) => r.x1 - r.x0 >= 60);
	const taken = new Set<(typeof long)[number]>();
	const stacks: Array<typeof long> = [];
	for (const r of long) {
		if (taken.has(r)) continue;
		const same = long.filter((o) => !taken.has(o) && Math.abs(o.x0 - r.x0) <= 3 && Math.abs(o.x1 - r.x1) <= 3).sort((a, b) => a.y - b.y);
		for (const o of same) taken.add(o);
		// one table's rules follow each other closely; a much wider gap (another table of the same width below) splits
		const gaps = same.slice(1).map((o, i) => o.y - same[i]!.y);
		const usual = median(gaps);
		let cur = [same[0]!];
		same.slice(1).forEach((o, i) => {
			if (gaps[i]! > 4 * usual) (stacks.push(cur), (cur = []));
			cur.push(o);
		});
		stacks.push(cur);
	}
	for (const stack of stacks) {
		if (stack.length < 3) continue;
		const x0 = Math.min(...stack.map((o) => o.x0));
		const x1 = Math.max(...stack.map((o) => o.x1));
		const inside = (l: Line) => !used.has(l) && l.x0 >= x0 - 3 && l.x1 <= x1 + 3;
		// rows between consecutive rules; the header band is the run of lines right above the first rule
		const gaps = stack.slice(1).map((o, i) => o.y - stack[i]!.y);
		const pitch = Math.max(...gaps);
		// the header: lines right above the first rule, of the table's text size (a section heading above is not one)
		const bodySize = median(lines.filter((l) => inside(l) && (l.top + l.bottom) / 2 > stack[0]!.y && (l.top + l.bottom) / 2 < stack[stack.length - 1]!.y).map((l) => l.size));
		const above = lines.filter((l) => inside(l) && l.bottom <= stack[0]!.y + 1 && l.top >= stack[0]!.y - pitch && l.size <= 1.15 * (bodySize || l.size));
		const top = above.length ? Math.min(...above.map((l) => l.top)) - 1 : stack[0]!.y;
		const yb = [top, ...stack.map((o) => o.y)];
		const cy = (l: Line) => (l.top + l.bottom) / 2;
		const mine = lines.filter((l) => inside(l) && cy(l) > yb[0]! && cy(l) < yb[yb.length - 1]!);
		// a line that straddles the table's sides means the rules frame something else
		if (lines.some((l) => !mine.includes(l) && cy(l) > yb[0]! && cy(l) < yb[yb.length - 1]! && l.x1 > x0 && l.x0 < x1)) continue;
		if (mine.length < 4) continue;
		// columns: x gaps that no text run of any line covers
		const size = median(mine.map((l) => l.size));
		const runs = mine.flatMap((l) => l.spans.filter((sp) => sp.text.trim()).map((sp) => [sp.x0, sp.x1] as const)).sort((a, b) => a[0] - b[0]);
		const xb = [x0];
		let end = runs[0]?.[1] ?? x0;
		for (const [a, b] of runs.slice(1)) {
			if (a - end >= 0.6 * size) xb.push((a + end) / 2);
			end = Math.max(end, b);
		}
		xb.push(x1);
		if (xb.length < 3) continue;
		const rowOf = (y: number) => {
			let k = 0;
			while (k < yb.length - 2 && y >= yb[k + 1]!) k++;
			return k;
		};
		// the cell fragments of each band; a band below the header may hold several rows (no rules between body rows)
		const bands: Array<Array<{ col: number; line: Line }>> = Array.from({ length: yb.length - 1 }, () => []);
		for (const l of mine) for (const part of splitAt(l, xb)) bands[rowOf(cy(l))]!.push(part);
		const firstBand = bands.findIndex((b) => b.length);
		let cells: Line[][][] = [];
		let ambiguous = false;
		bands.forEach((band, k) => {
			if (!band.length) return;
			const rows = k === firstBand ? [band] : splitBand(band);
			if (!rows) ambiguous = true;
			for (const r of rows ?? []) {
				const row: Line[][] = Array.from({ length: xb.length - 1 }, () => []);
				for (const p of r) row[p.col]!.push(p.line);
				cells.push(row);
			}
		});
		// rows that cannot be told apart: no table here, the region reads as it did without `wrappedTables`
		if (ambiguous) continue;
		const compacted = compact(cells);
		if (!compacted) continue;
		cells = compacted.map((row) => row.map(sortCell));
		if (!plausible(cells, true)) continue;
		for (const l of mine) used.add(l);
		tables.push({ box: { x0, y0: yb[0]!, x1, y1: yb[yb.length - 1]! }, cells, ruled: true });
	}
	return { tables, used };
}

const TERMINAL = /[.!?]["”’)]?$/;
const words = (l: Line) => lineText(l).split(/\s+/).filter(Boolean).length;

/**
 * The rows of one band between two rules (iteration 4.3 fix): a table whose rules only frame the header has all its body
 * rows in one band. The band's fragments are grouped into text lines (baselines within 0.35 em); a line **starts a row**
 * when:
 *  - it sits more than 1.45 × the band's usual line pitch below the previous line (extra spacing between rows);
 *  - a column that already holds text in the current row has a fragment here but none on the line above (that column's
 *    cell ended: the next cell starts);
 *  - a column's line above ends a sentence (`. ! ?`) and this fragment starts with a capital or a digit;
 *  - the first column switches from regular to bold (a bold row label starts);
 *  - two or more columns have a fragment here and on the line above, all of at most 3 words, none starting in lower
 *    case (a matrix of short values: one value per row).
 * Any other line must show that it continues the row: a fragment starting in lower case under a line of the same column,
 * or a single column going on under its own line that does not end a sentence. A line with neither is ambiguous, and so is
 * the band: null (the caller builds no table).
 */
function splitBand(band: Array<{ col: number; line: Line }>): Array<Array<{ col: number; line: Line }>> | null {
	const size = median(band.map((p) => p.line.size));
	const sorted = band.slice().sort((a, b) => a.line.y - b.line.y);
	const slots: Array<Array<{ col: number; line: Line }>> = [];
	for (const p of sorted) {
		const last = slots[slots.length - 1];
		if (last && Math.abs(p.line.y - last[0]!.line.y) <= 0.35 * size) last.push(p);
		else slots.push([p]);
	}
	if (slots.length === 1) return [band];
	const yOf = (sl: (typeof slots)[number]) => median(sl.map((p) => p.line.y));
	const pitches = slots.slice(1).map((sl, i) => yOf(sl) - yOf(slots[i]!));
	const pitch = median(pitches);
	const at = (sl: (typeof slots)[number], c: number) => sl.find((p) => p.col === c)?.line;
	const rows: Array<Array<{ col: number; line: Line }>> = [slots[0]!.slice()];
	let rowSlots = [slots[0]!];
	for (let s = 1; s < slots.length; s++) {
		const sl = slots[s]!;
		const prev = slots[s - 1]!;
		let start = pitches[s - 1]! > 1.45 * pitch;
		let cont = false;
		const both: Array<[Line, Line]> = [];
		for (const { col, line } of sl) {
			const above = at(prev, col);
			const earlier = rowSlots.some((r) => at(r, col));
			const t = lineText(line);
			if (!above && earlier) start = true;
			if (above) {
				const ta = lineText(above);
				if (TERMINAL.test(ta) && /^[\p{Lu}\p{N}]/u.test(t)) start = true;
				if (/^\p{Ll}/u.test(t)) cont = true;
				if (col === 0 && line.bold > 0.8 && above.bold < 0.2) start = true;
				both.push([above, line]);
			}
		}
		if (both.length >= 2 && both.every(([a, b]) => words(a) <= 3 && words(b) <= 3 && !/^\p{Ll}/u.test(lineText(b)))) start = true;
		if (!start && !cont && sl.length === 1 && both.length === 1 && !TERMINAL.test(lineText(both[0]![0]))) cont = true;
		if (start) {
			rows.push(sl.slice());
			rowSlots = [sl];
		} else if (cont) {
			rows[rows.length - 1]!.push(...sl);
			rowSlots.push(sl);
		} else return null;
	}
	return rows;
}

/**
 * A table that continues onto the next page (iteration 4.3, `wrappedTables`): the next page's first lines join it as
 * rows when they split cleanly into its columns (each run inside one column's x range, ± 1 em; the first column filled,
 * at least two columns); a line with only later columns filled continues the previous row's cells (a wrapped cell).
 * Returns how many of `lines` were taken (stops at the first line that does not fit).
 */
export function continueTable(t: Table, lines: readonly Line[]): number {
	const nCols = t.cells[0]?.length ?? 0;
	if (nCols < 2) return 0;
	const col = [...Array(nCols).keys()].map((c) => {
		const ls = t.cells.slice(1).flatMap((r) => r[c]!);
		return ls.length ? { x0: Math.min(...ls.map((l) => l.x0)), x1: Math.max(...ls.map((l) => l.x1)) } : null;
	});
	if (col.some((c) => !c)) return 0;
	for (let c = 1; c < nCols; c++) if (col[c]!.x0 <= col[c - 1]!.x1) return 0;
	const xb = [-Infinity, ...col.slice(1).map((c, i) => (col[i]!.x1 + c!.x0) / 2), Infinity];
	let taken = 0;
	for (const l of lines) {
		const em = l.size;
		const parts = splitAt(l, xb);
		const fits = parts.every((p) => p.line.x0 >= col[p.col]!.x0 - em && p.line.x1 <= col[p.col]!.x1 + 2 * em);
		if (!fits) break;
		const cols = new Set(parts.map((p) => p.col));
		if (cols.has(0) && cols.size >= 2) {
			const row: Line[][] = Array.from({ length: nCols }, () => []);
			for (const p of parts) row[p.col]!.push(p.line);
			t.cells.push(row);
		} else if (!cols.has(0) && taken > 0) {
			const row = t.cells[t.cells.length - 1]!;
			for (const p of parts) row[p.col]!.push(p.line);
		} else break;
		taken++;
	}
	return taken;
}
