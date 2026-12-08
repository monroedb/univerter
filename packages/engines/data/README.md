# @univerter/engine-data

CSV ⇄ JSON ⇄ YAML ⇄ XML and XLSX → CSV/JSON (also XLSX → YAML/XML through the same values). Runs in a Web Worker.

| Input | How it is read |
|---|---|
| CSV/TSV | **Streamed**: `blob.stream()` → `TextDecoderStream` → PapaParse's chunked parser. Encoding: UTF-8 (BOM or not), UTF-16 LE/BE (BOM, or BOM-less detected from zero bytes), else Windows-1252. Delimiter auto-detected (`,` `;` tab `\|`). Quoted delimiters and newlines are handled. |
| JSON / YAML / XML | Parsed whole. Syntax errors → `corrupt-input` with "…syntax error on line N." and `detail: "Line N, column C: <parser message>"`. |
| XLSX | SheetJS CE, loaded only for Excel input. "First sheet" = first visible sheet; "All sheets" = one CSV per sheet (`book-Sheet1.csv`, …) or one JSON/YAML/XML object keyed by sheet name. |

**Typing.** CSV columns are typed **per column** in a first streaming pass: a column becomes numbers only if every
non-empty cell is a plain number with no leading zeros and no precision loss (so `00123`, `+44…`, 18-digit IDs and
`3,50` stay text in every row), booleans likewise (`true`/`false`, any case). Empty cells are `null` in typed columns
and `""` in text columns. XML text and attributes are typed per value with the same lossless rule. Excel cells keep
their own types; date-formatted cells become ISO strings (`2024-03-01`, or `2024-03-01T14:30:00` when the format
shows a time; time-only formats give `14:30:00`), computed from the serial number so the device time zone never
shifts them.

**XML mapping** (round-trips XML → JSON/YAML → XML): an element is a key, repeated siblings become an array,
attributes are keys prefixed `@` (`{"@id": "b1"}`), text beside attributes/children is `#text`, CDATA is merged into
text; comments, processing instructions and the declaration are dropped. Writing XML: a single-key object keeps its
key as the root element (so XML in = same root out), otherwise everything is wrapped in the *Root element* option;
arrays at the top become *Item element*s; nested arrays become `<value>`; invalid names are fixed (`first name` →
`first_name`, `1x` → `_1x`). Internal DTD entities expand with hard limits; external entities never load.

**To CSV** from JSON/YAML/XML: the record list is found by descending through single-key wrappers (`{"data": [...]}`,
`<root><item>…`), nested objects flatten to dot paths (`stock.eu`), arrays become compact JSON in one cell. Output is
RFC 4180 with CRLF line ends.

**Large files.** CSV → JSON/YAML/XML never holds the parsed table: rows are typed and written in batches into a
`BlobWriter` that folds text into Blobs every 4 MB (browsers keep Blob data outside the JS heap). Files ≤ 16 MB are
parsed once; larger ones twice (scan types, then write). Measured: 51 MB CSV → 120 MB JSON in 2.3 s in a Chrome
worker; 100 MB CSV peaks at ~100 MB JS heap in Node. YAML for CSV rows uses a fast flat-row writer (checked against
the YAML parser, 1.1- and 1.2-safe quoting).

Tests: `npm test -w @univerter/engine-data` (Node unit tests + `*.browser.test.ts` in a real worker, Chrome).
Fixtures: `fixtures/data/public/` (see its SOURCES.md); your own files in `fixtures/data/local/` are picked up.
