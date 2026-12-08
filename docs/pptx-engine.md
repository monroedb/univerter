# PowerPoint → Markdown / Text engine (D23)

Package: `packages/engines/pptx` (Vitest browser port 63408). Converters: `pptx-to-md` (route `/convert/pptx-to-markdown/`),
`pptx-to-txt` (`/convert/pptx-to-txt/`), and a hidden `ppt-to-md` whose check says "save it as .pptx first" (no route).

Run a deck in Node with the app's code: `node scripts/run-pptx.ts <file.pptx> [--txt] [--images] [--no-notes] [--ocr off|ask|always] [--out <dir>]`.

## How it reads a deck

1. **Container** (`package.ts`): fflate inflates the XML parts once; media and embedded objects only when a picture is
   needed. Errors: empty file; damaged zip (`corrupt-input`); an OLE file holding `EncryptedPackage` (password-protected);
   any other OLE file (an old .ppt renamed); a Word / Excel file under the wrong extension.
2. **XML** (`xml.ts`): fast-xml-parser with `preserveOrder` (workers have no DOMParser), turned into small ordered nodes.
   `mc:AlternateContent` takes the first `mc:Choice` we understand (a14 equations, p14…), never VML.
3. **Slides** (`read.ts`): order from `presentation.xml`; shapes from each slide's tree, groups flattened into slide
   coordinates (`chOff` / `chExt`). Placeholders inherit their position from the layout (same idx, else type), then the
   master. Each paragraph's bullet and run style come from the first source that says: the paragraph's `a:pPr`, the
   shape's list style, the layout placeholder's, the master placeholder's, the master text styles (title / body /
   other), the presentation defaults. A **blank bullet character** (a theme whose level 1 bullet is a space) draws
   nothing, so it is not a bullet. Layout and master shapes are never content. Notes: the notes slide's body
   placeholder only (not the slide image, number, header, footer or date).
4. **Blocks** (`build.ts`): the PDF engine's block model, written by the PDF engine's Markdown / text writer, so both
   paths share conventions (escaping, list and table syntax, `<sup>` / `<sub>`, quotes, D17 spacing, D20 credits).

## Output conventions

| Thing | Output |
|---|---|
| Deck title, slide titles, subtitles (D14) | `#` for the first slide title: only its first line (a second paragraph or a line after a line break on the title slide is a paragraph, in every deck); `##` per slide title (a clearly smaller paragraph typed into the title box follows the heading as a paragraph), `###` only for a subTitle placeholder under a slide title that is short (≤ 12 words, not a sentence). The title slide's subtitle is a paragraph. A slide without a title placeholder: a single short line at the top that is ≥ 1.2 × the size of the other text becomes its title. |
| Bullets | `a:pPr@lvl` gives the depth (relative to the list's shallowest item, never jumping more than one level); `buNone` is a paragraph; a typed "- " / "• " at the start of a paragraph without a visible bullet is a list item (the PDF engine reads the same glyph as a bullet); so is typed numbering ("1)", "1.", "1-", "2 –", "a)", "iv)" followed by a word), which keeps its number: `- 1\) Planning …`, as the PDF path writes it. A typed series ("1)" then "2)", same style) keeps one level: each number takes the level of the one before it. |
| Numbered lists | `buAutoNum` → `1.` items (counted per level, `startAt` honoured, restarted by a paragraph at that level); letters and Roman numerals are written as text after `-` (`- a) …`), as the PDF engine does. |
| Inline | bold, italic, `<u>`, links (external only), `baseline` → `<sup>` / `<sub>`, `cap="all"` upper-cased, `a:br` → a Markdown hard break (`\` at the end of the line; a newline in plain text). **Emphasis covers words only**: a run that is only punctuation or symbols ("/", "→", ".") is plain, and brackets / symbols at a word's edges stay outside the markers (`(1+_x_)`); sentence punctuation right after an emphasised word keeps its emphasis (`**Note:**`). A paragraph whose every word is raised or lowered was shifted as a whole: no script. Scripts never nest: a script running past an operator into another scripted term (`x` sub `i − y_j`) is cut there (`x<sub>i</sub>−y<sub>j</sub>`); any other script inside a script is written inline (`x<sub>i\_j</sub>`). |
| Symbol fonts | U+F0xx through the `a:sym` font (Symbol via the PDF engine's table, Wingdings via a small table of the glyphs decks use), ASCII in a Latin Symbol font → Greek; anything left in the private-use area is dropped. |
| Equations (order) | An OLE equation is read from its **MTEF** first (the `Equation Native` stream of `oleObject*.bin`, via our own compound-file reader `cfb.ts` and MTEF 3 / 5 reader `mtef.ts`: characters with embellishments, scripts, fractions, radicals, fences, big operators with limits, over / under bars, piles, matrices; characters set at script size on a main line are scripts). **Confidence check**: MTEF is used only when it parses to the end with known templates and its letters and digits agree ≥ 85 % both ways with what the preview draws. Otherwise the preview's text (below) is used, unless the preview scatters one record's glyphs over the equation (MathType style), which reads scrambled: then `*[Equation]*`, or its SVG with "Include images". Never jumbled fragments. Metafile text is decoded in its font's code page (`lfCharSet`: Greek 161 → windows-1253, Cyrillic, Central European, Turkish, Hebrew, Arabic, Baltic, Thai, Vietnamese, CJK; Symbol / Wingdings through the symbol map). |
| Equations | OMML → linear text (`σ<sup>2</sup>`, `a / b`, `√(x)`, `∑<sub>i=1</sub><sup>n</sup>`). OLE equations (Equation Editor 3.0 `Equation.3`, MathType `Equation.DSMT*`) and embedded Excel / Word objects: their WMF / EMF preview's text records (`META_TEXTOUT` / `META_EXTTEXTOUT`, `EMR_EXTTEXTOUTA/W`, with `TA_UPDATECP` current positions, per-character advances, Symbol / MT Extra fonts through the symbol-font map, window mapping) plus thin lines, polylines, polygons and rectangles (fraction bars) become positioned text items, glyphs and rules, read by the PDF engine's own equation rebuilder (`math.ts`) and line builder, so they come out as the PDF path writes the same glyphs. An equation whose preview has no readable text is never silent: `*[Equation]*` (the PDF engine's placeholder), or with "Include images" `![Equation N](images/equation-N.svg)`, drawn from the preview by our own small SVG writer (text with per-glyph positions, lines, polygons, rectangles, pen / brush / text colours; no bitmaps, curves or clipping). |
| Tables | `a:tbl` → GFM, first row the header; merged cells (`gridSpan`, `rowSpan`, `hMerge`, `vMerge`) leave the covered cells empty; `\|` escaped. **Tab-stop layouts**: paragraphs whose columns are typed with tabs or lined up with runs of 3+ spaces, two or more consecutive rows (blank spacer paragraphs between them allowed) with the same number of cells (≥ 2, at least two of them filled: an indented paragraph is not a row), become a GFM table, first row the header (one cell short: an empty first cell), as the PDF engine's aligned-table rule builds from the same text. A line that starts with a list marker ("1-", "1)", "a)", "-") is never a table row. A row right under the table with a label and one or two cells fewer, whose cells are values like the table's, joins it (empty cells at the end); numbers lined up only two spaces apart are still separate cells. A lone such line keeps its pieces apart (a space between them; tabs in plain text). |
| Charts | `*[Chart: <title>]*` (the chart's title, else its single series' name), `*[Chart]*` otherwise; an OLE MSGraph chart, and a chart drawn with ≥ 8 text boxes holding the same lone symbol, are `*[Chart]*`. |
| SmartArt | its data model's text as a list (`parOf` connections give the nesting). |
| Pictures | images off: `*[Figure]*` (small pictures under 1.2 % of the slide or 30 pt are decoration and left out). Images on: `images/figure-N.<ext>`, PNG / JPEG / GIF as they are, BMP, a metafile holding one bitmap, and TIFF / WebP where the platform decodes them, as PNG; anything else keeps `*[Figure]*`. A cropped picture (`a:srcRect`) is cut to what the slide shows and written as PNG (uncropped when the platform cannot decode it). The same picture with the same crop used twice is one file. |
| Credit lines (D20) | the PDF engine's `placeCredits`: next to the nearest exported picture with images on, left out with images off and in plain text; PowerPoint's automatic attribution included. |
| Speaker notes | after the slide, `> **Notes**`, `>`, then the notes as `> ` lines (paragraphs and lists); plain text `Notes:` and the lines. Option "Speaker notes: Include / Leave out" (remembered per converter). |
| Hidden slides | left out, as PowerPoint's PDF export does; one `ctx.warn` note on the row. |
| Footer, date, slide number | dropped (placeholders `ftr`, `dt`, `sldNum`, `hdr`), and slide-number fields anywhere. |
| Reading order | the title first, then recursive XY cuts on the shapes' boxes: split at the widest empty band across (rows) or down (columns); z-order breaks ties. Side-by-side boxes are read box by box. |

## Words, sentences, drawings and OCR'd tables

- **Emphasis on words only.** Each run is cut into words and neutral pieces (whitespace, punctuation); a word's own
  signs stay with it ("12.5%"). Neutral pieces take the emphasis both neighbours share (a bold-italic "—" between
  bold words is inside one bold span). Otherwise punctuation touching an emphasised word keeps the emphasis it was
  written with, unless a letter or digit touches it from the other side, where the marker could not close (or open):
  `**Note:**` and `_Why does it matter?_`, but `_Key idea_—a`. Brackets and
  math symbols never take emphasis. A heading emphasised on every word is emphasised as a whole (the writer
  drops it). Pieces that end up with the same style are one span again, so a quote mark keeps its neighbours and
  turns the right way (“x”, not ”x”).
- **Broken sentences** (`runsOn`): two paragraphs of one text box, or the two sides of a line break, are joined with a
  space when the first does not end a sentence (`. ! ? : ; …`) and shows it runs on: an unclosed "(", a last word in
  lower case that a sentence cannot end on (a, the, is, of, to, and…), or a next line starting with a lower-case word.
  Never into a line with its own bullet or number, a tab row or a URL; never after a one- or two-word label line;
  after a calculation (a line with "=") only for an open bracket or a word a sentence cannot end on. The padding
  spaces around a join are dropped, so a sentence broken over three lines is joined in full.
  Every join is listed in `report.joins`.
- **Drawings and their labels** (`findDiagrams`): lines, connectors and arrows that touch (within 20 pt), and groups
  holding a line or a picture, form a drawing; its area grows by 15 % (≥ 12 pt) for labels set just outside. Short
  text boxes that are not placeholders (≤ 8 words, ≤ 60 characters, not a full sentence) and small pictures (< 6 % of
  the slide) whose centre lies in that area, or that belong to its group, are its labels; so are short text boxes on
  top of a picture or chart. Output: the picture / chart (or `*[Figure]*` for a drawing of lines), then one line of
  the labels in reading order joined with " · ", ticks (bare numbers, percentages, single letters or symbols) left
  out and a repeated label said once. A chart drawn with "+" text boxes inside one group keeps that group, so the
  group's axis titles and notes are its labels even where they sit outside the points. Listed in `report.diagrams`.
- **Typed exponents** (on lines with "="): `(expr with + − × * /)` directly followed by one letter or one or two
  digits, then a space, punctuation or the line's end → `(expr)<sup>t</sup>` (`^t` in plain text), the space before ")"
  dropped. Listed in `report.exponents`.
- **OCR'd tables** need a mean word confidence ≥ 75 and ≤ 20 % garbage cells (mostly symbols or brackets, or mostly
  not words or numbers); otherwise `*[Table image]*`, or the picture itself with "Include images". Every OCR'd region's
  confidence and garbage share is in `report.read`.

## Pictures of text (D15)

Only pictures on the slide itself (never layout / master logos, never OLE previews), at least 8 % of the slide, 20 % of
its width and 12 % of its height, with ≤ 40 characters of slide text over them. Pixels come from the platform decoder
(crop applied, ≤ 2400 px); the PDF engine's classifier decides (`textLikeness` / `isPictureOfText`, and
`tableVerdict` + `pixelGridClean` for table screenshots). Off: nothing. Ask: `*[Figure: picture of text, not read]*` and a
one-click "Read N slides with OCR" (`pptx-ocr`, `{ ocr: 'always' }`). Always: the PDF engine's OCR (tesseract.js,
self-hosted, same assets and clean-up against the deck's own words); a table screenshot is rebuilt only from a clean grid
(D18 rule 2); the OCR'd blocks replace the picture only (real text never changes, tested).

## Tests

`npm test -w @univerter/engine-pptx`: Node (60 tests: every made-up deck against its exact expected file in each
variant, errors, invariants, your own decks in `fixtures/pptx/local/` when present) and a real module worker in Chrome (exact output, images,
OCR Ask / Always with the self-hosted OCR, errors, cancel, no foreign messages). Fixtures: `fixtures/pptx/public/`,
built by `fixtures/pptx/public/src/build.mjs` (hand-written PresentationML + fflate; synthetic WMF / EMF / OLE files).
`UPDATE_EXPECTED=1` rewrites the expected files (check them by eye). App e2e: `apps/web/tests/pptx.prod.spec.ts`, the
pptx routes in `converters.prod.spec.ts`, .pptx in the mixed batch.

## Equation recovery: what was chosen

- **a. Text from the WMF / EMF preview** (built): every OLE equation in a private set of lecture decks comes out as
  text this way. No new dependency.
- **b. MTEF from the `Equation Native` stream** (built, primary): our own compound-file reader
  (`cfb.ts`, regular and mini streams) and MTEF 3 / 5 reader (`mtef.ts`). On those decks all but one OLE equation read
  from MTEF; the exception uses an Equation Editor template we do not know and reads from its preview (clean).
- **c. Images**: our own SVG writer for the records equation previews use (above), no library. WMFJS / EMFJS (from
  rtf.js, MIT) were not needed and were not installed.

## Limits

- Vector-only EMF / WMF pictures (no bitmap, no text) stay `*[Figure]*`; a cropped JPEG is exported as a (larger) PNG.
- Equations read from MTEF lose the editor's italics (variables are plain letters), as OMML equations do.
- An Equation Editor template outside the list above makes the equation fall back to its preview (or the placeholder).
- Text inside pictures is read only with OCR, as in the PDF path; text in charts is not read.
