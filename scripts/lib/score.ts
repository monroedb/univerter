// Scoring: text (token LCS) + structure (fuzzy matching) + reference-free defects. No dependencies.
import { parse } from './normalize.ts';
import type { Parsed } from './normalize.ts';
import { analyzeDefects } from './defects.ts';
import type { Defects } from './defects.ts';
import { bagOverlap, lcsLength, matchStrings } from './match.ts';

export const WEIGHTS = { text: 0.5, structure: 0.3, defects: 0.2 } as const;
/** relative weights of the structure categories (renormalised over categories the reference contains) */
export const STRUCTURE_WEIGHTS = { headings: 0.35, lists: 0.3, tables: 0.15, sup: 0.1, emph: 0.1 } as const;
export type StructureKey = keyof typeof STRUCTURE_WEIGHTS;

export interface TextScore {
  precision: number;
  recall: number;
  f1: number;
  bowRecall: number;
  /** token-level indel distance / (|ref| + |cand|), 0 = identical */
  editRatio: number;
  refTokens: number;
  candTokens: number;
}

export interface CategoryScore {
  expected: number;
  found: number;
  matched: number;
  recall: number;
  precision: number;
  f1: number;
  /** lists only: share of matched items with the same nesting depth */
  depthAgreement?: number;
  /** category score used for the structure average (lists blend in depth agreement) */
  score: number;
}

export interface FileScore {
  text: TextScore;
  structure: Partial<Record<StructureKey, CategoryScore>>;
  /** weighted structure score over categories the reference has; undefined if it has none */
  structureScore: number | undefined;
  defects: Defects;
  defectScore: number;
  overall: number;
}

const div = (a: number, b: number) => (b === 0 ? 0 : a / b);

export function scoreText(ref: readonly string[], cand: readonly string[]): TextScore {
  const l = lcsLength(ref, cand);
  const precision = div(l, cand.length);
  const recall = div(l, ref.length);
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
  return {
    precision,
    recall,
    f1: ref.length === 0 && cand.length === 0 ? 1 : f1,
    bowRecall: div(bagOverlap(ref, cand), ref.length),
    editRatio: div(ref.length + cand.length - 2 * l, ref.length + cand.length),
    refTokens: ref.length,
    candTokens: cand.length,
  };
}

function category(expected: string[], found: string[], extra?: (pairs: Array<[number, number]>) => number | undefined): CategoryScore {
  const { pairs } = matchStrings(expected, found, 0.8);
  const matched = pairs.length;
  const recall = div(matched, expected.length);
  const precision = div(matched, found.length);
  const f1 = recall + precision === 0 ? 0 : (2 * recall * precision) / (recall + precision);
  const depthAgreement = extra?.(pairs);
  const score = depthAgreement === undefined || matched === 0 ? f1 : 0.8 * f1 + 0.2 * depthAgreement;
  return { expected: expected.length, found: found.length, matched, recall, precision, f1, depthAgreement, score };
}

export function scoreStructure(ref: Parsed, cand: Parsed): Partial<Record<StructureKey, CategoryScore>> {
  const out: Partial<Record<StructureKey, CategoryScore>> = {};
  if (ref.headings.length) out.headings = category(ref.headings, cand.headings);
  if (ref.items.length) {
    out.lists = category(
      ref.items.map((i) => i.key),
      cand.items.map((i) => i.key),
      (pairs) => (pairs.length ? pairs.filter(([r, c]) => ref.items[r].depth === cand.items[c].depth).length / pairs.length : undefined),
    );
  }
  if (ref.cells.length) out.tables = category(ref.cells, cand.cells);
  if (ref.sups.length) out.sup = category(ref.sups, cand.sups);
  if (ref.emph.length) out.emph = category(ref.emph, cand.emph);
  return out;
}

export function structureScoreOf(s: Partial<Record<StructureKey, CategoryScore>>): number | undefined {
  let w = 0;
  let acc = 0;
  for (const k of Object.keys(STRUCTURE_WEIGHTS) as StructureKey[]) {
    const c = s[k];
    if (!c) continue;
    w += STRUCTURE_WEIGHTS[k];
    acc += STRUCTURE_WEIGHTS[k] * c.score;
  }
  return w === 0 ? undefined : acc / w;
}

/** defect score in [0,1]: 1 = clean; 0 once weighted defects reach 5% of the reference token count. */
export function defectScoreOf(weighted: number, refTokens: number): number {
  const cap = Math.max(10, 0.05 * refTokens);
  return Math.max(0, 1 - weighted / cap);
}

export function combine(text: number, structure: number | undefined, defect: number): number {
  const W = WEIGHTS;
  if (structure === undefined) return (W.text * text + W.defects * defect) / (W.text + W.defects);
  return W.text * text + W.structure * structure + W.defects * defect;
}

export function scoreMarkdown(candidateMd: string, referenceMd: string, opts: { deck?: boolean } = {}): FileScore {
  const ref = parse(referenceMd);
  const cand = parse(candidateMd);
  const text = scoreText(ref.tokens, cand.tokens);
  const structure = scoreStructure(ref, cand);
  const structureScore = structureScoreOf(structure);
  const defects = analyzeDefects(candidateMd, { deck: opts.deck });
  const defectScore = defectScoreOf(defects.weighted, ref.tokens.length);
  return { text, structure, structureScore, defects, defectScore, overall: combine(text.f1, structureScore, defectScore) };
}

/** Whether to apply slide-deck heading rules (one `#`, every slide title `##`) for a given file name. */
export function isDeckName(name: string): boolean {
  return /lecture|slides?|deck/i.test(name);
}
