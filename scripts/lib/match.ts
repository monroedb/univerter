// Sequence / fuzzy-matching helpers for score-md. No dependencies.

/** Length of the longest common subsequence of two token arrays (prefix/suffix trimmed, rolling rows). */
export function lcsLength(a: readonly string[], b: readonly string[]): number {
  let lo = 0;
  while (lo < a.length && lo < b.length && a[lo] === b[lo]) lo++;
  let ea = a.length;
  let eb = b.length;
  while (ea > lo && eb > lo && a[ea - 1] === b[eb - 1]) {
    ea--;
    eb--;
  }
  const common = lo + (a.length - ea);
  const n = ea - lo;
  const m = eb - lo;
  if (n === 0 || m === 0) return common;
  // intern tokens to ints
  const ids = new Map<string, number>();
  const intern = (t: string) => {
    let v = ids.get(t);
    if (v === undefined) ids.set(t, (v = ids.size));
    return v;
  };
  const A = new Int32Array(n);
  const B = new Int32Array(m);
  for (let i = 0; i < n; i++) A[i] = intern(a[lo + i]);
  for (let j = 0; j < m; j++) B[j] = intern(b[lo + j]);
  let prev = new Int32Array(m + 1);
  let cur = new Int32Array(m + 1);
  for (let i = 1; i <= n; i++) {
    const ai = A[i - 1];
    for (let j = 1; j <= m; j++) {
      cur[j] = ai === B[j - 1] ? prev[j - 1] + 1 : prev[j] >= cur[j - 1] ? prev[j] : cur[j - 1];
    }
    const t = prev;
    prev = cur;
    cur = t;
    cur[0] = 0;
  }
  return common + prev[m];
}

/** Multiset intersection size. */
export function bagOverlap(a: readonly string[], b: readonly string[]): number {
  const counts = new Map<string, number>();
  for (const t of a) counts.set(t, (counts.get(t) ?? 0) + 1);
  let n = 0;
  for (const t of b) {
    const c = counts.get(t);
    if (c) {
      n++;
      counts.set(t, c - 1);
    }
  }
  return n;
}

/** Similarity in [0,1] = 1 - Levenshtein/maxLen, banded so it stays cheap; returns 0 when below `min`. */
export function similarity(a: string, b: string, min = 0.8): number {
  if (a === b) return 1;
  const la = a.length;
  const lb = b.length;
  const max = Math.max(la, lb);
  if (max === 0) return 1;
  const k = Math.floor((1 - min) * max);
  if (Math.abs(la - lb) > k) return 0;
  const INF = k + 1;
  let prev = new Array<number>(lb + 1).fill(INF);
  let cur = new Array<number>(lb + 1).fill(INF);
  for (let j = 0; j <= Math.min(lb, k); j++) prev[j] = j;
  for (let i = 1; i <= la; i++) {
    cur.fill(INF);
    const from = Math.max(1, i - k);
    const to = Math.min(lb, i + k);
    if (i <= k) cur[0] = i;
    let rowMin = cur[0];
    for (let j = from; j <= to; j++) {
      const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
      const v = Math.min(prev[j - 1] + cost, prev[j] + 1, cur[j - 1] + 1);
      cur[j] = v > INF ? INF : v;
      if (cur[j] < rowMin) rowMin = cur[j];
    }
    if (rowMin > k) return 0;
    const t = prev;
    prev = cur;
    cur = t;
  }
  const d = prev[lb];
  if (d > k) return 0;
  const s = 1 - d / max;
  return s >= min ? s : 0;
}

export interface MatchResult {
  /** pairs of [refIndex, candIndex] */
  pairs: Array<[number, number]>;
}

/**
 * Greedy one-to-one matching of `refs` to `cands`: exact matches first, then fuzzy (similarity >= min)
 * among the leftovers, best candidate per reference item. Strings shorter than 4 chars match exactly only.
 */
export function matchStrings(refs: readonly string[], cands: readonly string[], min = 0.8): MatchResult {
  const pairs: Array<[number, number]> = [];
  const usedC = new Array<boolean>(cands.length).fill(false);
  const usedR = new Array<boolean>(refs.length).fill(false);
  const byKey = new Map<string, number[]>();
  cands.forEach((c, i) => {
    const l = byKey.get(c);
    if (l) l.push(i);
    else byKey.set(c, [i]);
  });
  refs.forEach((r, i) => {
    const l = byKey.get(r);
    if (l && l.length) {
      const j = l.shift()!;
      usedC[j] = true;
      usedR[i] = true;
      pairs.push([i, j]);
    }
  });
  const leftC: number[] = [];
  cands.forEach((_, j) => {
    if (!usedC[j]) leftC.push(j);
  });
  const candSets = new Map<number, Set<string>>();
  for (const j of leftC) candSets.set(j, new Set(cands[j].split(' ')));
  for (let i = 0; i < refs.length; i++) {
    if (usedR[i] || refs[i].length < 4) continue;
    const rs = new Set(refs[i].split(' '));
    let best = -1;
    let bestSim = 0;
    for (const j of leftC) {
      if (usedC[j] || cands[j].length < 4) continue;
      const cs = candSets.get(j)!;
      let shared = 0;
      for (const t of rs) if (cs.has(t)) shared++;
      // cheap token-overlap prefilter (a fixed symbol changes one token, not most of them)
      if (shared === 0 && rs.size > 1) continue;
      if (shared / Math.max(rs.size, cs.size) < 0.4 && Math.max(refs[i].length, cands[j].length) > 12) continue;
      const s = similarity(refs[i], cands[j], min);
      if (s > bestSim) {
        bestSim = s;
        best = j;
        if (s === 1) break;
      }
    }
    if (best >= 0) {
      usedC[best] = true;
      usedR[i] = true;
      pairs.push([i, best]);
    }
  }
  return { pairs };
}
