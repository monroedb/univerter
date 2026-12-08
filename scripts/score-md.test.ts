// Run with: node --test scripts/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { SYMBOL_TO_UNICODE, WINGDINGS_BULLETS, isSymbolFontName, mapSymbolPua } from '../packages/engines/pdf-md/src/symbol-font-map.ts';
import { parse } from './lib/normalize.ts';
import { analyzeDefects, countSplitWordCells } from './lib/defects.ts';
import { scoreMarkdown } from './lib/score.ts';
import { lcsLength, similarity } from './lib/match.ts';
import { checksFor } from './lib/checks.ts';

const ROOT = resolve(dirname(new URL(import.meta.url).pathname), '..');
const PDF = join(ROOT, 'fixtures/pdf');
// Your own references (<name>.cloudconvert.md next to your PDFs in fixtures/pdf/local/, gitignored); the tests that
// need them are skipped when there are none.
const LOCAL = join(PDF, 'local');
const refs = existsSync(LOCAL) ? readdirSync(LOCAL).filter((f) => f.endsWith('.cloudconvert.md')).map((f) => `local/${f}`).sort() : [];
const noRefs = { skip: refs.length ? false : 'no references in fixtures/pdf/local/' };

test('symbol map: the 10 headline code points', () => {
  const expect: Array<[number, string]> = [
    [0xf03d, '='], [0xf073, 'σ'], [0xf02b, '+'], [0xf0b4, '×'], [0xf02d, '−'],
    [0xf061, 'α'], [0xf062, 'β'], [0xf0e5, '∑'], [0xf028, '('], [0xf029, ')'],
  ];
  for (const [cp, ch] of expect) assert.equal(mapSymbolPua(String.fromCodePoint(cp)), ch, `U+${cp.toString(16)}`);
  assert.equal(mapSymbolPua('xy'), 'x=y');
});

test('symbol map: table shape and bracket pieces', () => {
  assert.equal(Object.keys(SYMBOL_TO_UNICODE).length, 189);
  assert.equal(mapSymbolPua(''), '⎛⎜⎝');
  assert.equal(mapSymbolPua(''), '⎞⎟⎠');
  assert.equal(mapSymbolPua(''), '⎡⎢⎣⎤⎥⎦');
  assert.equal(WINGDINGS_BULLETS[0xa7], '-');
  assert.equal(mapSymbolPua('a\uf0a7b'), 'a♣b'); assert.equal(mapSymbolPua('\n \uf0a7 Using'), '\n - Using'); // line-initial 0xA7 is a bullet
});

test('isSymbolFontName', () => {
  for (const n of ['Symbol', 'SymbolMT', 'ABCDEE+Symbol', 'Wingdings', 'Wingdings-Regular', 'Wingdings 2', 'ABCDEF+Wingdings3', 'BCDMEE+SymbolMT', 'PAAAAA+OpenSymbol', 'MAAAAA+StandardSymbolsPS']) assert.ok(isSymbolFontName(n), n);
  for (const n of ['Arial', 'Cambria Math', 'Symbolic', 'TimesNewRomanPSMT']) assert.ok(!isSymbolFontName(n), n);
});

test('every PUA code point in your CloudConvert references is covered by the map', noRefs, () => {
  const seen = new Set<number>();
  for (const f of refs) for (const ch of readFileSync(join(PDF, f), 'utf8')) {
    const c = ch.codePointAt(0)!;
    if (c >= 0xe000 && c <= 0xf8ff) seen.add(c);
  }
  assert.ok(seen.size > 10);
  for (const c of seen) assert.notEqual(mapSymbolPua(String.fromCodePoint(c)), String.fromCodePoint(c), `U+${c.toString(16)} unmapped`);
});

test('normalisation ignores whitespace placement, heading level, slide numbers, picture text, PUA', () => {
  const a = '# Baking ?\n\n1\n\n( Rising time )\n\n<!-- Start of picture text -->junk<br>soup<!-- End of picture text -->\n\nx  5';
  const b = '### Baking?\n\n(Rising time)\n\n*[Figure]*\n\nx = 5';
  assert.deepEqual(parse(a).tokens, parse(b).tokens);
  assert.deepEqual(parse(a).headings, parse(b).headings);
  assert.equal(scoreMarkdown(b, a).text.f1, 1);
});

test('structure extraction', () => {
  const p = parse('## T\n\n- a b\n   - c d\n- - e f\n- 1- g h\n\n|x|y|\n|---|---|\n|1|2|\n\nFV = 1000(1.04)<sup>2</sup> **bold** _it_');
  assert.deepEqual(p.headings, ['t']);
  assert.deepEqual(p.items.map((i) => [i.key, i.depth]), [['a b', 0], ['c d', 1], ['e f', 0], ['1 - g h', 0]]);
  assert.deepEqual(p.cells, ['x', 'y', '1', '2']);
  assert.deepEqual(p.sups, ['2']);
  assert.deepEqual(p.emph.sort(), ['b:bold', 'i:it']);
});

test('defects', () => {
  const d = analyzeDefects('# A\n\n#### B\n\n12\n\n- - x\n- 1- ok\n \n<!-- Start of picture text -->a<br>b<!-- End of picture text -->\n\n#\n\n|• Prepare the ingre|dientsbeforehand:|\n|---|---|', { deck: true });
  assert.equal(d.pua, 1);
  assert.equal(d.bareNumberLines, 1);
  assert.equal(d.doubleBullets, 1);
  assert.equal(d.pictureBlocks, 1);
  assert.equal(d.pictureBr, 1);
  assert.equal(d.emptyHeadings, 1);
  assert.equal(d.splitWordCells, 1);
  assert.equal(d.levelJumps, 1 + 0);
  assert.equal(countSplitWordCells([['ingre', 'dientsbeforehand'], ['Sunny', '.35'], ['lettuce', 'beds']]), 1);
});

test('lcs and similarity', () => {
  assert.equal(lcsLength('a b c d'.split(' '), 'a c d x'.split(' ')), 3);
  assert.ok(similarity('expected return', 'expected returns') >= 0.8);
  assert.equal(similarity('abcdef', 'uvwxyz'), 0);
});

test('anti-gaming checks on every one of your CloudConvert references', noRefs, () => {
  for (const f of refs) for (const c of checksFor(join(PDF, f), f)) assert.ok(c.ok, `${f}: ${c.name} [${c.detail}]`);
});

test('public fixtures: expected.md scores 1.0 against itself', () => {
  const dir = join(PDF, 'public');
  if (!existsSync(dir)) return;
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.expected.md'))) {
    const md = readFileSync(join(dir, f), 'utf8');
    const s = scoreMarkdown(md, md);
    assert.equal(s.text.f1, 1, f);
    assert.equal(s.defects.weighted, 0, `${f} has defects: ${JSON.stringify(s.defects)}`);
  }
});

test('scoring the whole set is fast', noRefs, () => {
  const t = Date.now();
  for (const f of refs) {
    const md = readFileSync(join(PDF, f), 'utf8');
    scoreMarkdown(md, md);
  }
  assert.ok(Date.now() - t < 5000);
});
