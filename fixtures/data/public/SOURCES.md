# Data fixtures

All files are **synthetic**, written for Univerter (no third-party content, nothing to license). Text files are
hand-written; binary ones come from `src/build.mjs` (`node fixtures/data/public/src/build.mjs`, uses SheetJS CE).
`expected/` holds exact outputs, checked by `packages/engines/data/src/data.test.ts` (regenerate only after reviewing a
deliberate behaviour change).

| File | What it tests |
|---|---|
| `people.csv` | Comma CSV with header; quoted comma, quoted `""` quotes, a quoted newline, leading-zero IDs (`00123`) in a column that also has `1001`, `1.50`, booleans, UTF-8 (São Paulo, 北京), an empty cell, a `+353…` phone number |
| `orders-semicolon-bom.csv` | UTF-8 BOM, `;` delimiter, CRLF, decimal commas (`3,50`) that must stay text, a quoted `;` |
| `people-utf16le.csv` / `-nobom.csv` | Tab-separated UTF-16LE with and without BOM (Excel "Unicode Text") |
| `legacy-windows1252.csv` | Windows-1252 bytes (René, Besançon, Zoë, Köln) |
| `catalog.json` | Nested objects/arrays, `null`, empty array, `&` in text, leading-zero SKU |
| `config.yaml` | Comments, quoted `"01234"`, anchors + merge key (`<<: *defaults`), block scalar |
| `library.xml` | Root + element attributes, repeated elements, CDATA with `<` and `&`, a comment, mixed attribute + text (`<title edition="2">`) |
| `workbook.xlsx` | Sheets People (text IDs `00123`, `yyyy-mm-dd` dates incl. 29 Feb, `yyyy-mm-dd hh:mm` datetimes, booleans, a formula `=D2*2`), Totals (`d mmm yyyy` dates, a blank row), Lookup (hidden) |
| `invalid.json` / `.yaml` / `.xml` | Syntax errors on lines 4 / 5 / 4 |
