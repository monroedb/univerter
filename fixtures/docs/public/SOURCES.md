# Documents fixtures

All files are **synthetic**, written for Univerter (no third-party content, nothing to license). `sample.md`,
`page.html` and `legacy-windows1252.html` are hand-written; the rest come from `src/build.mjs` (`badge.png`,
`report.docx`, via the `docx` dev dependency) and `src/build-pdf.mjs` (PDF error cases, via pdfmake's Node build).
PDF → image tests also use `fixtures/pdf/public/` (`table-and-lists.pdf`, 3-page `running-header-footer.pdf`).
`expected/` holds exact outputs checked by `packages/engines/docs/src/docs.test.ts` and the browser tests.

| File | What it tests |
|---|---|
| `sample.md` | Headings, bold/italic/strike, inline code, titled/internal/auto links, nested + ordered (start 3) + task lists, aligned table, fenced and plain code, block quote, rule, a PNG `data:` image, `<sub>/<sup>/<kbd>`, hostile raw HTML (`<script>`, `<img onerror>`, `javascript:` link), Greek/Cyrillic/Vietnamese/Czech text |
| `page.html` | A web page with nav/footer outside `<main>`, `<script>`/`<style>`/`<link>`/`<iframe>`/form, `onload`/`onclick`/`onerror`, a `javascript:` link, a remote image, a table with `|` in a cell, checkboxes, `language-js` code, `ol start=2` with a nested list, `hidden` text, `<del>`, `<br>` |
| `legacy-windows1252.html` | `<meta http-equiv … charset=windows-1252>` with é, ü, –, € bytes |
| `report.docx` | Heading 1–3, bold/italic/bold-italic, a hyperlink, nested bullets, a two-level numbered list, a 3×3 table (no marked header row), an inline PNG picture with alt text |
| `badge.png` | 48×24 PNG embedded in `report.docx` and (as base64) in `sample.md` |
| `encrypted.pdf` | One page, user password `secret` → `password-protected` |
| `truncated.pdf` | First 40% of `table-and-lists.pdf` → rendered partially or `corrupt-input` |
| `not-a-pdf.pdf` | Plain text named `.pdf` → `corrupt-input` |
| `huge-page.pdf` | One 200 × 200 in page (PDF maximum) → rendered scaled down under the 40 MP canvas cap |
