// Reference-free defect detection for Markdown produced from PDFs. No dependencies.
import { tokenize, inlineClean } from './normalize.ts';

export interface Defects {
  /** U+E000-U+F8FF characters remaining (unmapped Symbol/Wingdings glyphs) */
  pua: number;
  /** lines that are only an integer (leftover slide/page numbers) */
  bareNumberLines: number;
  /** `<!-- Start of picture text -->` blocks */
  pictureBlocks: number;
  /** `<br>` tags inside picture-text blocks (OCR soup size) */
  pictureBr: number;
  /** distinct heading levels used */
  headingLevels: number;
  /** heading-level jumps greater than 1 (e.g. # -> ###) */
  levelJumps: number;
  /** `- - text`, `- • text` */
  doubleBullets: number;
  /** adjacent table cells that look like one word split across a cell boundary */
  splitWordCells: number;
  emptyHeadings: number;
  /** headings longer than 120 characters (likely promoted paragraphs) */
  longHeadings: number;
  /** weighted sum used by the overall score */
  weighted: number;
  /** whether the slide-deck heading rules were applied */
  deck: boolean;
}

export const DEFECT_WEIGHTS = {
  pua: 1,
  bareNumberLines: 1,
  pictureBlocks: 2,
  levelSpread: 3, // per distinct level beyond 2 (deck mode only)
  levelJumps: 1, // deck mode only
  doubleBullets: 1,
  splitWordCells: 3,
  emptyHeadings: 1,
  longHeadings: 1,
} as const;

const PICTURE_RE = /<!--\s*Start of picture text\s*-->([\s\S]*?)<!--\s*End of picture text\s*-->/gi;

/**
 * Heuristic for a word split across two table cells (`ingre|dientsbeforehand`): the left cell ends in
 * letters with no closing punctuation, the right cell starts with a lowercase letter, and the right cell's
 * first "word" is implausibly long (>= 10 letters), i.e. it is a merged run. Misses short split fragments.
 */
export function countSplitWordCells(cells: string[][]): number {
  let n = 0;
  for (const row of cells) {
    for (let i = 0; i + 1 < row.length; i++) {
      const a = row[i].trim();
      const b = row[i + 1].trim();
      if (!/[A-Za-z]{2,}$/.test(a) || !/^[a-z]/.test(b)) continue;
      const firstWord = b.match(/^[A-Za-z]+/)?.[0] ?? '';
      if (firstWord.length >= 10 && !/^(?:[a-z]+-)/.test(b)) n++;
    }
  }
  return n;
}

export function analyzeDefects(md: string, opts: { deck?: boolean } = {}): Defects {
  const deck = opts.deck ?? false;
  let text = md.replace(/\r\n?/g, '\n');
  let pictureBlocks = 0;
  let pictureBr = 0;
  text = text.replace(PICTURE_RE, (_m, body: string) => {
    pictureBlocks++;
    pictureBr += (body.match(/<br\s*\/?>/gi) ?? []).length;
    return '\n';
  });
  let pua = 0;
  for (const ch of text) {
    const c = ch.codePointAt(0)!;
    if (c >= 0xe000 && c <= 0xf8ff) pua++;
  }
  let bareNumberLines = 0;
  let doubleBullets = 0;
  let emptyHeadings = 0;
  let longHeadings = 0;
  const levels: number[] = [];
  /** headings that are a slide subtitle: `###` right after a `##` with only blank lines between (D14) */
  const subtitle: boolean[] = [];
  let lastWasH2 = false;
  const tableRows: string[][] = [];
  let inFence = false;
  for (const line of text.split('\n')) {
    if (line.trim() && !/^\s{0,3}#{1,6}(?:\s|$)/.test(line)) lastWasH2 = false;
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    if (/^\s*\d{1,4}\s*$/.test(line)) bareNumberLines++;
    if (/^\s*(?:>\s*)*[-*+]\s+[-+•◦▪](?=\s|\p{L})/u.test(line)) doubleBullets++;
    const h = line.match(/^\s{0,3}(#{1,6})(?:\s+(.*?))?(?:\s+#+)?\s*$/);
    if (h && (h[2] !== undefined || /^\s{0,3}#{1,6}\s*$/.test(line))) {
      levels.push(h[1].length);
      subtitle.push(h[1].length === 3 && lastWasH2);
      lastWasH2 = h[1].length === 2;
      const body = tokenize(inlineClean(h[2] ?? '')).join(' ');
      if (!body) emptyHeadings++;
      else if (inlineClean(h[2] ?? '').trim().length > 120) longHeadings++;
    }
    if (/^\s*\|/.test(line)) {
      const cells = line.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split(/(?<!\\)\|/);
      if (!cells.every((c) => /^\s*:?-+:?\s*$/.test(c))) tableRows.push(cells);
    }
  }
  let levelJumps = 0;
  for (let i = 1; i < levels.length; i++) if (levels[i] - levels[i - 1] > 1) levelJumps++;
  // decks (D14): `#` deck title, `##` slide titles, and `###` only as a subtitle directly under a `##`; such a
  // subtitle is not a third level of the spread
  const headingLevels = new Set(levels.filter((_l, i) => !(deck && subtitle[i]))).size;
  const splitWordCells = countSplitWordCells(tableRows);
  const W = DEFECT_WEIGHTS;
  const weighted =
    pua * W.pua +
    bareNumberLines * W.bareNumberLines +
    pictureBlocks * W.pictureBlocks +
    doubleBullets * W.doubleBullets +
    splitWordCells * W.splitWordCells +
    emptyHeadings * W.emptyHeadings +
    longHeadings * W.longHeadings +
    (deck ? Math.max(0, headingLevels - 2) * W.levelSpread + levelJumps * W.levelJumps : 0);
  return {
    pua,
    bareNumberLines,
    pictureBlocks,
    pictureBr,
    headingLevels,
    levelJumps,
    doubleBullets,
    splitWordCells,
    emptyHeadings,
    longHeadings,
    weighted,
    deck,
  };
}
