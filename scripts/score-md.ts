#!/usr/bin/env node
// score-md: score PDF->Markdown output against references. Run with plain `node scripts/score-md.ts` (Node >= 22.18 / 26).
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { selfTestFiles, runSelfTest } from './lib/checks.ts';
import { defectRows, renderDefectTable, renderDefectText, renderTable, renderText, scoreDir, upsertSection, listMd, nameOf, resolveRef } from './lib/report.ts';
import { analyzeDefects } from './lib/defects.ts';
import { isDeckName } from './lib/score.ts';
import { parse } from './lib/normalize.ts';
import { scoreMarkdown } from './lib/score.ts';

const ROOT = resolve(dirname(new URL(import.meta.url).pathname), '..');

const HELP = `score-md: score PDF->Markdown output against references

Usage
  node scripts/score-md.ts --candidates <dir> [--refs <dir>] [--json] [--write <file.md>] [--label "<name>"] [--deck|--no-deck]
  node scripts/score-md.ts --defects <file-or-dir> [--write <file.md>] [--label "<name>"] [--deck|--no-deck]
  node scripts/score-md.ts --self-test [--refs <dir>]
  node scripts/score-md.ts --help

Modes
  --candidates <dir>   Score every <name>.md in <dir>. Reference lookup (in --refs, default fixtures/pdf):
                         <refs>/<name>.cloudconvert.md   CloudConvert output (a reference, NOT ground truth)
                         <refs>/public/<name>.expected.md  exact ground truth for the public fixtures
  --defects <path>     Reference-free defect report for one .md file or every .md in a directory.
  --self-test          Anti-gaming checks on the CloudConvert references (identity, fixed copy >= raw with fewer
                       defects, corrupted copy clearly lower). Exit code 1 on failure. Also: node --test scripts/

Options
  --refs <dir>         Reference root (default: fixtures/pdf next to this script)
  --json               Machine-readable output instead of the text table
  --write <file.md>    Insert/replace a section named by --label in a scoreboard file (e.g. fixtures/pdf/out/scoreboard.md, gitignored)
  --label <name>       Section / run name (default: "candidate")
  --deck / --no-deck   Force slide-deck heading rules on/off (default: auto, on for names matching
                       lecture|slide|deck). Deck rules: ideal is one "#" + "##" for all slide titles; levels
                       beyond 2 and level jumps > 1 count as defects.

Scoring (details: docs/pdf-md-engine.md, "Scoring")
  Both sides are normalised first: bare slide/page-number lines, <!-- picture text --> blocks and figure placeholders
  dropped; Adobe Symbol/Wingdings PUA glyphs mapped to Unicode; NFKC; quotes/dashes unified; <br> stripped; heading
  level ignored; tokenised ignoring whitespace placement.
  Text: token LCS precision/recall/F1, bag-of-words recall, edit ratio (token indel / (|ref|+|cand|)).
  Structure (F1 of fuzzy matches >= 0.8): headings 0.35, lists 0.30 (80% F1 + 20% nesting-depth agreement),
  tables (cells) 0.15, <sup> contents 0.10, bold/italic/underline spans 0.10; categories the reference lacks are skipped.
  Defects (candidate only): leftover PUA glyphs, bare number lines, picture-text blocks, heading-level spread and
  jumps (decks), double bullets, split-word table cells, empty and >120-char headings.
  Overall = 0.5 text F1 + 0.3 structure + 0.2 defect score; defect score = max(0, 1 - weighted / max(10, 5% of ref tokens)).
`;

function parseArgs(argv: string[]) {
  const a: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i];
    if (!t.startsWith('--')) throw new Error(`unexpected argument: ${t}`);
    const k = t.slice(2);
    if (['json', 'self-test', 'help', 'deck', 'no-deck'].includes(k)) a[k] = true;
    else if (['candidates', 'refs', 'defects', 'write', 'label'].includes(k)) {
      const v = argv[++i];
      if (v === undefined) throw new Error(`--${k} needs a value`);
      a[k] = v;
    } else throw new Error(`unknown option: ${t}`);
  }
  return a;
}

function main(): number {
  let args: Record<string, string | boolean>;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(String((e as Error).message) + '\n\nRun with --help.');
    return 2;
  }
  if (args.help || process.argv.length <= 2) {
    console.log(HELP);
    return 0;
  }
  const refs = resolve(String(args.refs ?? join(ROOT, 'fixtures/pdf')));
  const deck = args.deck ? true : args['no-deck'] ? false : undefined;
  const label = String(args.label ?? 'candidate');
  const cmd = 'node scripts/score-md.ts ' + process.argv.slice(2).map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(' ');
  const now = new Date();
  const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

  if (args['self-test']) {
    const checks = runSelfTest(selfTestFiles(refs));
    let fail = 0;
    for (const c of checks) {
      if (!c.ok) fail++;
      console.log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.file.padEnd(22)} ${c.name}  [${c.detail}]`);
    }
    console.log(`\n${checks.length - fail}/${checks.length} checks passed`);
    return fail ? 1 : 0;
  }

  if (typeof args.defects === 'string') {
    const rows = defectRows(resolve(args.defects), deck);
    if (args.json) console.log(JSON.stringify(rows, null, 2));
    else console.log(renderDefectText(rows));
    if (typeof args.write === 'string') {
      const body = `Date: ${date}  \nCommand: \`${cmd}\`\n\nReference-free defects of the files in \`${args.defects}\` (this is the bar to beat; "ref-vs-self overall" is the overall score a verbatim copy of the file would get against itself).\n\n${renderDefectTable(rows)}`;
      upsertSection(resolve(args.write), label === 'candidate' ? 'CloudConvert (reference defects)' : label, body);
    }
    return 0;
  }

  if (typeof args.candidates === 'string') {
    const { rows, unpaired } = scoreDir(resolve(args.candidates), refs, { deck });
    if (args.json) console.log(JSON.stringify({ label, date, rows, unpaired }, null, 2));
    else {
      console.log(renderText(rows, label));
      if (unpaired.length) console.log(`\nno reference found for: ${unpaired.join(', ')}`);
    }
    if (typeof args.write === 'string') {
      const cc = rows.filter((r) => r.kind === 'cloudconvert');
      const ex = rows.filter((r) => r.kind === 'exact');
      let body = `Date: ${date}  \nCommand: \`${cmd}\`\n`;
      if (cc.length) body += `\n### Your slide decks (vs CloudConvert reference)\n\n${renderTable(cc)}\n`;
      if (ex.length) body += `\n### Public synthetic fixtures (vs exact ground truth)\n\n${renderTable(ex)}\n`;
      if (unpaired.length) body += `\nNo reference found for: ${unpaired.join(', ')}\n`;
      upsertSection(resolve(args.write), label, body);
    }
    return 0;
  }
  console.error('nothing to do; run with --help');
  return 2;
}

// keep unused-import linters quiet for helpers re-exported for programmatic use
export { analyzeDefects, isDeckName, parse, scoreMarkdown, listMd, nameOf, resolveRef, readFileSync };
process.exitCode = main();
