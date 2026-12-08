# PDF → Markdown / Text engine: design notes

Package: `packages/engines/pdf-md`. Converters: `pdf-to-md` and `pdf-to-txt`. Decisions: D14 (slide headings), D15 (OCR),
D17 (language-aware spacing), D18 (table screenshots and OCR rules), D20 (credit lines), D22 (pages with no text layer,
wrapped tables) in [`docs/DECISIONS.md`](DECISIONS.md).

The engine was developed against the synthetic public fixtures (`fixtures/pdf/public/`, see its `SOURCES.md`), one real
public-domain PDF (NIST) and a set of real-world slide decks that can't be shared and isn't in the repository. Rules found
on those decks are described here in general terms, with made-up examples.

## Running it

`node scripts/run-pdf-md.ts` converts the PDF fixtures in Node with the same pipeline code as the app (output in
`fixtures/pdf/out/engine/*.md`, or `engine-ocr/` with `--ocr always`) and scores them with `scripts/score-md.ts` (see
[Scoring](#scoring-scriptsscore-mdts)). Your own PDFs go in `fixtures/pdf/local/` (ignored by git).

| Flag | Effect |
|---|---|
| `--ocr off\|ask\|always` | OCR mode (default `off`); `ask` prints the suggestion the app would show. |
| `--ocr-lang fra` | OCR language. |
| `--txt` | Plain text instead of Markdown. |
| `--images` | "Include images": also writes `fixtures/pdf/out/engine-images/<name>/` (rendered regions via `@napi-rs/canvas`). |
| `--no-score` | Skip scoring. |
| `--disable a,b` / `--enable a,b` | Feature switches (below); all on by default. |
| name filters | Limit the run: `node scripts/run-pdf-md.ts table-`. |

With OCR always the runner prints every OCR clean-up correction (`ocr fix p12: "…" → "…"`), how many tables each region
gave, and why a table picture was not rebuilt (`rejected: p4 table (wrapped cells without rulings between rows)`).
`PDFMD_DEBUG_MATH=1` prints every equation region to stderr.

### Feature switches

Internal, not user options: `convertPdf(…, { features })`, `PdfEngineConfig.features` for the browser engine (tests). All on by
default. Each switch off reproduces the output from before that feature (tested).

| Switch | What it does | Off = |
|---|---|---|
| `tableOcr` | Table screenshots → GFM tables from OCR word boxes, clean grids only (D18 rule 2). | table pictures are never OCR candidates |
| `renderRegions` | "Include images": vector / glyph figures and `*[Equation]*` rendered as PNG. | placeholders stay |
| `ocrCleanup` | OCR'd words corrected against the document's own words. | raw OCR text |
| `blockOrder` | Side-by-side text boxes and diagram labels read box by box. | short row-aligned lines always read row by row |
| `creditLines` | Image credit lines follow "Include images" (D20), incl. PowerPoint's automatic attribution. | credit lines are ordinary text |
| `textlessPages` | Pages with no text layer handled per picture (D22 A). | every such page gets the "Turn on OCR" note |
| `wrappedTables` | Document tables whose cells wrap over several lines; a table continued on the next page; merged header cells split (D22 B). | none of these |

D18 rule 1 (OCR only fills pictures) is not a switch: it is how OCR text enters the output.

## Layers

| Layer | File | What it does |
|---|---|---|
| Contract | `engine.ts` | `Engine` for the worker: lazy `import('pdfjs-dist/legacy/build/pdf.mjs')` (legacy build, D26), pdf.js worker from the Vite `?url` asset (fallback `/engines/pdfjs/pdf.worker.min.mjs`). CMaps, standard fonts, WASM and ICC from `/engines/pdfjs/…` (`DEFAULT_ASSETS`), overridable with `configurePdfEngine()`. Returns one `name.md` / `name.txt` (plus images). |
| Orchestration | `convert.ts` | Opens the PDF, resolves `pages` with core's `parsePageRange`, extracts page by page with `"Page 3 of 40"` progress and a cancel check between pages, runs the pure pipeline, then OCR and images. Shared by the engine and `scripts/run-pdf-md.ts`. |
| Extraction (pdf.js only here) | `extract.ts` | Text items (position, size, font name, bold / italic / monospace by name, Symbol-family flag), struct-tree tags, image boxes, rules, fills and small vector marks from `getOperatorList`. pdf.js is passed in; Node and the browser both use the legacy build (D26). |
| Characters | `text.ts`, `symbol-font-map.ts` | Font-aware Symbol / OpenSymbol / Wingdings mapping, bullets → `•`, ligatures, Cambria Math letters, odd spaces; drops any leftover private-use glyph. |
| Lines | `lines.ts` | Items → lines in content-stream order, superscripts / subscripts, fragment merge, radicals. |
| Equations | `math.ts` | Glyph-level 2D regions → linear text with `<sub>` / `<sup>`. |
| Reading order | `layout.ts` | Column-aware XY-cut, block order. |
| Blocks | `blocks.ts` | Paragraphs, list items, code blocks, figures. |
| Tables | `tables.ts` | Ruled grids from rules / fills, aligned grids from tab-separated rows, row-border tables. |
| Document | `pipeline.ts` | Headers / footers / page numbers, figures, deck mode, headings, cross-page joins. Pure TypeScript, no pdf.js. |
| Output | `markdown.ts` | Markdown (GFM / CommonMark) or plain text; inline emphasis, links, tables, footnotes, spacing tidy. |
| Language | `lang.ts` | Per-paragraph language for the spacing tidy and OCR clean-up. |
| Credits | `credits.ts` | Image credit lines. |
| Images | `images.ts`, `png.ts`, `render.ts`, `render-node.ts` | Figure pictures as PNG / JPEG; rendered regions. |
| OCR | `picture-text.ts`, `ocr.ts`, `ocr-node.ts`, `ocr-table.ts`, `ocr-clean.ts` | Picture-of-text and table detection, tesseract.js, table rebuilding, clean-up. |
| Options | `specs.ts` | The converters' option schemas. |

## Pipeline, stage by stage

1. **Extraction.**
   - Text runs come from `getTextContent` with marked content. Each run is converted to top-down page coordinates with the
     viewport transform, so rotation is handled.
   - Rotated text (chart axis labels) is dropped. Sheared text is kept: LibreOffice draws italic Greek letters (σ, β) with a
     sheared matrix.
   - Font names come from `commonObjs` after `getOperatorList`, with `fontExtraProperties: true`.
   - `getStructTree` gives each run the id and role of the structure element that holds it (`P`, `LBody`, `H2`, `Figure`…),
     and whether it sits inside a tagged table (`TextItem.cell`). NIST and the Chrome fixtures are tagged.
   - The operator list is walked once with a CTM stack (pdf.js's text-state maths mirrored: Tm, Tc, Tw, Tz, TL, Ts; form
     XObject matrices are typed arrays). It collects image boxes (merged when they touch, and each picture's own box in
     `PageData.imageParts`), small roughly square painted paths (the bullets Chrome and Word draw as vectors), thin rules
     (stroked segments, hairline fills, rectangle edges; PowerPoint's multi-point underline bars), cell fills and per-glyph
     positions. Template rules repeated on ≥ 30 % of pages (the line under every slide title) are ignored.
   - Image work is capped at 400 operators per page; the rest are folded into one box (real slides can paint thousands of
     tiny images).
2. **Symbol fonts.**
   - For `SymbolMT`, `OpenSymbol`, `StandardSymbolsPS` and `Wingdings*` runs, U+F0xx maps through `SYMBOL_TO_UNICODE`.
   - A lone Wingdings / OpenSymbol bullet code (F096, F0A7, F0D8…) becomes `•`.
   - SymbolMT bracket bottoms (`⎝ ⎦`, codes F0E8 / F0FB) use Adobe Symbol's own table, not the lone-bullet rule. OpenSymbol's
     bottoms keep the bullet code, so a `•` under a bracket column is repaired in the math stage.
   - Any private-use character that is still left is dropped: the output never contains PUA glyphs.
3. **Lines.**
   - Runs are joined in stream order while they share a baseline (±0.3 × size) and the gap stays under 1.25 × size, so lines
     never cross a column gutter.
   - A line's baseline comes from its biggest real run, never from a lone bullet (LibreOffice draws the bullet 2–4 pt above
     the text, which would make a raised "2" look like same-baseline text: `x2`).
   - A run is a **superscript** when it is ≤ 85 % of the base size, its baseline is raised by 12–75 % of the base size, it
     starts within 0.6 × size of the previous run's end, it is short (≤ 8 characters), and it follows a word, number or
     bracket, never `=`, `+` or a space (a raised run after an operator is the numerator of a built-up fraction). Exponents
     are tested before the same-baseline rule.
   - Scripts written after their whole line (OLE equations emit `r r r r` then `1 2 3 4`) join their tokens as
     `<sub>` / `<sup>` (`attachOrphanScripts`).
   - A lone small raised run at the start of a line (a footnote mark) is recognised once the main text arrives.
   - Same-baseline fragments written out of order or right to left are merged / interleaved (`interleaved`), spans sorted by x.
4. **Vector bullets.** A small mark just left of a line's first word, centred on its x-height, becomes a `•` run.
5. **Repeated text.**
   - Lines in the top or bottom margin band are keyed by their text with digits replaced by `#` and by their y position (6 pt
     buckets). Keys found on ≥ 40 % of pages (at least 2) are removed.
   - Page-number lines are removed by position and pattern (`12`, `Page 3 of 9`, `- 4 -`, roman numerals); a page number must
     be alone on its baseline (so a table's last row near the bottom of a slide keeps its numbers).
   - In decks, slide numbers are removed by position: 1–3 digits in the bottom-right corner.
6. **Figures.** An image becomes a `*[Figure]*` placeholder unless it is tiny (< 1.2 % of the page, or under 30 pt on a side),
   a background (> 80 % of the page), a logo repeated at the same box on ≥ 30 % of pages, or a picture-filled text box (it
   holds ≥ 4 text lines). Rows of text glyphs with no letters or digits (a scatter plot drawn with `+`) also become one figure.
7. **Equations** (`math.ts`, below), on items and glyphs, before lines are built.
8. **Reading order** (`layout.ts`). Recursive segmentation:
   1. The widest vertical gutter through the whole region splits it into columns, read left first.
   2. Otherwise the region is cut into horizontal bands at empty rows. Consecutive bands are merged when their raw gutters
      intersect, or when a band sits wholly on one side of the gutter. The gutter is then validated on the *merged* group (a
      single band says too little: one heading beside one line looks like a tabbed row).
   3. A gutter between short lines (median < 22 characters) where ≥ 60 % of the smaller side's lines share a baseline with
      the other side is a table's columns: read row by row, fragments on one baseline joined back together. With
      `blockOrder`, the exceptions in [Block order](#block-order-blockorder) apply.

   This handles `two-columns-positioned`, whose content stream is: title, intro, closing paragraph, right column, then left
   column.
9. **Blocks.**
   - A line starts a list item when it begins with a bullet glyph run (`•◦▪–` …; for weak glyphs like `-`, a gap is needed),
     an in-run bullet (`• text`, or LibreOffice's typed `- text`), a separate ordered marker run (`1.`, `a)`, `iv.`), or
     **typed numbering** (`1) text`, `2- text`, `3 - text`), read on the line's first runs joined (`2-` + `The plan…`). Typed
     numbering is a single item and the number stays as text: `- 1\) Planning`, `- 1- First step`. There is never a second
     marker. Sibling blocks with the same numbering style and indent are all made items (`unifyNumbered`).
   - Nesting comes from a stack of marker x positions per page.
   - In **tagged PDFs, the struct element decides paragraph boundaries**: same element means continue, different element
     means break, even across layout regions.
   - Otherwise a line continues the block when the size is within ±12 % and the weight and monospace style match, the line
     spacing is normal, the x alignment fits (hanging indent or marker x for items; same left edge, first-line indent or
     centring for paragraphs), and it is not a hard break (the next line's first word would have fitted on the previous line,
     and the previous line ends a sentence or the next starts in upper case).
   - A line that defines something (`y = …`) after a line with `=` starts a new block, even inside one tagged paragraph,
     unless the previous line ends with `=` (then it is the right-hand side).
   - Monospace runs become fenced code blocks. Indentation comes from character widths and blank lines from gaps.
10. **Headings.**
    - **Decks** (≥ 60 % landscape pages): the first page's largest text is `#` (the deck title, once). Every other slide's
      title is `##`. The title is chosen in this order: the deck's *title place* (the left edge and vertical band learned from
      slides whose first text is clearly the biggest); the largest text in the top 30 %, if clearly bigger than the rest of
      the slide; on section slides, one big line anywhere. Size alone is not enough: some decks set a slide's title at 20 pt
      over 28 pt body text.
    - **Slide subtitles (D14)**: `###` only for a real subtitle: the block right after the slide title, one or two lines,
      ≤ 12 words, not ending in `. : ; , ! ?`, not starting in lower case, directly under the title (gap ≤ 2 × its size,
      nothing above it), smaller than the title and ≥ 1.08 × every other text on the slide; never a list item, never on the
      deck-title slide, never alone on a slide. Nothing else in a deck becomes a heading.
    - **Documents:** with `H1`–`H6` struct roles (NIST), those roles are used, shifted so the top level is `#` and capped at
      `####`. Otherwise (size, bold) styles bigger than the body (≥ 1.15 ×, and sentence-like text needs ≥ 1.3 ×) or bold
      single short lines are ranked to `#`…`####`. Bold sentences (ending in `. , ; :`, more than 12 words, or run-in) are
      never promoted. The body size ignores code.
11. **Clean-up and output.**
    - Lines are joined. Hyphenated breaks are joined unless the head is a compound word (`well-`, `self-`, `long-`… + a
      non-suffix). Soft hyphens are removed.
    - Quotes are made consistent: curly throughout if the document uses any curly quote, else straight.
    - Whitespace is collapsed and Markdown syntax escaped (`* _ \` < [`, and `# > + - 1.` at line start).
    - A paragraph that continues on the next page or column is joined, skipping footnote blocks in between.
    - A page with no text and no image is skipped. Pages without a text layer: see [Pages with no text
      layer](#pages-with-no-text-layer-textlesspages).
    - `pageBreaks: 'hr'` puts `---` between pages.
    - Footnotes: GFM `[^n]` references and definitions at the end (documents); CommonMark keeps `<sup>n</sup>` and the notes
      in place.
    - `flavor`: GFM writes pipe tables and `[^n]` footnotes; CommonMark writes tables as one list item per row.
      `<sup>` / `<sub>` / `<u>` are valid HTML in both.
    - Plain text uses the same blocks with no syntax: `^2` for superscripts, `- ` bullets, 2-space nesting, tab-separated
      table rows.

## Inline emphasis and spacing

- `**bold**`, `_italic_` (`*…*` inside a word), `<u>underline</u>`, `` `code` ``, `[text](url)`. Runs are merged across spans
  and wrapped lines; markers never wrap whitespace; emphasis covering a whole heading is dropped. Underlines are thin rules
  just under the baseline, no wider than the text, never starting or ending inside a word. Links come from `getAnnotations`
  (URL only, never fetched). Same-font runs that an underline or link covers in part are cut at word boundaries (`cover`).
- **Spacing tidy** (`tidySpacing`, D17). Stray spaces before `? : ; !` and inside brackets are often **real space glyphs** in
  the source (French-style typing), so this is a guarded typographic tidy on output, not a gap rule: it never touches numbers
  (`.25`, `3 : 1`), code or URLs. Span spaces are gap-based (> 0.15 em).

### Language (D17)

The tidy removes an ordinary space before `? ! : ;` (and inside brackets, and before `, .`), except in French text, where it
keeps the space exactly as in the PDF. A no-break space (U+00A0, U+202F) before `? ! : ; »` or after `«` survives character
clean-up and whitespace collapsing, and is never removed in any language.

- **Declared language first.** The catalog `/Lang` (pdf.js `getMetadata().info.Language`) is the document default, else the
  structure root's `Lang`. A `Lang` on a structure element below the root applies to that element's text (`TextItem.lang`),
  and a block whose text is mostly declared in one language uses it.
- **Otherwise a vote per paragraph**: French function words (le, la, les, des, du, un, une, est, et, pour, que, qui, dans,
  avec, sur, pas, ce, cette, nous, vous, au, aux, il, elle, sont, mais, … and elisions l’ s’ qu’) against English ones (the,
  and, of, to, is, in, that, for, with, …). French-only marks (é è ê à ù ç œ « ») add up to 2 votes, but only next to a French
  function word. French when its score is ≥ 2 and > 1.5 × the English one; English symmetrically; otherwise the document
  default.
- **Undeclared documents** get the same vote over all of their text as their default.
- Paragraphs under 5 words follow the default ("Merci !" in an English deck is tidied, in a French one kept); "café" or
  "Montréal" alone never flip an English sentence.
- **Limits:** other languages that space their punctuation are treated as non-French; a paragraph mixing both languages goes
  with the majority; Chrome writes no-break spaces as U+0020 glyphs, so in its PDFs French keeps a plain space (which is what
  the PDF says).

## Tables

### Ruled tables (`tables.ts`, before reading order)

Rules and cell fills that touch form clusters (union-find). A cluster needs structure both ways (≥ 2 h + 2 v rules, or ≥ 4
tiling fills). Column / row boundaries are the rule centres and fill edges; empty rows / columns (padding fills) are dropped. A
line that sticks out of the box or straddles its border vetoes it. Lines are split at column boundaries **span by span**, so a
word is never cut; the lines of one cell are joined. A slide-template rule that crosses a table is ignored.

### Aligned tables (layout stage)

Rows are cut at tab stops: a space run wider than 1.6 em ends a fragment (LibreOffice writes tab stops as wide space runs). In a
leaf region, the longest run of rows with ≥ 2 fragments is a candidate; columns come from the modal fragment count (rows with
exactly k fragments are assigned in order, which handles a misaligned last row), and each column must be left-, right- or
centre-aligned in most rows. A bimodal row pitch joins wrapped cell lines. A header written as one fragment just above the run
("Year Return") is split at the column boundaries when every run falls cleanly into one column; the layout holds a one-band
group back for this. This works even when the gutter to a neighbouring ruled table is under 10 pt.

**Merged header cells** (with `wrappedTables`): a row with fewer fragments than columns gives each run to the column it
overlaps most ("Sales Growth" over two right-aligned number columns → "Sales" | "Growth").

### Row-border tables (`wrappedTables`, D22 B)

- **Rows from rules** (`bandedTables`): horizontal rules (collinear pieces joined; rules touching a vertical rule belong to a
  full grid and are left to the ruled-table path) with the same span (± 3 pt), ≥ 60 pt long, at least 3, following each other
  (a gap > 4 × the usual one starts another table) give the rows; the header is the lines right above the first rule, of the
  table's text size (a section heading above is not). Columns are the x gaps (≥ 0.6 em) no text run crosses in any row. Lines
  are split at column boundaries run by run (never inside a word) and a cell's lines are joined with a space. The usual
  plausibility checks apply. Row numbers stay in their cells; header lines are table cells, so never headings.
- **Body rows between the same two rules** (`splitBand`): when rules only frame the header (above / below it, and maybe one
  under the table), all body rows sit in one band. Its fragments are grouped into text lines (baselines within 0.35 em) and a
  line **starts a new row** when: it is more than 1.45 × the band's usual line pitch below the previous line; a column that
  already holds text in the current row has a fragment here but none on the line above (its cell ended); a column's line
  above ends a sentence (`. ! ?`) and this fragment starts with a capital or a digit; the first column switches from regular
  to bold (a bold row label); or two or more columns have a fragment here and on the line above, each of at most 3 words,
  none starting in lower case (a matrix of short values). Any other line must show it **continues** the row (a fragment
  starting in lower case under a line of its column, or a single column going on under its own unfinished line). A line with
  neither makes the band **ambiguous**: no table is built there, and the region reads exactly as without `wrappedTables`. So a
  body row never holds what is clearly several rows. The header band is never split.
- **Table borders are not fraction bars**: a thin rule whose collinear neighbours (± 1 pt, gaps ≤ 3 pt) extend it to ≥ 3 × its
  own length is one cell's piece of a border (otherwise the last header cell's piece could be read as a fraction bar: "(Main
  risk) / (One partner learns the)").
- **Across pages** (`continueTable`): when a page ends with a table and the next page starts with paragraphs whose lines split
  into its columns (each run inside a column's x range ± 1 em, first column filled, ≥ 2 columns), they become its rows; a line
  with only later columns filled continues the previous row (a wrapped cell). It stops at the first line that does not fit.
- `<br>` inside cells is not used: a cell's lines are always joined with a space (the PDF gives no reliable line-break signal
  inside a cell).

### Rejections and output

- Rejected: fill ratio < 0.55 (0.35 ruled), fewer than two columns with ≥ 2 filled cells, median cell > 40 characters
  (unruled), or prose cells. Irregular grids (more than a third of rows off the modal count) come back with `list: true`.
- Output: GFM pipe table (first row = header, `|` escaped, a leading bullet glyph in a cell dropped). CommonMark and low
  confidence: one list item per row, `header: value` pairs joined by `;`. Plain text: tab-separated rows.

## Equations (`math.ts`)

Runs on items + glyphs, before lines are built:

1. **Overlapping runs.** pdf.js merges same-font runs across gaps where other glyphs sit (a word run spanning a bracket in
   another font), and OLE equations emit subscripts as one spanning run. Such clusters are rebuilt from glyphs and re-emitted
   left to right.
2. **Regions.** Seeds: (a) fraction bars: an isolated thin rule (not touching other rules or fills, and not one piece of a
   longer border) with rows of glyphs centred above and below it, set apart from the baseline (≥ 0.25 em, so not an
   underline), whose rows do not run on past the bar's ends (prose) and have no wide internal gap (table cells);
   (b) vertically contiguous bracket-piece stacks `⎛⎜⎝ ⎡⎢⎣ ⎧⎨⎩`; (c) big operators `∑ ∏ ∫` with a short limit run centred
   over / under them. Seeds merge when they overlap; an opening stack extends to its closing stack; a small raised run right
   after a region is its superscript. A region never cuts a word.
3. **Linearisation.** Glyphs → tokens (same baseline, size and adjacency; operators spaced consistently; stretched delimiters
   and bracket stacks become one tall token). Fractions fold bottom-up, narrowest bar first: the tokens stacked against the
   bar (nearest first, then whatever touches them) become numerator / denominator, bracketed when compound (`(1+x)^n` counts as
   atomic), and the fraction becomes one composite token. Then the main row (the biggest text and the tall tokens spanning its
   middle) is read left to right; smaller tokens on its right take `<sup>` / `<sub>`, operators take limits. A raised token
   beside an all-small fraction is its exponent (`(a / b)<sup>2</sup>`); the region's body size includes the line it sits in.
4. **Replacement.** The region's items are replaced by one synthetic run carrying the rendered Markdown, on the surrounding
   baseline (taken from a main-size neighbour, never from a raised script), so it joins its line:
   `y = ∑<sub>i=1</sub><sup>n</sup> a<sub>i</sub> / (1 + x)<sup>i</sup>`, `S = a / (1 − r)`,
   `[(1 − 1 / (1 + x)<sup>n</sup>) / x]`.
5. **Confidence.** Left-over tokens, an empty numerator / denominator or overlapping main-row tokens give `*[Equation]*` (plain
   text `[Equation]`) instead of scrambled tokens.

**Radicals** (`lines.ts`, `pipeline.ts`). The √ sign is a vector path, but its vinculum is a horizontal rule just above the
radicand and an index is a small run just left of the rule's start, between the rule and the radicand's baseline (alone on its
baseline, or already joined as a superscript). Such a pair is folded into the line as `<sup>4</sup>√(…)`. A radical without an
index looks like an overline, so it is left alone.

An italic letter's advance can overhang its script (`x₁`); the script is still attached to it, never left as a bare number.

## Block order (`blockOrder`)

A gutter between short, row-aligned lines used to mean "the columns of a table": the region was read row by row. With
`blockOrder`, such a gutter separates real columns when the boxes on both sides are running text, so a comparison slide reads
box by box (its title, then its paragraph, left box first) and diagram labels read one label at a time. Real tables are
unchanged.

**Per side of a candidate gutter (`textFlow`).** For each line, take the nearest line directly below it on that side (it must
overlap it horizontally and sit ≤ 0.6 × the text size below). That pair is:

- a **continuation**: in a tagged PDF, both lines in the same structure element with a real role (P, LBody, LI, Lbl, H…,
  Caption, BlockQuote, Note, Span); otherwise (untagged, or a per-line NonStruct / Div element that says nothing) the upper
  line does not end with `. ! ? : ;` and the lower one starts with a lower-case letter;
- **neutral**: the lower line starts a list item (a bullet glyph, `-`, `*`, `1.`, `a)`), or the upper line is a box title
  (bold, ≤ 6 words, no final full stop);
- a **break**: anything else (a new row of a table, a new sentence).

A side is **strong** running text with ≥ 1 continuation and at least as many continuations as breaks, and **weak** when it is
strong, or has ≥ 2 lines, no break at all, a list item or a box title, and its lines form **one contiguous block** (no vertical
gap > 0.6 × size between a line and the one below it: a box is contiguous, a table's label column spaced by wrapped cells is
not). A side never qualifies when one of its lines is inside a tagged table (Table / TR / TD / TH ancestor).

**The gutter (`flowing`).** Short, row-aligned lines on both sides (the table-like case above) are still a table **unless**
one side is strong and the other weak, and no structure element runs across the gutter (a row typed with tabs). Columns of
values (numbers, single words, key / value pairs) have only breaks; a table with an occasional wrapped cell has more breaks
than continuations; so they stay tables.

**Layout fixes that only apply under `blockOrder`:**

- *A column that starts higher* (boxes not top-aligned): its first lines form a band of their own above the band that has the
  gutter. Such a band (≤ 3 lines of words, never bare numbers such as chart labels) that sits wholly on one side of the
  gutters below joins that column instead of becoming a separate block.
- *A gutter narrower than the line joiner* (< 1.25 em, so pdf.js runs of both columns end up in one line): `splitChannels`
  finds a gap ≥ 0.4 em between two runs of a line whose right part starts at the same x (± 1 pt) as the column's other lines,
  with ≥ 2 lines on each side and no other line running through it; the lines are cut there (between runs) only when the
  halves pass `flowing`.
- *Lists in side-by-side boxes*: list nesting restarts at each box, so the right box's bullets never nest under the left box's.
- *Per-line NonStruct elements* in a box (Chrome) do not end the box's paragraph.

**Fixtures:** `side-by-side`, `comparison-slides` (eleven layouts) and their untagged copies must read box by box;
`table-shapes` (a ruled table, an unruled table of numbers, a key / value list, a table with one wrapped cell) is the negative
set and is identical with `blockOrder` off.

**Not handled:** a box whose lines all start with capitals (titles, names) and end without punctuation has no flow evidence,
so two such boxes stay row by row; two prose columns of a real unruled table are read column by column (they look like a
comparison slide); a box continued by a line that starts with a capital after a line without punctuation counts as a break
(enough continuations elsewhere usually outweigh it).

## Images

### Raster figures (`images.ts`, `png.ts`)

"Include images" (off by default; Markdown only) revisits only pages with figures, takes the image placements inside each
figure box from the operator list and pdf.js's decoded image objects (`page.objs`, no rendering, no canvas), composites them
onto white at the images' own resolution (≤ 1600 px on the long side, ≤ 4 px/pt), and encodes PNG with a small encoder over
`CompressionStream('deflate')`. Photos (many colours) become JPEG through `OffscreenCanvas` when the platform has it (browser
workers); Node always writes PNG. Caps: 8 figures per page, 60 per document. Outputs: `name.md` (primary) +
`images/figure-N.png|jpg`, referenced as `![Figure N](images/figure-N.png)`; the app zips them. Vector drawing and text on top
of a picture are not included.

### Rendered regions (`renderRegions`)

- What: figures with no raster picture in the box (vector / glyph charts, a flat fill with drawing on top) and equations
  written as `*[Equation]*`. Surrounding text is unchanged; only the placeholder becomes `![Figure N](images/figure-N.png)` /
  `![Equation N](images/equation-N.png)` (figures and equations are numbered separately, in reading order).
- How: one canvas per region (the page shifted under it with a render `transform`), white background, annotations off;
  figures get 2 pt of margin and grow to the rulings and text runs that cross their box (a glyph chart keeps its axes and axis
  labels), equations a third of their text size. Scale ≤ 3 px/pt and ≤ 1600 px on the long side; one-colour results are
  dropped; PNG with our encoder; each canvas is released (`width = height = 0`) right after. Caps: 60 images per document
  (figures and equations together), at most 60 renders, 20 s for all of them.
- Canvas: injected (`ConvertPdfOptions.canvas`). The engine passes `offscreenCanvas` (browser worker); Node tests and the
  runner pass `nodeCanvas` from `render-node.ts` (`@napi-rs/canvas`, Node only, excluded from the package build). Without
  one, placeholders stay. In a worker, documents are opened with an `OffscreenCanvasFactory` (pdf.js's default scratch-canvas
  factory needs `document`).

### Credit lines (`creditLines`, D20)

A credit line is a paragraph whose text is only a credit label (Image(s), Photo(s), Picture(s), Credit(s), Image / Photo
credit(s), and the French Crédit(s), Crédit(s) photo(s)) with ":" or a dash, optionally bold, followed only by links (URLs or
linked text) separated by commas, semicolons, "and" / "et" / "&". When it ends with a separator, the following blocks made only
of links on the same page belong to it (links that wrapped). `Source:` is never a label; a label with other words is not a
credit; other links stay as they are. A paragraph that reads exactly "This Photo|Picture|Image by … is licensed under …"
(PowerPoint's automatic attribution; linked or underlined parts fine) is also a credit line; "This photo shows the plant…" is
not.

- Include images **on** (Markdown): each credit moves right after the nearest exported picture on its page (by block order);
  a page without an exported picture keeps it where it is.
- Include images **off**, and plain text: credit lines are left out.

## OCR (D15, D18, D22 A)

### Modes

- **Off**: no OCR. Pictures stay `*[Figure]*`; pages with no text layer are handled as below.
- **Ask** (default): detection only, no OCR. When regions exist, `ctx.suggest({ id: 'pdf-ocr', message: '3 slides are
  pictures of text.', actionLabel: 'Read 3 slides with OCR', options: { ocr: 'always' } })` ("slides" in decks, "pages" in
  documents, singular for one). The unread figures say `*[Figure: picture of text, not read]*`.
- **Always** ("Always for picture-of-text slides"): the detected regions are read.

The option is `ocr: off | ask | always` in both `pdf-to-md` and `pdf-to-txt`; `ocrLanguage` is visible unless `ocr` is `off`. A
boolean saved by an older version maps to `always` / `ask` (the app also upgrades saved options). If OCR cannot start, the
picture says `*[Figure: picture of text, not read]*` next to a warning; the conversion does not fail.

### Detecting pictures of text (`picture-text.ts`, cheap, never loads OCR)

1. Geometry. A figure (after the usual logo / background / text-box filters) covering ≥ 8 % of the page, ≥ 20 % of its width
   and ≥ 12 % of its height, with ≤ 40 characters of real text over it; or a page with no text layer whose images cover
   ≥ 30 % of it (a scan).
2. Pixels. The figure's decoded images (pdf.js image objects, no rendering; the compositor from "Include images", up to
   2400 px and 4 px/pt) to greyscale, then: Otsu threshold (ink = the minority tone); long straight ink runs (≥ 20 % of the
   width, ≥ 12 % of the height) are masked as rules, axes, bars and arrows; the row profile of the remaining ink gives bands,
   and a band is a **text line** when its ink is spread over ≥ 2 band heights with ≥ 1 ink transition per band height
   (characters), no taller than 2.2 × the typical line. The verdict: ≥ 3 text lines, ink 0.5–40 %, mid tones ≤ 20 %
   (photos), **≥ 80 % of the ink in text lines**, ≤ 30 % of it in long runs, and ≤ 20 % of the inked height in rows that have
   ink outside text lines (chart and diagram areas).

Measured on every candidate in the fixtures, NIST and the real-world decks, each checked by eye: the rule flags screenshots of
text and **no photo, chart or diagram** (bar charts with legends, line charts with notes, diagrams with explanatory
paragraphs, flow diagrams, photos and logos are all rejected).

### Detecting table screenshots (`tableVerdict`, with `tableOcr`)

Only when the region is not already a picture of text. The same pixel analysis, plus:

- *rule strokes*: the long straight runs that were masked (≥ 20 % of the width / 12 % of the height), grouped into strokes;
  thin ones (≤ max(5 px, ¼ text height)) are rulings, thick ones are bars; a thick run across ≥ 80 % of the width is a
  **filled band** (a dark header row with light text), masked out of the cell statistics;
- *cell-aware text lines*: a band's ink extent minus gaps wider than 2 band heights (table cells), so a row like
  `Over 500 units ……… 12%` still counts as a text line.

A table screenshot has ≥ 3 such lines, ink 0.5–40 %, mid tones ≤ 20 %, rule ink 2–70 % (bands excluded) of which ≤ 15 % in
thick strokes, ≥ 75 % of the non-rule ink in text lines, ≤ 25 % of the inked height outside text lines, and either two long
horizontal rulings (≥ ½ the width; a filled band counts), two long vertical ones (≥ 30 % of the height), or a filled band and
≥ 4 lines. A figure made of several separate images side by side (two table screenshots pasted next to each other) is judged
image by image; it is a table region when every image is a table or a picture of text and one is a table. It must also pass
the clean-grid test on pixels (`pixelGridClean`, rule 2 below); otherwise it is not a candidate at all: not OCR'd, not counted
in Ask's "Read N slides", `*[Figure]*`.

### Reading (Always)

Each region is OCR'd once with tesseract.js (LSTM, PSM 3, 300 dpi declared). Pictures of text are OCR'd before table regions
(tesseract's output depends slightly on what it read before). Then:

- **confirmed**: dropped (placeholder kept) unless ≥ 6 words, mean confidence ≥ 55, ≥ 60 % real words (letters with a vowel,
  or numbers) and ≥ 50 % of words at confidence ≥ 60;
- **noise lines** dropped: mean confidence < 50 with no real word or multi-digit number, or a lone 1–3 character line below 70
  (equations drawn inside a screenshot come back as short garbage);
- **exponents**: tesseract reads a small raised "10" as "1°" inside a word. Raised runs (symbol bottom ≥ 0.22 row heights
  above the baseline, smaller than the letters, after a letter / digit / bracket) are cropped, scaled 3× and re-read as one
  line restricted to digits, letters and operators (PSM 7), then written as a raised run: `2<sup>10</sup> = 1024`. A high
  asterisk or "=" is not an exponent;
- **words → items**: one text item per word at its region position, sized from the line's row height (lines within 25 % of
  the region's median share it, so a paragraph keeps one size); a leading one-symbol word much smaller than the letters (•, e,
  +, «, -) becomes a bullet. OCR'd text gets the same lines, lists, headings, paragraphs and aligned tables as real text.
  Never `<br>`.

**Rule 1: OCR only fills pictures** (D18). A page's real text is analysed once, without OCR, and never changes. Each read
picture's placeholder is replaced by blocks built from its OCR text alone (`fillFigures`: lines, reading order, paragraphs,
lists, tables of that region only), at the placeholder's place. OCR words that duplicate real text are dropped (`ocrItems`),
never the real ones. (Mixing OCR words into the page and analysing it again let OCR lines join, split or reorder real lines:
a slide title overlapping a table picture could lose its first words.) A scanned page (no real text) is analysed again with
its OCR text. Invariant `realTextKept(off, on)` (`test-helpers.ts`): every non-blank line of the OCR-off output except
placeholder lines (`*[Figure…]*`, `*[Equation]*`, the "Page N has no text" note) appears unchanged and in the same order in the
OCR-on output, headings included. It is tested on every public fixture and on local PDFs when present.

### Rule 2: table screenshots, clean grids only (`ocr-table.ts`)

Per image part:

1. Pre-processing: thin rulings and underlines (thin runs ≥ 1.5 × the text height) are painted with the background; a filled
   band is inverted and stretched to white so its text reads dark on light; text under 24 px is scaled 2× (3× under 14 px).
2. One tesseract pass (PSM 3), confirmed with `looksLikeTable` (≥ 4 words, mean confidence ≥ 50, ≥ 60 % real words, where
   `.25`, `-.04`, `$2,500`, `(3%)` count).
3. Grid (`buildGrid`): words → rows by vertical overlap (chained; tesseract's own lines are ignored, it often reads a table
   column by column); consecutive rows much closer than the usual row gap with no ruling between them are one row (wrapped
   header). Cells are cut at gaps wider than the text height, at vertical rulings, and in any gap a column boundary passes
   through. Columns are the vertical rulings, else the gutters crossed by at most a fifth of the multi-cell rows (≥ ½ text
   height wide).
4. Repairs: a cell with ≤ 3 words and a word under 80 % confidence is re-read alone (2×, PSM 7) and replaced when the new
   reading is ≥ max(70, old + 10) and about as long; a number that lost its leading point (`15` for `.15`, which tesseract
   drops) gets it back when the image has a lone dot on the baseline right before the digits with nothing above it.
5. The cells become OCR text items, built into lines per cell, and the table a `TableElem` like a ruled table (GFM pipe table,
   CommonMark one list item per row, plain text tab-separated). Rows outside the grid (a title, a note under the table) stay
   text.

The grid is **clean** only when all of these hold (otherwise there is no table and no plain-OCR fallback: the region is
`*[Figure]*`):

1. at least 2 columns and 3 rows (a header and two body rows) line up: every cell of a row sits inside one column band
   (¼ text height of slack); the table is the longest run of such rows;
2. at most two rows outside the run on each side (a title, a note), each set apart from the table by a ruling or a gap
   ≥ 1.5 × the table's usual row gap;
3. one cell per column in every body row;
4. body rows are one text line each, unless rulings separate every body row (a wrapped header is fine);
5. without rulings between rows, an even row pitch (every pitch within 0.65–1.5 × the median);
6. a body row with an empty first column holds no prose (no cell of 4+ words, none starting in lower case: that is the
   continuation of wrapped cells), and at most a third of the body rows have one;
7. every column has ≥ 2 filled cells, the header fills ≥ half the columns, ≥ 60 % of all cells are filled;
8. ≥ 60 % of the words are in the grid, and their mean OCR confidence is ≥ 60.

On pixels, "words" are a text line's ink runs cut at gaps wider than half the text height (after rulings and underlines are
erased and filled bands inverted), so the same rules apply before any OCR.

### Pages with no text layer (`textlessPages`)

- **Template pictures**: a picture painted at the same place (4 pt grid) on ≥ 30 % of the pages (at least 3) is the deck's
  template (a footer logo). Each picture keeps its own box (`PageData.imageParts`, repeats dropped), so a logo painted over a
  pasted slide is told apart from it.
- **Per picture**: on a page with no text layer, each non-template picture (overlapping ones merged; < 1.2 % of the page or
  < 30 pt on a side left out; a picture filling the page kept) becomes a figure. No picture: nothing (a blank page).
- **Is it text?** The picture-of-text test, on the figure's pixels without the template pictures; plus, for a picture covering
  ≥ 50 % of the page, a **slide verdict** (a whole slide pasted in): with rulings and full-width filled bands (a coloured title
  bar) masked out, ≥ 3 text lines (table-cell gaps allowed), ≥ 75 % of the remaining ink in them, ≤ 20 % of the inked height
  outside them, mid tones ≤ 20 % (not a photo), bars ≤ 10 % of the ink (thick strokes that are not full-width bands: not a bar
  chart). Table screenshots follow the table verdict and rule 2.
- **Modes**: *Off*: the detection runs on those pages only (pixels, no OCR): a picture of text becomes the note `*[Page N has
  no text. Turn on OCR to read it.]*` (one per page), a photo / chart `*[Figure]*`. *Ask*: the same, and the pictures of text
  are counted in "Read N slides / pages with OCR". *Always*: they are read; the page is analysed again with its OCR text as its
  content (title → the slide's `##` in a deck, bullets → list items), and only that page's blocks are taken from that analysis
  (`splicePages`; no paragraph joins across it), so every other page stays exactly as with OCR off. **The note never appears
  with Always** (tested).
- **Tables inside a pasted slide**: ruled grids are found in the pixels (`findGrids`: thin straight runs, horizontal ≥ 5 % of
  the width, vertical ≥ 5 % of the height, ≤ 6 px thick, that touch form clusters; ≥ 2 + 2 rules, or ≥ 3 stacked horizontal
  rules; not when > 35 % of the box is ink, a solid band; 24 px of paper kept around it). Each is read with the table rules (a
  clean grid becomes a table; otherwise that part stays a picture, `*[Figure]*`) and blanked out of the text OCR. An empty
  table cell with ink in it is re-read alone (a short bold header OCR skipped).

### OCR clean-up (`ocrCleanup`)

Only OCR'd words (before they become items), never the PDF's own text. The lexicon is every word of the document's real text
layer (items not produced by OCR), plus a short list of function words for the OCR language (`eng`, `fra`, `spa`, `deu`,
`ita`, `por`, `nld`; English and French reuse `lang.ts`'s lists). For a word not in it (inflections `-s -es -ed -ing -ly -er`
and contractions `it’s` of known words count as known):

- **join**: split into a ≤ 2-letter function word plus a known word of ≥ 3 letters, or a 2-letter function word plus a
  one-letter one (`ofa` → `of a`, `inthe` → `in the`), only when exactly one split works; two short words (`me` + `an`) or a
  stray letter (`on` + `e`) are never a split;
- **misread**: the single closest lexicon word at weighted edit distance ≤ 1 (≤ 2 for 8+ letters), where `rn/m`, `cl/d`,
  `vv/w`, `ri/n`, `li/h`, `l/1/i`, `o/0`, `e/c`, `’/'` cost ½. A path with a plain edit needs confidence < 75 and a candidate
  seen ≥ 2 times; a confusion-only path needs confidence < 92. Ties, and candidates that only add or drop letters at either
  end, are skipped.
- Never: words with digits or math symbols (`= + < > ^ ∑ √ ± × …`), URLs, e-mail addresses, words of < 4 letters (misreads).
  Case and surrounding punctuation are kept. A corrected word loses its symbol boxes (no raised runs are read from it).

The join and contraction rules are strict because looser ones made wrong "corrections" (`one` → `on e`, `mean` → `me an`,
`II` → `I I`, `it’s` → `its`). Math symbols misread inside screenshots (`σ` read as `o`) are out of scope by design (D18).

### Self-hosting, size and time

`engine-assets.json` → `/engines/tesseract/`: `worker.min.js` (tesseract.js's classic worker, started with `workerBlobURL:
false`), `core/tesseract-core-{,simd-,relaxedsimd-}lstm.wasm.js` (tesseract.js picks the SIMD level the device supports),
`lang/<lang>.traineddata.gz` for the seven `ocrLanguage` choices, and the licences. The library itself is
`tesseract.js/dist/tesseract.esm.min.js`, `import()`ed only when OCR runs. All three paths are checked to be on our origin
before use; `cacheMethod: 'none'` (the service worker caches `/engines/**`, and nothing is written to IndexedDB). The library's
built-in CDN defaults are never used (every path is passed). CSP: the nested classic worker is `worker-src 'self'`, the core is
`importScripts` from our origin with `WebAssembly.instantiate` (`'wasm-unsafe-eval'`), the language data is a `fetch` to our
origin (`connect-src 'self'`). Node (`ocr-node.ts`) uses the CommonJS build with its worker thread and files from
`node_modules`.

First OCR downloads about 7.0 MB (core 3.9 MB, English data 2.95 MB, worker and library 0.17 MB), about 4.6 MB on the wire with
gzip; other languages 0.7–3.0 MB each. In Node on a recent Mac: engine start 70–90 ms from local files, then roughly
150–530 ms per slide, exponents included. In the browser (Chrome, module worker) the whole `scanned-page` conversion with OCR,
engine start included, takes about 0.5 s.

## pdf.js worker mode

In the app the engine runs in a module Web Worker. pdf.js computes `useWorkerFetch` from `document.baseURI`, so the engine
sets `useWorkerFetch: true` in a worker. pdf.js's **fake-worker fallback** (when it does not start a worker itself, it
`import()`s `pdf.worker.mjs` into our thread, whose auto-start then talks on *our* worker's `self`) would leak a stray
`{ sourceName: 'worker', action: 'ready' }` message. So the worker mode is explicit: one **nested module worker** per engine
worker, started once, handshake awaited (`ready`), wrapped as `new PDFWorker({ port })` and passed to every
`getDocument({ worker })`, so documents never destroy it. Nested rather than in-thread: pdf.js's protocol stays on a private
channel (nothing reaches the page or the app's worker protocol), parsing runs off the conversion thread, and its lifetime is
tied to ours. If nested workers are unavailable or the script fails to load (15 s timeout), pdf.js falls back to its default.

## Errors

| Case | Result |
|---|---|
| Encrypted PDF | `password-protected` (pdf.js `PasswordException`) |
| Not a PDF / damaged | `corrupt-input` |
| Empty file | `empty-input` |
| Page range with no pages | `invalid-options` |
| Cancel | `cancelled`, checked between pages and before / after the pipeline |
| One unreadable page | becomes an empty page; it does not fail the document |
| OCR cannot start | a warning; pictures keep their placeholder |

## Tests (`npm test -w @univerter/engine-pdf-md`)

Unit and Node tests, plus Vitest browser mode (system Chrome, port 63403), plus `node --test scripts/` and `tsc`. Node tests
are excluded from the package tsconfig because they import the scorer and `node:` modules.

- `pipeline.test.ts` (unit): Symbol mapping and the PUA guarantee, ligatures, paragraph merge, hyphen joins, escaping, `<sup>`
  and the fraction-numerator guard, bullets, nesting, typed numbering (exactly one marker) and its consistency, ordered lists,
  table rows versus columns, reversed-stream columns, headers / footers / page numbers, page-break rules, no-text and blank
  pages, slide-deck headings, the spacing tidy (and what it must not touch), plain text.
- `convert.node.test.ts` (real pdf.js): every public fixture with ground truth scores ≥ 0.90 with OCR off (the OCR fixtures
  are judged with OCR on); `two-columns-positioned` is exact; the scanned page, page range and progress labels, plain text, and
  the password / corrupt / empty / cancel / bad-range errors (the encrypted PDF is generated in memory in `test-helpers.ts`).
- `iteration2.node.test.ts` (synthetic PDFs built in `test-helpers.ts`): LibreOffice superscript segmentation, inline emphasis
  across runs, no emphasis on a whole heading, tab-separated and ruled tables, a built-up fraction and a ∑ with limits, a run
  merged across another font's bracket, "Include images" on / off, GFM and CommonMark footnotes.
- `iteration3.node.test.ts`: language detection and the tidy per language, the two language fixtures exact; picture-of-text
  detection on synthetic images; "ask" wording and behaviour; OCR "always" on `slide-screenshot` and `scanned-page` (exact); an
  OCR engine that cannot start; OCR words → Markdown, raised runs, the confirmation rule; D14 subtitles; a radical with an index.
- `iteration4.node.test.ts`: table detection, underline erasing, grids from word boxes, `looksLikeTable`, `table-screenshot`
  in every OCR mode and with `tableOcr: false`, OCR clean-up (joins, confusions, what is never touched, the correction log),
  rendered regions in Node, the switch defaults.
- `iteration41.node.test.ts`: the rule 1 invariant on every public fixture and on `ocr-overlap` (exact); rule 2 on
  `table-dense` and on synthetic word grids; `side-by-side` tagged and untagged and `blockOrder: false`; `credit-lines` in
  every mode and `creditLines: false`.
- `iteration43.node.test.ts`: `textless-slides`, `textless-document`, `wrapped-tables`, `ppt-attribution`,
  `header-ruled-tables` and their switches.
- `ocr-startup.node.test.ts`: an OCR start-up error rejects instead of hanging (one retry), and recognition progress feeds the
  stall watchdog (D25).
- `engine.browser.test.ts` (main thread) and `worker.browser.test.ts` (a real module `Worker`, no DOM, `OffscreenCanvas` +
  `OffscreenCanvasFactory`): exact Markdown, plain text, images on / off, rendered regions, OCR ask / always / off with the
  browser tesseract adapter, password / corrupt / cancel, and **no foreign message reaches the page** (every message must be
  the test worker's own `{ id }` reply).
- `local-corpus.node.test.ts`: content-free invariants over any PDFs you put in `fixtures/pdf/local/` (one `#` title, `###`
  rules, no `<br>` soup, PUA glyphs or bare numbers, OCR keeps every real line, no "Turn on OCR" note with Always); skipped
  when there are none.

App end-to-end tests: `apps/web/tests/pdf.prod.spec.ts` (every public fixture × mode, compared with the engine's Node output,
see [`browser-support.md`](browser-support.md)); `local-corpus.prod.spec.ts` (every PDF in `fixtures/pdf/local/` in one batch,
one zip) and `local-stress.prod.spec.ts`, both skipped without local files.

## Scoring (`scripts/score-md.ts`)

`node scripts/score-md.ts` scores candidate `.md` files against references. No dependencies; runs with plain `node` (≥ 22.18,
native TypeScript type stripping); a whole fixture set scores in well under a second. Code: `scripts/score-md.ts`,
`scripts/lib/{normalize,match,score,defects,report,checks,selftest}.ts`, and the engine's `symbol-font-map.ts`.

```
node scripts/score-md.ts --candidates <dir> [--refs <dir>] [--json] [--deck|--no-deck]
node scripts/score-md.ts --defects <file-or-dir> [--deck|--no-deck]
node scripts/score-md.ts --self-test [--refs <dir>]
```

### References

`<cand>/<name>.md` is paired with `<refs>/<name>.cloudconvert.md` (another converter's output: a reference, **not** ground
truth), else `<refs>/public/<name>.expected.md` or `<refs>/<name>.expected.md` (exact ground truth). Files with no reference
are listed, not scored. The public fixtures carry exact ground truth. To compare against CloudConvert on your own PDFs, put
its output as `<name>.cloudconvert.md` in `fixtures/pdf/local/` (ignored by git) and run
`node scripts/score-md.ts --candidates <dir> --refs fixtures/pdf/local`.

### Normalisation (`lib/normalize.ts`, one function for both sides)

1. Drop `<!-- Start of picture text --> … <!-- End of picture text -->` blocks and any other HTML comment; drop `![..](..)`,
   `*[Figure]*`, `*[Figure N]*`.
2. `mapSymbolPua` (Symbol table, Wingdings bullets; line-initial U+F0A7 / U+F0D8 are bullets because LibreOffice's OpenSymbol
   uses them so), then NFKC (ligatures; Cambria Math "mathematical italic" letters become plain letters), then remove
   bracket-piece glyphs (U+239B–23AF, which an engine may collapse) and any leftover private-use character.
3. Unify quotes and dashes (including U+2212 minus to `-`), remove NBSP / zero-width characters, `<br>` to space, decode
   entities, unescape `\_ \* \|`.
4. Per line: drop `>` quote prefixes, horizontal-rule / page-break lines and bare-integer lines (slide / page numbers). Strip
   markup but keep text (`<sup>`, `<u>` and links keep their text; footnote markers `[^1]` are dropped).
5. Tokenise into numbers (`1,000.5` is one token), letter runs and single punctuation characters, lower-cased. Whitespace
   placement never matters (`Ready ?` equals `Ready?`, `( note )` equals `(note)`); the apostrophe is always its own token.
6. A typed numbering delimiter (`1)`, `1.`) is dropped on both sides; repeated list markers (`- - x`, `- -x`, `- • x`)
   collapse to one. Heading level is ignored.

### Text metrics (`lib/match.ts`)

Token LCS (prefix / suffix trimmed, rolling Int32 rows, interned tokens) gives precision, recall and F1. Bag-of-words recall is
order-blind, so shuffled output shows up as F1 below BoW recall. Edit ratio = token indel distance / (|ref| + |cand|).

### Structure metrics (`lib/score.ts`)

Greedy one-to-one matching: exact first, then fuzzy (≥ 0.8 banded Levenshtein similarity, with a token-overlap prefilter);
strings under 4 characters must match exactly. Categories and weights:

| Category | What is compared | Weight |
|---|---|---|
| Headings | text only, level ignored | 0.35 |
| Lists | item text; matched items also get nesting-depth agreement (depth = indentation rank); score = 0.8 F1 + 0.2 depth | 0.30 |
| Tables | multiset of cell texts (order inside the table not checked) | 0.15 |
| Superscripts | `<sup>` contents (`^2` is not accepted) | 0.10 |
| Emphasis | bold / italic / underline spans, typed `b:` / `i:` / `u:` | 0.10 |

Each is the F1 of recall and precision. A category the reference lacks is skipped and its weight redistributed.

### Defects (`lib/defects.ts`, candidate only, no reference)

| Defect | Weight |
|---|---|
| PUA code point (U+E000–U+F8FF) | 1 each |
| Bare number line (a leftover slide / page number) | 1 |
| Picture-text block (`<!-- Start of picture text -->`, OCR soup) | 2 |
| Double bullet (`- - x`, `- -x`, `- • x`; `- 1- x` and `- -10` are fine) | 1 |
| Split-word table cell (left cell ends in letters, right cell starts in lower case with a first word of ≥ 10 letters) | 3 |
| Empty heading; heading over 120 characters | 1 |

**Deck heading rules** (`--deck`, or automatic for file names that look like slide decks: see `isDeckName` in
`lib/score.ts`; `--no-deck` turns them off): the ideal is one `#` for the deck title and `##` for every slide title. Each
distinct heading level beyond 2 costs 3, each level jump > 1 costs 1. A `###` directly under a `##` is a D14 subtitle and is
not counted.

Defect score = `max(0, 1 − weighted / max(10, 5 % of the reference's tokens))`.

### Overall

`overall = 0.5 × text F1 + 0.3 × structure + 0.2 × defect score`. When the reference has no structure, that weight is
renormalised onto the other two. A run's total is the mean of the per-file overall scores; defect counts are summed.

### Anti-gaming self-test (`--self-test`, `node --test scripts/`)

Run on every `<name>.cloudconvert.md` reference under `--refs`. For each one:

1. **Identity**: the reference against itself has text F1 = 1.
2. **Fixed copy ≥ raw**: a code-built "fixed" copy (PUA mapped, slide numbers removed, picture-text blocks replaced by
   `*[Figure]*`, first heading `#` and every other `##`, double bullets fixed) is ≥ the raw reference on text F1, BoW recall and
   every structure recall / precision, has strictly fewer defects and a higher overall score.
3. **Corrupted copy clearly lower**: a copy with 20 % of its lines dropped, 30 % of its paragraphs shuffled and its headings
   demoted scores text F1 < 0.9 and an overall score lower by > 0.1, and its LCS F1 falls below its BoW recall (the metric is
   order-aware).

So the scorer cannot be gamed by copying another converter's output: a verbatim copy keeps all of its defects, and fixing
them can only raise the score.

### Known blind spots

- A non-ground-truth reference is "closeness", not accuracy: where the reference merged lines, lost a list marker or scrambled
  an equation, a *better* engine loses points on text F1 / list precision (equations are the main case). The public fixtures
  are the unbiased measure.
- Extra correct structure the reference missed (a table it dropped) is neither rewarded nor punished (categories with 0
  expected items are skipped); invented headings are punished only through heading precision.
- Superscripts only count as `<sup>`; footnote markers are stripped, so `<sup>1</sup>` in place of `[^1]` is a harmless extra
  token.
- Table credit is cell-multiset based: a correct grid and the same cells as a list score alike. Links and code fences are not
  scored as structure (their text counts as text). Images are ignored. OCR is scored only through ground truth that contains
  the picture's text.
- The split-word heuristic only flags long merged words. Typed numbering (`1)`) in a paragraph and a Markdown ordered list are
  the same text, but only the latter counts as a list item. Bullet-glyph lines (`•`, `◦`, `▪`) count as list items on both
  sides.

## Known limits

- **OCR**: equations, Greek letters and subscripts inside screenshots are approximate; OCR'd text has no bold / italic (a
  pasted slide's bold box titles are plain lines; an OCR'd document title is ranked by size); one language at a time
  (`ocrLanguage`), no automatic script detection. Clean-up only fixes what the document's own words can.
- **Table screenshots**: tables drawn as light text on dark cells are not detected; math notation in table cells comes back
  garbled; two tables side by side follow the layout's top-to-bottom order. A table picture that passes the *picture-of-text*
  verdict instead (rules too weak for the table verdict) is OCR'd as text, where aligned-table detection can still pair wrapped
  cells badly; rule 2 only covers table candidates. A table inside a pasted slide without a clean grid stays a picture; one
  without rulings is OCR'd as text.
- **Tables**: wrapped cells in uniform-pitch unruled tables; row-border tables need ≥ 3 rules (a table with only a header rule
  relies on the aligned-table path, which works when columns are clearly apart); body rows with no start or continuation
  signal (two-line cells in every column, no punctuation, no bold, even spacing) build no banded table; a bold row label that
  wraps onto a second bold line next to short values would start a new row; a page that ends in a table and a next page whose
  first lines happen to split into its columns would be joined to it.
- **Equations**: no LaTeX output yet (linear text renders everywhere); radicals only with an index; matrices and multi-line
  aligned equations are read row by row; a bar-less stacked layout (limits written as plain text above a symbol that is not
  `∑ ∏ ∫`) stays as lines; spacing inside a rebuilt equation follows the glyph gaps (`(1+ r)` when the source spaces it that
  way).
- **Images**: rendered regions only replace placeholders; a vector chart whose labels are text lines is not a figure.
- **Layout**: two-column prose followed by more content on the same page can interleave with what follows. Numbered in-slide
  section lines (`5) Next steps`) stay list items. Wrapped credit lines keep one paragraph per wrapped link line (they move and
  disappear together).

## Ideas, ranked by expected gain

1. **Vector figure detection** (paths, not just rules / fills): a region dense in curves and fills with short labels becomes a
   figure, rendered with "Include images"; today such charts are a handful of text lines.
2. **OCR'd math**: run OCR'd math lines (and table header cells) through the token / script rules, using symbol boxes for the
   2D layout; with images on, include the screenshot crop when a cell or line comes back with low-confidence symbols.
3. **Inverted tables** (light text on dark cells): pick the ink class per cell, not per image.
4. **LaTeX** `$…$` output as an optional setting (D18), when an equation's structure is fully read.
5. **Tables**: wrapped cells in uniform-pitch unruled tables, multi-line ruled headers, tables across pages in documents like
   NIST; reading order of side-by-side tables by their captions.
