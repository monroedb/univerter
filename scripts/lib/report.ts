// Formatting, file pairing and scoreboard writing for score-md. Node built-ins only.
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { analyzeDefects } from './defects.ts';
import type { Defects } from './defects.ts';
import { defectScoreOf, isDeckName, scoreMarkdown, combine } from './score.ts';
import type { FileScore, StructureKey } from './score.ts';
import { parse } from './normalize.ts';

export type RefKind = 'cloudconvert' | 'exact';
export interface Row {
  name: string;
  kind: RefKind;
  score: FileScore;
}

const SKIP = new Set(['SOURCES.md', 'README.md']);

export function listMd(dirOrFile: string): string[] {
  const st = statSync(dirOrFile);
  if (st.isFile()) return [dirOrFile];
  return readdirSync(dirOrFile)
    .filter((f) => f.endsWith('.md') && !SKIP.has(f))
    .sort()
    .map((f) => join(dirOrFile, f));
}

export function nameOf(file: string): string {
  return basename(file).replace(/\.(cloudconvert|expected)\.md$/, '').replace(/\.md$/, '');
}

export function resolveRef(refsDir: string, name: string): { path: string; kind: RefKind } | undefined {
  const tries: Array<[string, RefKind]> = [
    [join(refsDir, `${name}.cloudconvert.md`), 'cloudconvert'],
    [join(refsDir, 'local', `${name}.cloudconvert.md`), 'cloudconvert'],
    [join(refsDir, 'public', `${name}.expected.md`), 'exact'],
    [join(refsDir, `${name}.expected.md`), 'exact'],
  ];
  for (const [p, k] of tries) if (existsSync(p)) return { path: p, kind: k };
  return undefined;
}

export interface RunOptions {
  deck?: boolean; // undefined = auto by name
}

export function scoreDir(candDir: string, refsDir: string, opts: RunOptions = {}): { rows: Row[]; unpaired: string[] } {
  const rows: Row[] = [];
  const unpaired: string[] = [];
  for (const f of listMd(candDir)) {
    const name = nameOf(f);
    const ref = resolveRef(refsDir, name);
    if (!ref) {
      unpaired.push(name);
      continue;
    }
    const deck = opts.deck ?? isDeckName(name);
    rows.push({ name, kind: ref.kind, score: scoreMarkdown(readFileSync(f, 'utf8'), readFileSync(ref.path, 'utf8'), { deck }) });
  }
  return { rows, unpaired };
}

const f2 = (n: number | undefined) => (n === undefined ? '-' : n.toFixed(2));
const cat = (r: Row, k: StructureKey) => f2(r.score.structure[k]?.f1);

export function defectDetail(d: Defects): string {
  return `pua ${d.pua} / num ${d.bareNumberLines} / pic ${d.pictureBlocks} / dbl ${d.doubleBullets} / split ${d.splitWordCells} / lvls ${d.headingLevels} jumps ${d.levelJumps}`;
}

export function mean(xs: number[]): number {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
}

export function renderTable(rows: Row[]): string {
  const head = '| File | Text F1 | Headings | Lists | Tables | Sup | Emph | Defects (weighted) | Defect detail | Overall |\n|---|---|---|---|---|---|---|---|---|---|';
  const body = rows.map(
    (r) => `| ${r.name} | ${f2(r.score.text.f1)} | ${cat(r, 'headings')} | ${cat(r, 'lists')} | ${cat(r, 'tables')} | ${cat(r, 'sup')} | ${cat(r, 'emph')} | ${r.score.defects.weighted} | ${defectDetail(r.score.defects)} | ${f2(r.score.overall)} |`,
  );
  const m = (g: (r: Row) => number) => f2(mean(rows.map(g)));
  const mc = (k: StructureKey) => {
    const v = rows.map((r) => r.score.structure[k]?.f1).filter((x): x is number => x !== undefined);
    return v.length ? f2(mean(v)) : '-';
  };
  const total = `| **mean / total** | ${m((r) => r.score.text.f1)} | ${mc('headings')} | ${mc('lists')} | ${mc('tables')} | ${mc('sup')} | ${mc('emph')} | ${rows.reduce((a, r) => a + r.score.defects.weighted, 0)} | | **${m((r) => r.score.overall)}** |`;
  return [head, ...body, total].join('\n');
}

export function renderText(rows: Row[], label: string): string {
  const pad = (s: string, n: number) => s.padEnd(n);
  const lines: string[] = [`Scoreboard: ${label}`];
  lines.push(pad('file', 24) + ['textF1', 'bow', 'edit', 'head', 'list', 'table', 'sup', 'emph', 'defects', 'overall'].map((h) => h.padStart(8)).join(''));
  for (const r of rows) {
    const s = r.score;
    lines.push(
      pad(r.name + (r.kind === 'exact' ? ' *' : ''), 24) +
        [f2(s.text.f1), f2(s.text.bowRecall), f2(s.text.editRatio), cat(r, 'headings'), cat(r, 'lists'), cat(r, 'tables'), cat(r, 'sup'), cat(r, 'emph'), String(s.defects.weighted), f2(s.overall)]
          .map((x) => x.padStart(8))
          .join(''),
    );
  }
  if (rows.length) {
    const m = (g: (r: Row) => number) => f2(mean(rows.map(g)));
    lines.push(
      pad('MEAN / total defects', 24) +
        [m((r) => r.score.text.f1), m((r) => r.score.text.bowRecall), m((r) => r.score.text.editRatio), '', '', '', '', '', String(rows.reduce((a, r) => a + r.score.defects.weighted, 0)), m((r) => r.score.overall)].map((x) => x.padStart(8)).join(''),
    );
  }
  lines.push('(* = exact ground truth from fixtures/pdf/public; others compare against CloudConvert references; "-" = category absent in reference)');
  return lines.join('\n');
}

export interface DefectRow {
  name: string;
  defects: Defects;
  /** overall of the file scored against itself (what a verbatim copy would score: the bar's ceiling) */
  selfOverall: number;
}

export function defectRows(target: string, deckFlag?: boolean): DefectRow[] {
  return listMd(target)
    .filter((f) => !/\.expected\.md$/.test(f) || statSync(target).isFile())
    .map((f) => {
      const name = nameOf(f);
      const md = readFileSync(f, 'utf8');
      const deck = deckFlag ?? isDeckName(name);
      const defects = analyzeDefects(md, { deck });
      const n = parse(md).tokens.length;
      return { name, defects, selfOverall: combine(1, scoreMarkdown(md, md, { deck }).structureScore, defectScoreOf(defects.weighted, n)) };
    });
}

export function renderDefectTable(rows: DefectRow[]): string {
  const head = '| File | PUA glyphs | Bare numbers | Picture blocks (br) | Heading levels | Level jumps | Double bullets | Split-word cells | Empty/long headings | Weighted | Ref-vs-self overall |\n|---|---|---|---|---|---|---|---|---|---|---|';
  const sum = (g: (d: Defects) => number) => rows.reduce((a, r) => a + g(r.defects), 0);
  const body = rows.map((r) => {
    const d = r.defects;
    return `| ${r.name} | ${d.pua} | ${d.bareNumberLines} | ${d.pictureBlocks} (${d.pictureBr}) | ${d.headingLevels} | ${d.levelJumps} | ${d.doubleBullets} | ${d.splitWordCells} | ${d.emptyHeadings}/${d.longHeadings} | ${d.weighted} | ${f2(r.selfOverall)} |`;
  });
  const total = `| **total** | ${sum((d) => d.pua)} | ${sum((d) => d.bareNumberLines)} | ${sum((d) => d.pictureBlocks)} (${sum((d) => d.pictureBr)}) | | ${sum((d) => d.levelJumps)} | ${sum((d) => d.doubleBullets)} | ${sum((d) => d.splitWordCells)} | ${sum((d) => d.emptyHeadings)}/${sum((d) => d.longHeadings)} | ${sum((d) => d.weighted)} | ${f2(mean(rows.map((r) => r.selfOverall)))} |`;
  return [head, ...body, total].join('\n');
}

export function renderDefectText(rows: DefectRow[]): string {
  const cols = ['pua', 'num', 'pic', 'picBr', 'lvls', 'jumps', 'dbl', 'split', 'emptyH', 'longH', 'wtd', 'selfOvr'];
  const lines = ['file'.padEnd(24) + cols.map((c) => c.padStart(8)).join('')];
  const tot = new Array(cols.length).fill(0);
  for (const r of rows) {
    const d = r.defects;
    const v = [d.pua, d.bareNumberLines, d.pictureBlocks, d.pictureBr, d.headingLevels, d.levelJumps, d.doubleBullets, d.splitWordCells, d.emptyHeadings, d.longHeadings, d.weighted];
    v.forEach((x, i) => (tot[i] += x));
    lines.push(r.name.padEnd(24) + v.map((x) => String(x).padStart(8)).join('') + f2(r.selfOverall).padStart(8));
  }
  lines.push('TOTAL'.padEnd(24) + tot.slice(0, 11).map((x, i) => (i === 4 ? '' : String(x)).padStart(8)).join('') + f2(mean(rows.map((r) => r.selfOverall))).padStart(8));
  lines.push('(deck-mode heading rules applied to lecture/slide files: levels beyond 2 (a ### subtitle directly under a ## is allowed, D14) and level jumps count towards "weighted")');
  return lines.join('\n');
}

const HEADER = `# PDF to Markdown scoreboard

Produced by \`scripts/score-md.ts\` (see the "Scoring" section of \`docs/pdf-md-engine.md\` for the scorer design). Each section below is
one run, replaced in place when the same label is written again.

**How to read this**
- *Text F1*: order-aware token F1 (LCS) after normalisation (PUA glyphs mapped, slide numbers / picture-text / figure placeholders dropped, heading level ignored, whitespace ignored).
- *Headings / Lists / Tables / Sup / Emph*: F1 of fuzzy-matched (>= 0.8 similarity) items vs the reference; "-" means the reference has none. Lists also blend in nesting-depth agreement.
- *Defects (weighted)*: reference-free defects of the candidate itself (lower is better): leftover PUA glyphs, bare slide numbers, picture-text blocks, heading-level spread/jumps (decks; a ### subtitle directly under a ## is allowed, D14), double bullets, split-word table cells, empty or very long headings.
- *Overall* = 0.5 x text F1 + 0.3 x structure + 0.2 x defect score (defect score hits 0 when weighted defects reach 5% of the reference token count).
- CloudConvert references are *not* ground truth: copying one verbatim scores 1.00 on text but is punished by the defect term (see the "ref-vs-self overall" column of the CloudConvert section: that is the ceiling a verbatim copy reaches).
- Rows marked with exact ground truth come from \`fixtures/pdf/public/*.expected.md\`.
`;

export function upsertSection(file: string, label: string, body: string): void {
  mkdirSync(dirname(file), { recursive: true });
  let doc = existsSync(file) ? readFileSync(file, 'utf8') : HEADER;
  const start = `<!-- score:${label} -->`;
  const end = `<!-- /score:${label} -->`;
  const section = `${start}\n## ${label}\n\n${body.trim()}\n${end}`;
  const i = doc.indexOf(start);
  const j = doc.indexOf(end);
  if (i >= 0 && j > i) doc = doc.slice(0, i) + section + doc.slice(j + end.length);
  else doc = doc.replace(/\s*$/, '\n\n') + section + '\n';
  writeFileSync(file, doc);
}
