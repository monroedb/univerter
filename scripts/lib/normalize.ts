// Shared normalisation + light Markdown structure extraction for score-md.
// Erasable TypeScript only, no dependencies.
import { mapSymbolPua } from '../../packages/engines/pdf-md/src/symbol-font-map.ts';

export interface ListItem {
  /** normalised item text (tokens joined by a single space) */
  key: string;
  depth: number;
}

export interface Parsed {
  /** order-preserving normalised token stream (whitespace placement ignored) */
  tokens: string[];
  headings: string[];
  items: ListItem[];
  cells: string[];
  /** contents of <sup>...</sup>, normalised */
  sups: string[];
  /** bold/italic/underline spans, prefixed with b: / i: / u: */
  emph: string[];
}

const TOKEN_RE = /\p{N}+(?:[.,]\p{N}+)*|[\p{L}\p{M}]+|[^\s\p{L}\p{M}\p{N}]/gu;

export function tokenize(s: string): string[] {
  return (s.toLowerCase().match(TOKEN_RE) ?? []) as string[];
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', nbsp: ' ', quot: '"', apos: "'" };

/** Character-level + document-level clean-up shared by both sides. Returns Markdown text. */
export function preclean(md: string): string {
  let s = md.replace(/\r\n?/g, '\n');
  // picture OCR soup and any other HTML comments
  s = s.replace(/<!--\s*Start of picture text\s*-->[\s\S]*?<!--\s*End of picture text\s*-->/gi, '');
  s = s.replace(/<!--[\s\S]*?-->/g, '');
  // Symbol/Wingdings PUA -> real Unicode (so restoring them is never penalised)
  s = mapSymbolPua(s);
  s = s.normalize('NFKC');
  // bracket-piece glyphs (engine may collapse them) and leftover private-use characters
  s = s.replace(/[⎛-⎯⏐]/g, '').replace(/[-]/g, '');
  s = s.replace(/[­​-‍⁠﻿]/g, '');
  s = s.replace(/[‘’‚‛′ʼ]/g, "'").replace(/[“”„‟″]/g, '"');
  s = s.replace(/[‐-―−﹘﹣－]/g, '-');
  s = s.replace(/[  -   　]/g, ' ');
  // our own figure placeholders / images
  s = s.replace(/!\[[^\]]*\]\([^)]*\)/g, '');
  s = s.replace(/\*?_?\[Figure[^\]]*\]_?\*?/gi, '');
  s = s.replace(/<br\s*\/?>/gi, ' ');
  return s;
}

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const cp = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** Strip inline Markdown/HTML markup, keeping the visible text. */
export function inlineClean(s: string): string {
  s = s.replace(/\[\^[^\]]*\]:?/g, ''); // footnote refs / def markers
  s = s.replace(/\[([^\]]*)\]\(([^)]*)\)/g, '$1'); // links -> text
  s = s.replace(/<\/?[a-zA-Z][^>]*>/g, ''); // html tags (sup/u/mark/...), also <https://..> autolinks
  s = decodeEntities(s);
  s = s.replace(/\\([\\`*_{}\[\]()#+\-.!|<>~$])/g, '$1');
  s = s.replace(/[*_`]+|~~/g, ' ');
  return s;
}

function keyOf(s: string): string {
  return tokenize(inlineClean(s)).join(' ');
}

function collectEmphasis(line: string, out: string[]): void {
  const push = (kind: string, raw: string) => {
    const k = keyOf(raw);
    if (k) out.push(kind + ':' + k);
  };
  for (const m of line.matchAll(/\*\*([^*]+?)\*\*|__([^_]+?)__/g)) push('b', m[1] ?? m[2]);
  for (const m of line.matchAll(/(?<![\w*])_([^_\s][^_]*?)_(?![\w_])/g)) push('i', m[1]);
  for (const m of line.matchAll(/(?<![*\w])\*([^*\s][^*]*?)\*(?!\*)/g)) push('i', m[1]);
  for (const m of line.matchAll(/<u>([\s\S]*?)<\/u>/gi)) push('u', m[1]);
}

const BULLET = /[-*+•◦▪●■‣⁃]/;
const LIST_RE = new RegExp('^(\\s*)(?:(\\d{1,3})[.)]|' + BULLET.source + ')\\s+(.*)$');

/** Normalise and parse a Markdown document. `depth` is relative nesting derived from indentation. */
export function parse(md: string): Parsed {
  const text = preclean(md);
  const out: Parsed = { tokens: [], headings: [], items: [], cells: [], sups: [], emph: [] };
  const stack: number[] = [];
  let inFence = false;
  for (let line of text.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) {
      out.tokens.push(...tokenize(line));
      continue;
    }
    line = line.replace(/\s+$/, '');
    line = line.replace(/^(\s*>\s?)+/, '');
    if (!line.trim()) continue;
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) continue; // hr / page-break marker
    if (/^\s*\d{1,4}\s*$/.test(line)) continue; // bare slide/page number
    for (const m of line.matchAll(/<sup>([\s\S]*?)<\/sup>/gi)) {
      const k = keyOf(m[1]);
      if (k) out.sups.push(k);
    }
    collectEmphasis(line, out.emph);

    let m: RegExpMatchArray | null;
    if ((m = line.match(/^\s{0,3}#{1,6}\s+(.*?)(?:\s+#+)?\s*$/))) {
      const k = keyOf(m[1]);
      stack.length = 0;
      if (k) {
        out.headings.push(k);
        out.tokens.push(...k.split(' '));
      }
      continue;
    }
    if (/^\s*\|/.test(line)) {
      const cells = line.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split(/(?<!\\)\|/);
      if (cells.every((c) => /^\s*:?-+:?\s*$/.test(c))) continue;
      for (const c of cells) {
        const k = keyOf(c);
        if (k) {
          out.cells.push(k);
          out.tokens.push(...k.split(' '));
        }
      }
      continue;
    }
    // list item (bullet or ordered); repeated markers (`- - x`, `- • x`) collapse to one
    if ((m = line.match(LIST_RE))) {
      const indent = m[1].replace(/\t/g, '    ').length;
      let rest = m[3];
      const num = m[2];
      rest = rest.replace(new RegExp('^(?:' + BULLET.source + '(?:\\s+|(?=\\p{L})))+', 'u'), '');
      while (stack.length && stack[stack.length - 1] > indent) stack.pop();
      if (!stack.length || stack[stack.length - 1] < indent) stack.push(indent);
      const depth = stack.length - 1;
      const body = (num ? num + ' ' : '') + rest;
      const k = keyOf(body);
      if (k) {
        out.items.push({ key: k, depth });
        out.tokens.push(...k.split(' '));
      }
      continue;
    }
    // paragraph text; typed numbering "1)" / "1." loses its delimiter on both sides
    const para = line.replace(/^(\s*\d{1,3})[.)](?=\s)/, '$1');
    out.tokens.push(...tokenize(inlineClean(para)));
  }
  return out;
}
