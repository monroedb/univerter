// Generates the synthetic public fixtures: <name>.html (source), <name>.pdf (headless Chrome) and
// <name>.expected.md (exact ground truth) from ONE content definition, so they cannot drift apart.
//
//   node fixtures/pdf/public/src/build.mjs [--no-pdf] [name ...]
//
// Needs Google Chrome (macOS path below, override with CHROME=...). Plain Node, no dependencies.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync, existsSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(HERE, '..');
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const args = process.argv.slice(2);
const noPdf = args.includes('--no-pdf');
const only = args.filter((a) => !a.startsWith('--'));

// ---------- inline mini-markup: **b** *i* [t](u) ^{sup} `code` [^1] ----------
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function inline(src, mode, opts = {}) {
  let s = esc(src);
  const html = mode === 'html';
  s = s.replace(/`([^`]+)`/g, (_, c) => (html ? `<code>${c}</code>` : `\`${c}\``));
  s = s.replace(/\*\*([^*]+)\*\*/g, (_, c) => (html ? `<strong>${c}</strong>` : `**${c}**`));
  s = s.replace(/(?<!\*)\*([^*]+)\*(?!\*)/g, (_, c) => (html ? `<em>${c}</em>` : `*${c}*`));
  s = s.replace(/\[\^(\d+)\]/g, (_, n) => (html ? `<sup class="fn">${n}</sup>` : `[^${n}]`));
  s = s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, t, u) => (html ? `<a href="${u}">${t}</a>` : `[${t}](${u})`));
  s = s.replace(/\^\{([^}]+)\}/g, (_, c) => `<sup>${c}</sup>`);
  if (html && opts.shy) s = softHyphenate(s);
  return s;
}
// insert soft hyphens (V-CV) into long plain words so real line-end hyphenation happens deterministically
function softHyphenate(htmlText) {
  return htmlText.replace(/(<[^>]+>)|([A-Za-z]{9,})/g, (m, tag, word) => {
    if (tag) return tag;
    let out = '';
    for (let i = 0; i < word.length; i++) {
      out += word[i];
      if (i >= 2 && i <= word.length - 4 && /[aeiou]/i.test(word[i]) && /[^aeiou]/i.test(word[i + 1] ?? 'a') && /[aeiou]/i.test(word[i + 2] ?? 'x')) out += '&shy;';
    }
    return out;
  });
}

// ---------- block renderers ----------
function renderBlocks(blocks, opts) {
  const html = [];
  const md = [];
  const fnDefs = [];
  for (const b of blocks) {
    switch (b.t) {
      case 'h1': case 'h2': case 'h3': {
        const n = Number(b.t[1]);
        html.push(`<${b.t}>${inline(b.x, 'html')}</${b.t}>`);
        md.push(`${'#'.repeat(n)} ${inline(b.x, 'md')}`);
        break;
      }
      case 'p':
        html.push(`<p>${inline(b.x, 'html', opts)}</p>`);
        md.push(b.md ?? inline(b.x, 'md'));
        break;
      case 'ul': case 'ol': {
        const li = (items, depth) =>
          `<${b.t}>` + items.map((it) => `<li>${inline(it[0], 'html')}${it[1] ? li(it[1], depth + 1) : ''}</li>`).join('') + `</${b.t}>`;
        html.push(li(b.items, 0));
        const lines = [];
        const walk = (items, depth) => items.forEach((it, i) => {
          const mark = b.t === 'ol' ? `${i + 1}.` : '-';
          lines.push(`${'   '.repeat(depth)}${mark} ${inline(it[0], 'md')}`);
          if (it[1]) walk(it[1], depth + 1);
        });
        walk(b.items, 0);
        md.push(lines.join('\n'));
        break;
      }
      case 'table': {
        html.push('<table><thead><tr>' + b.head.map((c) => `<th>${inline(c, 'html')}</th>`).join('') + '</tr></thead><tbody>' +
          b.rows.map((r) => '<tr>' + r.map((c) => `<td>${inline(c, 'html')}</td>`).join('') + '</tr>').join('') + '</tbody></table>');
        const row = (r) => `| ${r.map((c) => inline(c, 'md')).join(' | ')} |`;
        md.push([row(b.head), `|${b.head.map(() => '---').join('|')}|`, ...b.rows.map(row)].join('\n'));
        break;
      }
      case 'code':
        html.push(`<pre><code>${esc(b.x)}</code></pre>`);
        md.push('```' + (b.lang ?? '') + '\n' + b.x + '\n```');
        break;
      case 'footnotes':
        html.push('<div class="footnotes"><hr>' + b.items.map((t, i) => `<p><sup class="fn">${i + 1}</sup> ${inline(t, 'html')}</p>`).join('') + '</div>');
        b.items.forEach((t, i) => fnDefs.push(`[^${i + 1}]: ${inline(t, 'md')}`));
        break;
      case 'cols': {
        const inner = renderBlocks(b.blocks, opts);
        html.push(`<div class="cols">${inner.html}</div>`);
        md.push(inner.md);
        break;
      }
      case 'raw':
        html.push(b.html);
        if (b.md) md.push(b.md);
        break;
      default:
        throw new Error('unknown block ' + b.t);
    }
  }
  return { html: html.join('\n'), md: md.concat(fnDefs.length ? [fnDefs.join('\n\n')] : []).join('\n\n') };
}

const BASE_CSS = `
@page { size: Letter; margin: 0.9in; }
html { font-variant-ligatures: none; font-family: "Times New Roman", Times, serif; font-size: 11pt; line-height: 1.35; }
body { margin: 0; }
h1 { font: bold 22pt Helvetica, Arial, sans-serif; margin: 0 0 10pt; }
h2 { font: bold 14pt Helvetica, Arial, sans-serif; margin: 14pt 0 5pt; }
h3 { font: bold 12pt Helvetica, Arial, sans-serif; margin: 10pt 0 4pt; }
p { margin: 0 0 7pt; }
sup { font-size: 70%; line-height: 0; }
code, pre { font-family: "Courier New", Courier, monospace; font-size: 9.5pt; }
pre { background: #f3f3f3; padding: 6pt; margin: 6pt 0 8pt; white-space: pre; }
table { border-collapse: collapse; margin: 8pt 0 12pt; font-family: Helvetica, Arial, sans-serif; font-size: 10pt; }
th, td { border: 1px solid #444; padding: 4pt 9pt; text-align: left; }
th { background: #e8e8e8; }
a { color: #0645ad; }
`;

// ---------- fixture content ----------
const fixtures = {};

fixtures['two-columns'] = {
  css: `.cols { column-count: 2; column-gap: 0.4in; } .cols h2 { break-after: avoid; } .abs { font-style: italic; margin-bottom: 12pt; }`,
  blocks: [
    { t: 'h1', x: 'Rainfall Patterns in Coastal Regions' },
    { t: 'raw', html: '<p class="abs">This short survey compares monthly rainfall records from six coastal stations and discusses how seasonal cycles shape local water planning.</p>', md: '*This short survey compares monthly rainfall records from six coastal stations and discusses how seasonal cycles shape local water planning.*' },
    { t: 'cols', blocks: [
      { t: 'h2', x: '1. Introduction' },
      { t: 'p', x: 'Coastal communities depend on predictable rainfall to fill reservoirs, irrigate farmland and keep rivers flowing through the dry months. When the seasonal pattern shifts, even by a few weeks, planners must revise their schedules for water storage and release.' },
      { t: 'p', x: 'Earlier studies relied on a handful of gauges and short records. This survey instead gathers thirty years of monthly totals from six stations along a single coastline, giving a clearer view of how much the pattern varies from place to place.' },
      { t: 'h2', x: '2. Data and methods' },
      { t: 'p', x: 'Each station reports a monthly total in millimetres. Missing months were filled by interpolating between neighbouring stations, and any year with more than three missing months was discarded from the analysis.' },
      { t: 'p', x: 'We summarise every station with three numbers: the mean annual total, the wettest month and the length of the dry season, defined as the longest run of months below fifty millimetres.' },
      { t: 'h2', x: '3. Results' },
      { t: 'p', x: 'The northern stations receive most of their rain between November and February, while the southern stations are wettest in late summer. The difference is large enough that a single regional schedule would serve neither group well.' },
      { t: 'p', x: 'Dry seasons lengthened at four of the six stations over the study period. The increase is small, roughly one week per decade, yet it compounds with rising demand and leaves little margin during a poor year.' },
      { t: 'h2', x: '4. Discussion' },
      { t: 'p', x: 'These results argue for planning at the scale of the individual catchment. Shared infrastructure remains valuable, but release rules should follow local seasonal cycles rather than a coast-wide average.' },
      { t: 'p', x: 'Further work should extend the record inland and test whether the same shift appears in river flow, which responds to rainfall with a delay that varies by catchment.' },
    ] },
  ],
};

fixtures['hyphenation'] = {
  css: `body { width: 2.9in; hyphens: auto; font-size: 12pt; }`,
  blocks: [
    { t: 'h1', x: 'Hyphenated Text' },
    { t: 'p', x: 'Considerable experimentation demonstrated that international organizations frequently misunderstand administrative requirements, particularly whenever documentation arrives incomplete. Representatives subsequently recommended comprehensive improvements to communication.' },
    { t: 'p', x: 'The well-known problem of extraordinarily narrow columns is that typesetting software must divide unfamiliar vocabulary wherever necessary, producing characteristic hyphenation at line endings throughout the paragraph.' },
    { t: 'p', x: 'Neighbouring departments independently established responsibilities, responsibilities notwithstanding, and unquestionably appreciated straightforward explanations of governmental procedures.' },
  ],
};

fixtures['running-header-footer'] = {
  css: `@page { margin: 1in 0.9in; @top-left { content: "Univerter Quarterly Review"; font: 9pt Helvetica; color: #555; } @top-right { content: "CONFIDENTIAL DRAFT"; font: 9pt Helvetica; color: #555; } @bottom-center { content: "Page " counter(page) " of " counter(pages); font: 9pt Helvetica; color: #555; } }
  h2 { break-after: avoid; } .pb { break-before: page; }`,
  blocks: [
    { t: 'h1', x: 'Quarterly Operations Summary' },
    { t: 'p', x: 'This summary reviews staffing, delivery times and customer feedback for the quarter. Figures are drawn from the operations dashboard and have been rounded to the nearest whole number.' },
    { t: 'h2', x: 'Staffing' },
    { t: 'p', x: 'Headcount grew from forty-two to forty-eight during the quarter. Most new hires joined the support team, which now covers all time zones between Monday morning and Friday evening.' },
    { t: 'p', x: 'Turnover remained low. Two engineers left for other opportunities, and both roles have been filled by internal transfers, so no onboarding backlog is expected.' },
    { t: 'raw', html: '<div class="pb"></div>', md: '' },
    { t: 'h2', x: 'Delivery' },
    { t: 'p', x: 'Median delivery time fell from nine days to seven days after the new warehouse opened. The slowest ten percent of orders still take more than two weeks, and most of those cross a border.' },
    { t: 'p', x: 'Next quarter the team will pilot regional carriers for the three slowest routes and report whether the pilot closes the gap.' },
    { t: 'raw', html: '<div class="pb"></div>', md: '' },
    { t: 'h2', x: 'Customer feedback' },
    { t: 'p', x: 'Satisfaction scores rose in every region. Customers most often praised the clearer tracking page and the faster replies from support, while complaints focused on packaging and returns.' },
    { t: 'p', x: 'The returns process will be redesigned next quarter. A first prototype is ready and will be tested with a small group of customers before any wider release.' },
  ],
};

fixtures['footnotes'] = {
  css: `body { position: relative; height: 9.1in; } .footnotes { position: absolute; bottom: 0; left: 0; right: 0; font-size: 8.5pt; line-height: 1.25; } .footnotes hr { width: 40%; margin: 0 auto 4pt 0; border: 0; border-top: 0.5pt solid #000; } .footnotes p { margin: 0 0 2pt; } sup.fn { font-size: 70%; }`,
  blocks: [
    { t: 'h1', x: 'A Note on Measurement' },
    { t: 'p', x: 'Most disagreements about reported figures begin with a disagreement about definitions.[^1] A figure that counts every request is not comparable to one that counts only completed requests, and neither says much about quality.' },
    { t: 'p', x: 'Averages deserve particular care. The mean of a skewed distribution is pulled towards its tail,[^2] so a handful of extreme values can move it further than a thousand ordinary ones.' },
    { t: 'p', x: 'Where possible, report a median alongside the mean and state the sample size.[^3] Readers can then judge for themselves how much weight a number deserves.' },
    { t: 'footnotes', items: [
      'A definition should be written down before any data is collected, not reconstructed afterwards.',
      'The median is the usual remedy, since it ignores how far the extreme values lie from the centre.',
      'Small samples need a wider margin of error than most readers expect.',
    ] },
  ],
};

fixtures['code-blocks'] = {
  css: ``,
  blocks: [
    { t: 'h1', x: 'Using the Report Script' },
    { t: 'p', x: 'The script reads a CSV file and prints a summary. Run it with `python report.py data.csv` and redirect the output if you want to keep it.' },
    { t: 'h2', x: 'The script' },
    { t: 'code', lang: 'python', x: 'import csv\nimport sys\n\ndef total(path):\n    with open(path) as f:\n        rows = csv.DictReader(f)\n        return sum(float(r["amount"]) for r in rows)\n\nif __name__ == "__main__":\n    print("Total:", total(sys.argv[1]))' },
    { t: 'h2', x: 'Installing' },
    { t: 'p', x: 'Create a virtual environment first, then install the dependencies:' },
    { t: 'code', lang: 'bash', x: 'python -m venv .venv\nsource .venv/bin/activate\npip install -r requirements.txt' },
    { t: 'p', x: 'If the install fails, check that your Python version is 3.9 or newer.' },
  ],
};

fixtures['table-and-lists'] = {
  css: ``,
  blocks: [
    { t: 'h1', x: 'Project Checklist' },
    { t: 'p', x: 'The table summarises the three workstreams; the lists below set out the tasks and the order in which they run.' },
    { t: 'table', head: ['Workstream', 'Owner', 'Status', 'Due'], rows: [
      ['Design', 'Maria', 'Done', 'March 3'],
      ['Build', 'Jonas', 'In progress', 'April 18'],
      ['Launch', 'Priya', 'Not started', 'May 30'],
    ] },
    { t: 'h2', x: 'Tasks' },
    { t: 'ul', items: [
      ['Design review', [['Collect feedback'], ['Update the mockups', [['Desktop layout'], ['Mobile layout']]]]],
      ['Build the first version', [['Set up the repository'], ['Write the converter']]],
      ['Prepare the launch'],
    ] },
    { t: 'h2', x: 'Order of work' },
    { t: 'ol', items: [
      ['Agree the scope'],
      ['Draft the plan', [['List the risks'], ['Assign owners']]],
      ['Start building'],
      ['Review progress every week'],
    ] },
  ],
};

fixtures['inline-styles'] = {
  css: ``,
  blocks: [
    { t: 'h1', x: 'Formatting and Formulas' },
    { t: 'p', x: 'Plain text can carry **bold emphasis**, *italic emphasis* and a link to the [project site](https://example.org/univerter) without changing the paragraph around it.' },
    { t: 'p', x: 'Compound growth turns 1000 into FV = 1000(1.04)^{2} = 1081.60 after two years, and the same idea gives the area A = πr^{2} of a circle.' },
    { t: 'p', x: 'Ordinal numbers such as the 2^{nd} and 3^{rd} year are common in planning notes, as are powers of ten like 10^{6}.' },
    { t: 'h2', x: 'Mixed styles' },
    { t: 'p', x: 'A sentence may contain **bold words**, *italic words* and `inline code` together, followed by a [second link](https://example.org/docs) at the end.' },
  ],
};

// Positioned columns: the RIGHT column comes first in the DOM (so first in the PDF content stream), the left one
// second; both are absolutely positioned. A reader that trusts content-stream order reads the columns backwards.
{
  const left = [
    { t: 'h2', x: 'Morning shift' },
    { t: 'p', x: 'The bakery opens at six. The first hour is spent lighting the ovens, weighing flour for the day and shaping the loaves that were left to rise overnight in the cool room.' },
    { t: 'p', x: 'By seven the bread racks are full and the first customers arrive. Most of them buy the same thing every day, so the counter staff prepare their orders before they reach the till.' },
  ];
  const right = [
    { t: 'h2', x: 'Afternoon shift' },
    { t: 'p', x: 'After lunch the ovens are turned down and the pastry team takes over. Tarts, biscuits and the weekend cakes are baked in small batches so that nothing sits on the shelf for long.' },
    { t: 'p', x: 'The last hour is for cleaning. Every tray is scrubbed, the floor is mopped and tomorrow\'s dough is mixed and covered before the lights go out at five.' },
  ];
  const col = (blocks) => renderBlocks(blocks, {});
  const L = col(left);
  const R = col(right);
  fixtures['two-columns-positioned'] = {
    css: `.board { position: relative; height: 4.2in; } .board .col { position: absolute; top: 0; width: 3.05in; } .board .l { left: 0; } .board .r { left: 3.65in; } .board h2 { margin-top: 0; }`,
    blocks: [
      { t: 'h1', x: 'A Day at the Corner Bakery' },
      { t: 'p', x: 'Two shifts share the kitchen. This note describes what each one does, starting with the morning team and ending with the afternoon team.' },
      { t: 'raw', html: `<div class="board"><div class="col r">${R.html}</div><div class="col l">${L.html}</div></div>`, md: `${L.md}\n\n${R.md}` },
      { t: 'p', x: 'Both shifts keep a shared notebook by the door, where problems with the ovens or missing ingredients are written down for the next team.' },
    ],
  };
}


// ---------- language-aware spacing (D17): French keeps the space before ? ! : ; ----------
// French document (lang="fr", so the PDF declares /Lang fr): regular spaces (U+0020) in one paragraph, no-break
// spaces (U+00A0) and narrow no-break spaces (U+202F) in another; both are kept. One English paragraph inside it
// has stray spaces before punctuation and is tidied.
const NB = ' ';
const NNB = ' ';
fixtures['french-typography'] = {
  lang: 'fr',
  css: ``,
  blocks: [
    { t: 'h1', x: 'Notes de la réunion' },
    { t: 'p', x: 'Pourquoi changer de méthode ? Parce que l’ancienne ne suffit plus : les délais s’allongent ; les coûts aussi !' },
    { t: 'p', x: `Voici la question du jour${NB}? La réponse est simple${NB}: nous allons tester la nouvelle méthode${NNB}; puis nous déciderons ensemble${NNB}!` },
    { t: 'h2', x: 'Résumé en anglais' },
    { t: 'p', x: 'Is the new method ready for the team ? The answer is simple : the tests are running ; the report will follow !', md: 'Is the new method ready for the team? The answer is simple: the tests are running; the report will follow!' },
    { t: 'p', x: `Nous avons aussi parlé du budget pour l’année prochaine${NB}: il reste stable.` },
  ],
};
// English document with no language declared: the French paragraph is found by the heuristic and keeps its spaces;
// an English paragraph with a French loanword and a place name ("café", "Montréal") is still tidied.
fixtures['english-with-french'] = {
  lang: null,
  css: ``,
  blocks: [
    { t: 'h1', x: 'Notes from the Visit' },
    { t: 'p', x: 'Is the schedule ready for the visit ? We think so : the rooms are booked ; the agenda is done !', md: 'Is the schedule ready for the visit? We think so: the rooms are booked; the agenda is done!' },
    { t: 'p', x: 'The host wrote back in French and we kept the message as it was:' },
    { t: 'p', x: '« Est-ce que la salle est prête pour la visite ? Oui : nous avons tout vérifié ; le café sera servi dans le hall ! »' },
    { t: 'p', x: 'Did the team find the café in Montréal that the host suggested ? Yes : it was close to the hotel !', md: 'Did the team find the café in Montréal that the host suggested? Yes: it was close to the hotel!' },
  ],
};

// ---------- slide deck with a picture of text and a chart (OCR, D15) ----------
// Landscape slides. Slide 2's body is a screenshot of text (a picture-of-text slide: OCR reads it); slide 3 has a
// real subtitle (D14 `###`), real body text and a bar chart picture (never OCR'd). `expected.md` is the OCR output.
const SLIDE_CSS = `@page { size: 10in 5.625in; margin: 0; } html { font-family: Helvetica, Arial, sans-serif; } body { margin: 0; }
.slide { width: 10in; height: 5.6in; box-sizing: border-box; padding: 0.45in 0.6in; break-after: page; position: relative; overflow: hidden; }
.slide h1 { font: bold 40pt Helvetica, Arial, sans-serif; margin: 1.4in 0 0.2in; }
.slide h2 { font: bold 30pt Helvetica, Arial, sans-serif; margin: 0 0 0.12in; }
.slide .sub { font: 22pt Helvetica, Arial, sans-serif; color: #333; margin: 0 0 0.15in; }
.slide p { font-size: 16pt; margin: 0 0 0.12in; }
.slide img { display: block; } .slide:last-child { break-after: auto; }`;
const TEXT_PICTURE_HTML = `<div style="width:800px;height:340px;box-sizing:border-box;padding:24px 30px;background:#fff;font-family:Helvetica,Arial,sans-serif;font-size:24px;line-height:1.45;word-spacing:2px;color:#111">
<p style="margin:0 0 14px">Bond value = present value of coupons + present value of face value</p>
<p style="margin:0 0 4px">• Coupons are paid every year</p>
<p style="margin:0 0 14px">• The face value is repaid at maturity</p>
<p style="margin:0">Higher market rates mean lower bond prices.</p>
</div>`;
const CHART_HTML = (() => {
  const vals = [[2019, 104], [2020, 101], [2021, 99], [2022, 93], [2023, 90]];
  const bars = vals.map(([y, v], i) => `<div style="position:absolute;left:${70 + i * 120}px;bottom:40px;width:70px;height:${(v - 80) * 9}px;background:#2f6fb3"></div><div style="position:absolute;left:${70 + i * 120}px;bottom:12px;width:70px;text-align:center;font:16px Helvetica">${y}</div>`).join('');
  return `<div style="position:relative;width:680px;height:260px;background:#fff;font-family:Helvetica,Arial,sans-serif">
<div style="position:absolute;left:50px;top:10px;bottom:40px;border-left:2px solid #444"></div><div style="position:absolute;left:50px;right:10px;bottom:40px;border-top:2px solid #444"></div>${bars}</div>`;
})();
const SLIDES_MD = `# Bond Pricing Basics

Week 3 review

## How a bond is priced

Bond value = present value of coupons + present value of face value

- Coupons are paid every year
- The face value is repaid at maturity

Higher market rates mean lower bond prices.

## Prices over time

### Five-year bond, 2019 to 2023

The price falls when market rates rise.

*[Figure]*
`;

// ---------- slide deck with a table screenshot (iteration 4, D18) ----------
// Slide 2's body is a screenshot of a table with ruled cells and a note under it: OCR ("always") rebuilds it as a
// Markdown table from the word boxes, and the note stays a paragraph.
const TABLE_ROWS = [['Bond', 'Coupon', 'Maturity', 'Price'], ['A', '4.5%', '2027', '$1,020'], ['B', '3.0%', '2030', '$955'], ['C', '5.25%', '2035', '$1,110'], ['D', '2.75%', '2029', '$940']];
const TABLE_PICTURE_HTML = `<div style="width:760px;height:340px;box-sizing:border-box;padding:20px 30px;background:#fff;font-family:Helvetica,Arial,sans-serif;font-size:24px;color:#111">
<table style="border-collapse:collapse;width:100%">${TABLE_ROWS.map((r, i) => `<tr>${r.map((c) => `<${i ? 'td' : 'th'} style="border:2px solid #333;padding:6px 14px;text-align:${i ? 'right' : 'center'}">${esc(c)}</${i ? 'td' : 'th'}>`).join('')}</tr>`).join('')}</table>
<p style="margin:18px 0 0">Prices per $1,000 of face value.</p>
</div>`;
const TABLE_SLIDES_MD = `# Comparing Bonds

Week 4 review

## Four bonds side by side

${['| ' + TABLE_ROWS[0].join(' | ') + ' |', '|' + ' --- |'.repeat(4), ...TABLE_ROWS.slice(1).map((r) => '| ' + r.join(' | ') + ' |')].join('\n')}

Prices per $1,000 of face value.
`;

// ---------- iteration 4.1 (D18 rules): OCR only fills pictures; a table picture without a clean grid stays a picture ----------
// table-dense: a ruled table picture whose cells wrap onto several lines (no clean grid): with table OCR on, the slide
// must come out exactly as with it off. ocr-overlap: a slide title whose box overlaps the top of a table picture, and
// a real-text label on top of a picture of text: OCR fills the pictures and never changes the real text.
const DENSE_ROWS = [
  ['Option', 'What it means for the firm', 'Main risk to watch'],
  ['Lease', 'The firm pays a fixed amount every month and never owns the equipment at the end of the term', 'Payments continue even when the equipment is idle for long periods'],
  ['Loan', 'The firm borrows the full price from a bank and repays it with interest over five years', 'Interest rates may rise before the loan is fixed and signed'],
  ['Cash', 'The firm pays the full price today from its own savings and keeps the equipment', 'Less cash is left for other projects or for an emergency'],
];
const DENSE_PICTURE_HTML = `<div style="width:760px;height:360px;box-sizing:border-box;padding:14px 20px;background:#fff;font-family:Helvetica,Arial,sans-serif;font-size:19px;line-height:1.2;color:#111">
<table style="border-collapse:collapse;width:100%;border-top:2px solid #333;border-bottom:2px solid #333">${DENSE_ROWS.map((r, i) => `<tr>${r.map((c, k) => `<${i ? 'td' : 'th'} style="padding:4px 8px;vertical-align:top;text-align:left;${i === 0 ? 'border-bottom:2px solid #333;' : ''}${k ? 'border-left:2px solid #333;' : ''}width:${k ? 44 : 12}%">${esc(c)}</${i ? 'td' : 'th'}>`).join('')}</tr>`).join('')}</table>
</div>`;
const DENSE_MD = `# Paying for Equipment

Three ways to fund a machine

## Lease, loan or cash

*[Figure]*
`;
const OVERLAP_MD = `# Comparing Bonds Again

Week 5 review

## Four bonds side by side this week

${['| ' + TABLE_ROWS[0].join(' | ') + ' |', '|' + ' --- |'.repeat(4), ...TABLE_ROWS.slice(1).map((r) => '| ' + r.join(' | ') + ' |')].join('\n')}

Prices per $1,000 of face value.

## How a bond is priced

Bond value = present value of coupons + present value of face value

- Coupons are paid every year
- The face value is repaid at maturity

Higher market rates mean lower bond prices.

Draft copy
`;

// ---------- iteration 4.1: side-by-side blocks (comparison boxes, diagram labels) and a real table beside text ----------
// Same slides twice: `side-by-side` (tagged, as Chrome writes it) and `side-by-side-untagged` (the struct tree key is
// blanked in place, so only geometry is left). Both must read box by box, label by label, and keep the table a table.
const SBS_CSS = `.boxes { display: flex; gap: 0.6in; padding: 0 0.4in; } .box { flex: 1; border: 2px solid #2f6fb3; border-radius: 8px; padding: 0.12in 0.18in; }
.box h3 { font: bold 22pt Helvetica, Arial, sans-serif; margin: 0 0 0.08in; } .box p { font-size: 22pt; line-height: 1.2; margin: 0; }
.labels { display: flex; gap: 0.6in; margin-top: 0.6in; } .label { flex: 1; border: 2px solid #444; border-radius: 6px; padding: 0.15in; text-align: center; font-size: 20pt; line-height: 1.2; }
.side { display: flex; gap: 0.5in; align-items: flex-start; } .side table { border-collapse: collapse; font-size: 15pt; } .side td, .side th { border: 1.5px solid #333; padding: 4px 10px; }
.side p { font-size: 15pt; line-height: 1.3; margin: 0; flex: 1; }`;
const SBS_BODY = `<div class="slide"><h1>Choosing a Strategy</h1><p class="sub">Week 6 review</p></div>
<div class="slide"><h2>Lease or buy the equipment</h2><div class="boxes"><div class="box"><h3>Leasing</h3><p>The firm pays a fixed amount every month and gives the machine back at the end.</p></div><div class="box"><h3>Buying</h3><p>The firm pays the full price at the start and can sell the machine later.</p></div></div></div>
<div class="slide"><h2>Sources of advantage</h2><div class="labels"><div class="label">Shared<br>platforms</div><div class="label">Brand<br>loyalty</div><div class="label">Hard to<br>copy</div></div></div>
<div class="slide"><h2>Rates by region</h2><div class="side"><table><tr><th>Region</th><th>Rate</th></tr><tr><td>North</td><td>4.5%</td></tr><tr><td>South</td><td>3.0%</td></tr><tr><td>West</td><td>5.25%</td></tr></table><p>Rates are highest in the West, where demand grew fastest over the last two years.</p></div></div>`;
const SBS_MD = `# Choosing a Strategy

Week 6 review

## Lease or buy the equipment

**Leasing**

The firm pays a fixed amount every month and gives the machine back at the end.

**Buying**

The firm pays the full price at the start and can sell the machine later.

## Sources of advantage

Shared platforms

Brand loyalty

Hard to copy

## Rates by region

| **Region** | **Rate** |
| --- | --- |
| North | 4.5% |
| South | 3.0% |
| West | 5.25% |

Rates are highest in the West, where demand grew fastest over the last two years.
`;

// ---------- iteration 4.1: image credit lines follow "Include images" ----------
// Each photo slide has a credit line under the picture; the last slides hold lines that are NOT credits (citations, a
// label with other words, a video link) and a credit on a slide with no picture. expected.md is the images-off output
// (credits left out); the images-on output is checked exactly in iteration41.node.test.ts.
const PHOTO_HTML = (hue) => `<div style="width:600px;height:300px;background:linear-gradient(135deg,hsl(${hue},70%,35%),hsl(${hue + 60},80%,70%),hsl(${hue + 140},60%,45%))"></div>`;
const a = (u, t = u) => `<a href="${u}">${t}</a>`;
const CREDIT_SLIDES = (p) => `<div class="slide"><h1>Field Trip Photos</h1><p class="sub">Week 7 review</p></div>
<div class="slide"><h2>The plant at night</h2><img src="${p.p1}" style="width:5in;height:2.5in"><p style="font-size:11pt">Image: ${a('https://example.com/about')}</p></div>
<div class="slide"><h2>Three views of the site</h2><img src="${p.p2}" style="width:4.4in;height:2.2in;margin-left:0.8in"><p style="font-size:11pt;width:4in">Images: ${a('https://photos.example.org/site/north-gate')}, ${a('https://photos.example.org/site/loading-dock')}, ${a('https://photos.example.org/site/roof')}</p></div>
<div class="slide"><h2>The control room</h2><img src="${p.p3}" style="width:5.6in;height:2.8in;margin-left:0.3in"><p style="font-size:11pt">Photo credit: ${a('https://example.com/jane', 'Jane Doe')}</p></div>
<div class="slide"><h2>La salle des machines</h2><img src="${p.p4}" style="width:4in;height:2in;margin-left:1.6in"><p style="font-size:11pt">Crédit photo : ${a('https://exemple.fr/photo')}</p></div>
<div class="slide"><h2>Where the numbers come from</h2><p>Source: Statistics Canada, 2023</p><p>Source: Bank of Canada (${a('https://www.bankofcanada.ca')})</p><p>Image of the plant: ${a('https://example.com/plant')}</p><p>${a('https://www.youtube.com/watch?v=abc123')}</p></div>
<div class="slide"><h2>Next steps</h2><p>Visit the plant again in the spring.</p><p style="font-size:11pt">Image: ${a('https://example.com/spring')}</p></div>`;
const CREDIT_MD = `# Field Trip Photos

Week 7 review

## The plant at night

*[Figure]*

## Three views of the site

*[Figure]*

## The control room

*[Figure]*

## La salle des machines

*[Figure]*

## Where the numbers come from

Source: Statistics Canada, 2023

Source: Bank of Canada ([https://www.bankofcanada.ca](https://www.bankofcanada.ca/))

Image of the plant: [https://example.com/plant](https://example.com/plant)

[https://www.youtube.com/watch?v=abc123](https://www.youtube.com/watch?v=abc123)

## Next steps

Visit the plant again in the spring.
`;

// ---------- iteration 4.2: a family of comparison slides (running text in boxes) and of real tables ----------
// `comparison-slides`: boxes side by side in many layouts; each box must read top to bottom as its own block, columns
// left to right. `table-shapes`: data laid out in columns that must stay tables. Both are also built untagged.
const CMP_CSS = `.row { display: flex; gap: 0.45in; align-items: flex-start; } .row > div { flex: 1; }
.bx { border: 2px solid #2f6fb3; border-radius: 8px; padding: 0.1in 0.16in; font-size: 20pt; line-height: 1.2; }
.bx b, .ttl, .plain b { display: block; font: bold 21pt Helvetica, Arial, sans-serif; margin-bottom: 0.06in; }
.bx ul { margin: 0; padding-left: 0.3in; } .bx li { margin: 0 0 0.04in; }
.plain { font-size: 20pt; line-height: 1.2; }`;
const box = (title, body, style = '') => `<div class="bx" style="${style}">${title ? `<b>${title}</b>` : ''}${body}</div>`;
const CMP_SLIDES = [
  ['Two boxes with titles inside', `<div class="row">${box('Internal growth', 'The firm builds new plants and hires its own staff, which takes longer but keeps full control of quality, costs and the culture of the business.')}${box('Acquisition', 'The firm buys a rival and gains its customers at once.')}</div>`,
    `**Internal growth**\n\nThe firm builds new plants and hires its own staff, which takes longer but keeps full control of quality, costs and the culture of the business.\n\n**Acquisition**\n\nThe firm buys a rival and gains its customers at once.`],
  ['Three boxes at different heights', `<div class="row">${box('', 'Prices fall when supply grows faster than demand.')}${box('', 'Wages rise slowly because contracts are signed for several years at a time.', 'margin-top:0.5in')}${box('', 'Rates follow inflation with a delay of about a year.', 'margin-top:1in')}</div>`,
    `Prices fall when supply grows faster than demand.\n\nWages rise slowly because contracts are signed for several years at a time.\n\nRates follow inflation with a delay of about a year.`],
  ['Titles above the boxes', `<div class="row"><div><span class="ttl">Strengths</span>${box('', 'A loyal customer base and a brand that people trust when they shop online.')}</div><div><span class="ttl">Weaknesses</span>${box('', 'High fixed costs and a slow supply chain.')}</div></div>`,
    `**Strengths**\n\nA loyal customer base and a brand that people trust when they shop online.\n\n**Weaknesses**\n\nHigh fixed costs and a slow supply chain.`],
  ['One title row over two columns', `<div class="row"><div class="plain"><b>Short term</b>The firm cuts prices to win back customers and clears old stock before the new season begins.</div><div class="plain"><b>Long term</b>The firm invests in new products and trains its sales staff.</div></div>`,
    `**Short term**\n\nThe firm cuts prices to win back customers and clears old stock before the new season begins.\n\n**Long term**\n\nThe firm invests in new products and trains its sales staff.`],
  ['Bullets inside the boxes', `<div class="row">${box('Benefits', '<ul><li>Lower costs per unit</li><li>More bargaining power with the suppliers of raw materials</li><li>A wider range of products</li></ul>')}${box('Risks', '<ul><li>Over-reliance on one market</li><li>Integration takes years and distracts managers</li></ul>')}</div>`,
    `**Benefits**\n\n- Lower costs per unit\n- More bargaining power with the suppliers of raw materials\n- A wider range of products\n\n**Risks**\n\n- Over-reliance on one market\n- Integration takes years and distracts managers`],
  ['Boxes of different widths', `<div class="row">${box('Lease', 'Fixed payments every month and no resale value at the end of the term.', 'flex:0 0 2.6in')}${box('Buy', 'A large payment at the start, then the firm owns the machine and can sell it whenever it is no longer needed for production.', 'flex:1')}</div>`,
    `**Lease**\n\nFixed payments every month and no resale value at the end of the term.\n\n**Buy**\n\nA large payment at the start, then the firm owns the machine and can sell it whenever it is no longer needed for production.`],
  ['Two columns close together', `<div class="row" style="gap:0.3in"><div class="plain">Over-reliance on existing suppliers makes the firm slow to react when prices change.</div><div class="plain">The structure and routines of the firm favour small steps over bold moves.</div></div>`,
    `Over-reliance on existing suppliers makes the firm slow to react when prices change.\n\nThe structure and routines of the firm favour small steps over bold moves.`],
  ['A very narrow gap', `<div class="row" style="gap:0.12in"><div class="plain">Firms that grow by buying rivals often pay too much for the shares they buy.</div><div class="plain">Firms that grow on their own take longer but keep their culture intact.</div></div>`,
    `Firms that grow by buying rivals often pay too much for the shares they buy.\n\nFirms that grow on their own take longer but keep their culture intact.`],
  ['Names at the line breaks', `<div class="row">${box('Canada', 'Interest rates are set by the Bank of Canada eight times a year in Ottawa.')}${box('United States', 'Interest rates are set by the Federal Reserve Board in Washington.')}</div>`,
    `**Canada**\n\nInterest rates are set by the Bank of Canada eight times a year in Ottawa.\n\n**United States**\n\nInterest rates are set by the Federal Reserve Board in Washington.`],
  ['Three boxes with bullets', `<div class="row">${box('People', '<ul><li>Hire for skills</li><li>Train new staff</li></ul>')}${box('Process', '<ul><li>Map each step of the order</li><li>Remove waste</li></ul>')}${box('Tools', '<ul><li>One shared system</li></ul>')}</div>`,
    `**People**\n\n- Hire for skills\n- Train new staff\n\n**Process**\n\n- Map each step of the order\n- Remove waste\n\n**Tools**\n\n- One shared system`],
  ['Many short lines', `<div class="row" style="gap:0.8in;padding:0 0.6in">${box('Pros', 'Cheap to start and easy to stop at any time, with no long contract to sign.', 'font-size:18pt')}${box('Cons', 'Costs more over time.', 'font-size:18pt')}</div>`,
    `**Pros**\n\nCheap to start and easy to stop at any time, with no long contract to sign.\n\n**Cons**\n\nCosts more over time.`]
];
const CMP_BODY = `<div class="slide"><h1>Comparing Options</h1><p class="sub">Week 8 review</p></div>\n` + CMP_SLIDES.map(([t, h]) => `<div class="slide"><h2>${t}</h2>${h}</div>`).join('\n');
const CMP_MD = `# Comparing Options\n\nWeek 8 review\n\n` + CMP_SLIDES.map(([t, , md]) => `## ${t}\n\n${md}\n`).join('\n');

const TS_CSS = `table { border-collapse: collapse; font-size: 20pt; } td, th { padding: 4px 16px; text-align: left; vertical-align: top; }
.ruled td, .ruled th { border: 1.5px solid #333; } .num td:not(:first-child), .num th:not(:first-child) { text-align: right; }`;
const tbl = (rows, cls = '', head = true) => `<table class="${cls}">${rows.map((r, i) => `<tr>${r.map((c) => (i === 0 && head ? `<th>${c}</th>` : `<td>${c}</td>`)).join('')}</tr>`).join('')}</table>`;
const TS_SLIDES = [
  ['A ruled table', tbl([['Region', 'Rate', 'Change'], ['North', '4.5%', '+0.2'], ['South', '3.0%', '-0.1'], ['West', '5.25%', '+0.4']], 'ruled num')],
  ['An unruled table of numbers', tbl([['Year', 'Sales', 'Growth'], ['2021', '120', '4%'], ['2022', '131', '9%'], ['2023', '128', '-2%'], ['2024', '140', '9%']], 'num')],
  ['Key and value', tbl([['Coupon', '5%'], ['Maturity', '10 years'], ['Rating', 'AA'], ['Issuer', 'Province of Quebec']], '', false)],
  ['A table with one wrapped cell', tbl([['Crop', 'Spoilage'], ['Early spring lettuce beds', '2.815%'], ['Late-season heirloom tomatoes grown in raised beds', '8.416%'], ['Herb garden', '14.237%']], '', true).replace('<table class="">', '<table class="" style="width:7in">')]
];
const TS_BODY = `<div class="slide"><h1>Tables in Slides</h1><p class="sub">Week 9 review</p></div>\n` + TS_SLIDES.map(([t, h]) => `<div class="slide"><h2>${t}</h2>${h}</div>`).join('\n');

// ---------- iteration 4.3 (D22 A): pages with no text layer ----------
// A deck whose slides carry the same footer logo (a template image): a real title slide, a whole slide pasted in as one
// picture (title, bullets, a small table), a photo-only slide, a blank slide, a real text slide. And a document whose
// second page is a scanned text page, with the same footer logo on every page.
const LOGO_HTML = `<div style="width:300px;height:110px;background:#1d4f91;color:#fff;font:bold 54px Helvetica,Arial,sans-serif;display:flex;align-items:center;justify-content:center;border-radius:10px">UNIV</div>`;
const PASTED_SLIDE_HTML = `<div style="width:960px;height:540px;box-sizing:border-box;padding:36px 56px;background:#fff;font-family:Helvetica,Arial,sans-serif;color:#111">
<div style="font:bold 44px Helvetica,Arial,sans-serif;margin:0 0 22px">Quarterly results</div>
<div style="font-size:28px;line-height:1.45">• Revenue grew in every region<br>• Costs fell after the new contract<br>• The outlook for next year is stable</div>
<table style="border-collapse:collapse;font-size:26px;margin-top:26px">${[['Region', 'Q1', 'Q2'], ['North', '120', '135'], ['South', '98', '104']].map((r, i) => `<tr>${r.map((c) => `<td style="border:2px solid #333;padding:6px 22px;${i ? '' : 'font-weight:bold'}">${c}</td>`).join('')}</tr>`).join('')}</table></div>`;
const PASTED_BAND_HTML = `<div style="width:960px;height:540px;box-sizing:border-box;background:#fff;font-family:Helvetica,Arial,sans-serif;color:#111">
<div style="background:#1d4f91;color:#fff;font:bold 42px Helvetica,Arial,sans-serif;padding:26px 56px">Staffing plan</div>
<div style="padding:24px 56px;font-size:27px;line-height:1.45">• Two analysts join in March<br>• One manager moves to the Montreal office</div>
<table style="border-collapse:collapse;font-size:25px;margin:12px 56px">${[['Team', 'Now', 'Target', 'Change'], ['Sales', '12', '14', '+2'], ['Finance', '6', '7', '+1'], ['Support', '9', '9', '0']].map((r, i) => `<tr>${r.map((c) => `<td style="border:2px solid #333;padding:5px 20px;${i ? '' : 'font-weight:bold;background:#e8eef7'}">${c}</td>`).join('')}</tr>`).join('')}</table></div>`;
const PHOTO2_HTML = `<div style="width:900px;height:500px;position:relative;background:radial-gradient(circle at 30% 40%,#f4d03f,#e67e22 30%,#2c3e50 75%)"><div style="position:absolute;left:520px;top:120px;width:260px;height:260px;border-radius:50%;background:radial-gradient(circle,#ecf0f1,#95a5a6)"></div></div>`;
const LOGO_IMG = (src) => `<img src="${src}" style="position:absolute;right:0.3in;bottom:0.25in;width:1.6in;height:0.6in">`;
const TEXTLESS_SLIDES = (p) => `<div class="slide"><h1>Monthly Review</h1><p class="sub">Week 10</p>${LOGO_IMG(p.logo)}</div>
<div class="slide" style="padding:0"><img src="${p.pasted}" style="width:10in;height:5.6in">${LOGO_IMG(p.logo)}</div>
<div class="slide"><img src="${p.photo}" style="width:8in;height:4.4in;margin:0.2in auto">${LOGO_IMG(p.logo)}</div>
<div class="slide">${LOGO_IMG(p.logo)}</div>
<div class="slide" style="padding:0"><img src="${p.band}" style="width:10in;height:5.6in">${LOGO_IMG(p.logo)}</div>
<div class="slide"><h2>Next steps</h2><p>Share the results with the regional teams before the end of the month.</p>${LOGO_IMG(p.logo)}</div>`;
const TEXTLESS_MD = `# Monthly Review

Week 10

*[Page 2 has no text. Turn on OCR to read it.]*

*[Figure]*

*[Page 5 has no text. Turn on OCR to read it.]*

## Next steps

Share the results with the regional teams before the end of the month.
`;

const SCAN_DOC_HTML = `<div style="width:816px;height:1056px;box-sizing:border-box;padding:96px;background:#fff;font-family:'Times New Roman',serif;font-size:19px;line-height:1.5;color:#111">
<div style="font:bold 34px Helvetica,Arial,sans-serif;margin:0 0 24px">Budget Notes</div>
<p style="margin:0 0 16px">The committee reviewed the travel budget and agreed to keep it at last year's level.</p>
<p style="margin:0">Each department will report its spending at the end of every quarter.</p></div>`;
const TEXTLESS_DOC = (p) => `<div class="pg"><h1>Annual Report</h1><p>This report covers the work of the finance office over the past year.</p>${p.logo ? `<img class="lg" src="${p.logo}">` : ''}</div>
<div class="pg" style="padding:0"><img src="${p.scan}" style="width:8.5in;height:11in;display:block">${p.logo ? `<img class="lg" src="${p.logo}">` : ''}</div>
<div class="pg"><h2>Next year</h2><p>The office will hire one more analyst and move to the new building in May.</p>${p.logo ? `<img class="lg" src="${p.logo}">` : ''}</div>`;
const TEXTLESS_DOC_CSS = `@page { size: Letter; margin: 0; } body { margin: 0; font-family: 'Times New Roman', serif; }
.pg { width: 8.5in; height: 11in; box-sizing: border-box; padding: 1in; break-after: page; position: relative; overflow: hidden; }
.pg:last-child { break-after: auto; } .pg h1 { font: bold 26pt Helvetica, Arial, sans-serif; } .pg h2 { font: bold 18pt Helvetica, Arial, sans-serif; } .pg p { font-size: 13pt; }
.lg { position: absolute; right: 0.6in; bottom: 0.4in; width: 1.6in; height: 0.6in; }`;
const TEXTLESS_DOC_MD = `# Annual Report

This report covers the work of the finance office over the past year.

*[Page 2 has no text. Turn on OCR to read it.]*

## Next year

The office will hire one more analyst and move to the new building in May.
`;

// ---------- D20 extension: PowerPoint's automatic image attribution ----------
const PPT_ATTR = (author) => `<p style="font-size:9pt;color:#555">${a('https://example.com/photo-page', 'This Photo')} by ${author} is licensed under ${a('https://creativecommons.org/licenses/by-sa/3.0/', 'CC BY-SA-NC')}</p>`;
const ATTR_SLIDES = (p) => `<div class="slide"><h1>Plant Visit</h1><p class="sub">Week 11 review</p></div>
<div class="slide"><h2>The cooling towers</h2><img src="${p.p1}" style="width:5in;height:2.5in">${PPT_ATTR('Unknown Author')}</div>
<div class="slide"><h2>The loading dock</h2><img src="${p.p2}" style="width:4.4in;height:2.2in;margin-left:0.8in"><p style="font-size:9pt;color:#555">This Picture by Jane Doe is licensed under CC BY</p></div>
<div class="slide"><h2>What we learned</h2><p>The plant runs three shifts a day.</p>${PPT_ATTR('Unknown Author')}</div>
<div class="slide"><h2>The control room</h2><img src="${p.p3}" style="width:5.6in;height:2.8in;margin-left:0.3in"><p>This photo shows the plant at night, after the second shift.</p></div>`;
const ATTR_MD = `# Plant Visit

Week 11 review

## The cooling towers

*[Figure]*

## The loading dock

*[Figure]*

## What we learned

The plant runs three shifts a day.

## The control room

*[Figure]*

This photo shows the plant at night, after the second shift.
`;

// ---------- iteration 4.3 (D22 B): document tables whose cells wrap over several lines ----------
// A course outline as Word lays it out: a weekly schedule (thin rules between rows only, wrapped topics, empty cells, a
// numbered first column), an assessment grid (thin full grid, multi-line header cells, ✓ marks), a glossary with only a
// header rule, a reading list that continues onto the next page; and negatives: two-column prose, a numbered list and
// key / value lines, which must stay as they are.
const WT_CSS = `@page { size: Letter; margin: 0.9in; } body { margin: 0; font-family: Helvetica, Arial, sans-serif; font-size: 10.5pt; line-height: 1.3; color: #111; }
h1 { font: bold 20pt Helvetica, Arial, sans-serif; margin: 0 0 10pt; } h2 { font: bold 13pt Helvetica, Arial, sans-serif; margin: 16pt 0 6pt; }
p { margin: 0 0 6pt; } table { border-collapse: collapse; width: 100%; } td, th { padding: 3pt 6pt; vertical-align: top; text-align: left; }
.sched th, .sched td { border-bottom: 0.5pt solid #888; } .sched th { border-bottom: 1pt solid #222; }
.grid th, .grid td { border: 0.5pt solid #666; } .grid td.mk { text-align: center; }
.hdr th { border-bottom: 1pt solid #222; } .cols { column-count: 2; column-gap: 0.4in; } .pb { break-before: page; }`;
const WT_SCHED = [['Week', 'Date', 'Topic', 'Chapters', 'Assessments'], ['1', 'Jan 8', 'Introduction to food safety and the kitchens of fine dining', '1', ''], ['2', 'Jan 15', 'Knives, pans, ovens, wooden spoons, and thermometers', '4, 5', 'Quiz 1'], ['3', 'Jan 22', 'Bread dough and the science of yeast', '6', ''], ['4', 'Jan 29', 'Pastry, custards and the patience to temper chocolate for a dessert', '8', 'Practical 1 due'], ['5', 'Feb 5', 'Review', '', 'Midterm meal']];
const WT_GRID = [['Kitchen Skills', 'Final meal', 'Prac. 1', 'Prac. 2'], ['1. Explain how fire changes the texture of everyday foods', '✓', '✓', ''], ['2. Plan a simple three-course dinner for a party of five', '✓', '', '✓'], ['3. Judge the ripeness of pears at the market', '', '✓', '✓']];
const WT_GLOSS = [['Term', 'Definition'], ['Mise en place', 'Measuring, chopping and setting out every ingredient on the counter before the cooking begins.'], ['Roux', 'Butter cooked with an equal weight of wheat, the first step of a fine sauce.'], ['Brine', 'Salted water that keeps a fillet moist while it roasts slowly in the oven.']];
const WT_READ = [['Week', 'Reading']].concat(Array.from({ length: 12 }, (_, i) => [String(i + 1), `Chapter ${i + 1} of the cookbook and the recipe sheet for week ${i + 1}, read before the class`]));
const wtTable = (rows, cls, widths) => `<table class="${cls}">${rows.map((r, i) => `<tr>${r.map((c, k) => `<${i ? 'td' : 'th'}${widths ? ` style="width:${widths[k]}"` : ''}${i && cls === 'grid' && k ? ' class="mk"' : ''}>${c}</${i ? 'td' : 'th'}>`).join('')}</tr>`).join('')}</table>`;
const WT_BODY = `<h1>Course Outline</h1>
<p>This outline lists the topics, readings and assessments of the course.</p>
<h2>Weekly schedule</h2>${wtTable(WT_SCHED, 'sched', ['8%', '12%', '45%', '13%', '22%'])}
<h2>Assessment</h2>${wtTable(WT_GRID, 'grid', ['55%', '15%', '15%', '15%'])}
<h2>Glossary</h2>${wtTable(WT_GLOSS, 'hdr', ['25%', '75%'])}
<h2>Steps for each practical</h2><ol><li>Read the recipe and the notes.</li><li>Write a short plan.</li><li>Post a photo of the dish on the class site.</li></ol>
<h2>Contacts</h2><p>Instructor: Dr. Lee</p><p>Office: Room 4.120</p><p>Email: lee@example.edu</p>
<h2>Notes</h2><div class="cols"><p>Students who miss a quiz for a documented reason can write it in the following week, after they speak with the instructor about the new date.</p><p>Late practicals lose ten percent per day, and nothing is accepted after the recipes have been posted on the class site.</p></div>
<h2 class="pb" style="margin-top:7.2in">Readings</h2>${wtTable(WT_READ, 'hdr', ['12%', '88%'])}`;
const mdRow = (r) => `| ${r.join(' | ')} |`;
const mdTable = (rows) => [mdRow(rows[0].map((c) => `**${c}**`)), `|${' --- |'.repeat(rows[0].length)}`, ...rows.slice(1).map(mdRow)].join('\n');
const WT_MD = `# Course Outline

This outline lists the topics, readings and assessments of the course.

## Weekly schedule

${mdTable(WT_SCHED)}

## Assessment

${mdTable(WT_GRID)}

## Glossary

${mdTable(WT_GLOSS)}

## Steps for each practical

1. Read the recipe and the notes.
2. Write a short plan.
3. Post a photo of the dish on the class site.

## Contacts

Instructor: Dr. Lee

Office: Room 4.120

Email: lee@example.edu

## Notes

Students who miss a quiz for a documented reason can write it in the following week, after they speak with the instructor about the new date.

Late practicals lose ten percent per day, and nothing is accepted after the recipes have been posted on the class site.

## Readings

${mdTable(WT_READ)}
`;

// ---------- iteration 4.3 fix: tables with a ruled header and no rules between body rows ----------
// Slide tables: rules above and below the header row only, tightly spaced body rows, bold row labels. (1) two wrapped
// columns; (2) a 7-column matrix of short values; (3) an ambiguous layout (rows cannot be told apart: two-line cells in
// every column, no punctuation, no bold, even spacing) that must come out as without `wrappedTables`.
const HR_CSS = `.hr { border-collapse: collapse; font-size: 15pt; line-height: 1.15; width: 100%; } .hr th { border-top: 1.5px solid #222; border-bottom: 1.5px solid #222; text-align: left; padding: 3px 8px; }
.hr td { padding: 1px 8px; vertical-align: top; } .hr tr:last-child td { border-bottom: 1.5px solid #222; } .hr td.l { font-weight: bold; } .mx { font-size: 13pt; } .mx td, .mx th { padding: 1px 6px; }`;
const HR_ROWS = [['Mode', 'What it is', 'Main risk'], ['Strategic Alliance', 'Two firms agree to cooperate on research or marketing while staying independent.', 'One partner learns the other’s know-how.'], ['Joint Venture', 'Two firms create a new company that they own and run together.', 'Partners disagree on goals and control.'], ['Licensing', 'A firm sells the right to use its brand or patent in a new market.', 'The licensee becomes a future competitor.'], ['Franchising', 'A firm lets local owners run outlets under its name and rules.', 'Quality is hard to keep the same everywhere.']];
const MX_ROWS = [['Mode', 'Control', 'Cost', 'Risk', 'Speed', 'Exit', 'Shared profit'], ['Strategic Alliance', 'Low', 'Low', 'Varies', 'High', 'Yes', 'Sometimes'], ['Joint Venture', 'Medium', 'Medium', 'High', 'Medium', 'No', 'Yes'], ['Wholly Owned Subsidiary', 'High', 'High', 'High', 'Low', 'No', 'No'], ['Licensing', 'Low', 'Low', 'Low', 'High', 'Yes', 'Yes']];
const AMB_ROWS = [['Channel', 'Effect'], ['Regional sales<br>Office network', 'Lower cost per unit<br>Slower delivery times'], ['Central sales<br>Online shop only', 'Higher cost per unit<br>Faster delivery times']];
const hrTable = (rows, cls, labels = true) => `<table class="hr ${cls}">${rows.map((r, i) => `<tr>${r.map((c, k) => (i ? `<td${k === 0 && labels ? ' class="l"' : ''}>${c}</td>` : `<th>${c}</th>`)).join('')}</tr>`).join('')}</table>`;
const HR_BODY = `<div class="slide"><h1>Entry Modes</h1><p class="sub">Week 12 review</p></div>
<div class="slide"><h2>Ways to enter a market</h2>${hrTable(HR_ROWS, '')}</div>
<div class="slide"><h2>Comparing the modes</h2>${hrTable(MX_ROWS, 'mx')}</div>
<div class="slide"><h2>Two channels</h2>${hrTable(AMB_ROWS, '', false)}</div>`;
const hrMd = (rows) => [mdRow(rows[0].map((c) => `**${c}**`)), `|${' --- |'.repeat(rows[0].length)}`, ...rows.slice(1).map((r) => mdRow(r.map((c, k) => (k === 0 ? `**${c}**` : c))))].join('\n');

// ---------- scanned page (image only) ----------
const SCAN_HTML_BODY = `
<div style="width:8.5in;height:11in;box-sizing:border-box;padding:1in;background:#fff;font-family:'Times New Roman',serif;font-size:14pt;line-height:1.5;color:#111">
<h1 style="font:bold 26pt Helvetica,Arial,sans-serif;margin:0 0 18pt">Meeting Minutes</h1>
<p>The committee met on Tuesday to review the budget for the coming year. All five members were present.</p>
<p>It was agreed that the printing budget would be reduced by ten percent, and that the savings would be moved to the training fund.</p>
<p>The next meeting will take place in the second week of June. Members should send their agenda items to the secretary by the end of May.</p>
</div>`;
const SCAN_MD = `# Meeting Minutes

The committee met on Tuesday to review the budget for the coming year. All five members were present.

It was agreed that the printing budget would be reduced by ten percent, and that the savings would be moved to the training fund.

The next meeting will take place in the second week of June. Members should send their agenda items to the secretary by the end of May.
`;

// ---------- build ----------
function page(name, f) {
  const r = renderBlocks(f.blocks, { shy: f.shy });
  const lang = f.lang === undefined ? ' lang="en"' : f.lang ? ` lang="${f.lang}"` : '';
  const doc = `<!doctype html>\n<html${lang}><head><meta charset="utf-8"><title>${name}</title>\n<style>${BASE_CSS}${f.css ?? ''}</style></head>\n<body>\n${r.html}\n</body></html>\n`;
  return { doc, md: r.md + '\n' };
}
function chrome(extra, userDir) {
  execFileSync(CHROME, ['--headless=new', '--disable-gpu', `--user-data-dir=${userDir}`, ...extra], { stdio: 'ignore', timeout: 60000 });
}

const want = (n) => only.length === 0 || only.includes(n);
const userDir = mkdtempSync(join(tmpdir(), 'univerter-chrome-'));
try {
  for (const [name, f] of Object.entries(fixtures)) {
    if (!want(name)) continue;
    const { doc, md } = page(name, f);
    writeFileSync(join(HERE, `${name}.html`), doc);
    // Chrome's text layer writes no-break spaces (U+00A0, U+202F) as ordinary space glyphs (U+0020), so that is what
    // the PDF says and what the expected output keeps
    writeFileSync(join(OUT, `${name}.expected.md`), md.replace(/[\u00a0\u202f]/g, ' '));
    if (!noPdf) {
      const pdf = join(OUT, name + '.pdf');
      chrome(['--no-pdf-header-footer', `--print-to-pdf=${pdf}`, 'file://' + join(HERE, `${name}.html`)], userDir);
      // no declared language: Chrome still writes /Lang (en-US) (catalog and structure root); blank it in place
      // (same byte length, so the xref offsets stay valid)
      if (f.lang === null) {
        const bytes = readFileSync(pdf).toString('latin1');
        writeFileSync(pdf, Buffer.from(bytes.replace(/\/Lang \([^)]*\)/g, (m) => ' '.repeat(m.length)), 'latin1'));
      }
    }
    console.log('built', name);
  }
  if (want('scanned-page')) {
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>scan source</title><style>@page{size:Letter;margin:0}body{margin:0}</style></head><body>${SCAN_HTML_BODY}</body></html>\n`;
    writeFileSync(join(HERE, 'scanned-page.source.html'), html);
    writeFileSync(join(OUT, 'scanned-page.expected.md'), SCAN_MD);
    if (!noPdf) {
      const png = join(userDir, 'scan.png');
      chrome([`--screenshot=${png}`, '--window-size=816,1056', '--force-device-scale-factor=2', '--hide-scrollbars', 'file://' + join(HERE, 'scanned-page.source.html')], userDir);
      // a page that contains ONLY the raster image: no text layer
      const img = `<!doctype html><html><head><meta charset="utf-8"><title>scanned-page</title><style>@page{size:Letter;margin:0}body{margin:0}img{display:block;width:8.5in;height:11in}</style></head><body><img src="file://${png}"></body></html>\n`;
      writeFileSync(join(userDir, 'scan-wrapper.html'), img);
      chrome(['--no-pdf-header-footer', `--print-to-pdf=${join(OUT, 'scanned-page.pdf')}`, 'file://' + join(userDir, 'scan-wrapper.html')], userDir);
    }
    console.log('built scanned-page');
  }
  if (want('slide-screenshot')) {
    const shot = (name, html, w, h) => {
      const src = join(userDir, `${name}.html`);
      writeFileSync(src, `<!doctype html><html lang="en"><head><meta charset="utf-8"><style>body{margin:0;background:#fff}</style></head><body>${html}</body></html>\n`);
      const png = join(userDir, `${name}.png`);
      chrome([`--screenshot=${png}`, `--window-size=${w},${h}`, '--force-device-scale-factor=2', '--hide-scrollbars', 'file://' + src], userDir);
      return png;
    };
    writeFileSync(join(OUT, 'slide-screenshot.expected.md'), SLIDES_MD);
    const body = (text, chart) => `<div class="slide"><h1>Bond Pricing Basics</h1><p class="sub">Week 3 review</p></div>
<div class="slide"><h2>How a bond is priced</h2><img src="${text}" style="width:7.5in;height:3.1875in"></div>
<div class="slide"><h2>Prices over time</h2><p class="sub">Five-year bond, 2019 to 2023</p><p>The price falls when market rates rise.</p><img src="${chart}" style="width:6.375in;height:2.4375in"></div>`;
    writeFileSync(join(HERE, 'slide-screenshot.html'), `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>slide-screenshot</title><style>${SLIDE_CSS}</style></head><body>\n${body('text-picture.png', 'chart.png')}\n</body></html>\n`);
    if (!noPdf) {
      const text = shot('text-picture', TEXT_PICTURE_HTML, 800, 340);
      const chart = shot('chart', CHART_HTML, 680, 260);
      const deck = join(userDir, 'slides.html');
      writeFileSync(deck, `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>slide-screenshot</title><style>${SLIDE_CSS}</style></head><body>${body('file://' + text, 'file://' + chart)}</body></html>\n`);
      chrome(['--no-pdf-header-footer', `--print-to-pdf=${join(OUT, 'slide-screenshot.pdf')}`, 'file://' + deck], userDir);
    }
    console.log('built slide-screenshot');
  }
  if (want('table-screenshot')) {
    writeFileSync(join(OUT, 'table-screenshot.expected.md'), TABLE_SLIDES_MD);
    const body = (table) => `<div class="slide"><h1>Comparing Bonds</h1><p class="sub">Week 4 review</p></div>
<div class="slide"><h2>Four bonds side by side</h2><img src="${table}" style="width:7.125in;height:3.1875in"></div>`;
    writeFileSync(join(HERE, 'table-screenshot.html'), `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>table-screenshot</title><style>${SLIDE_CSS}</style></head><body>\n${body('table-picture.png')}\n</body></html>\n`);
    if (!noPdf) {
      const src = join(userDir, 'table-picture.html');
      writeFileSync(src, `<!doctype html><html lang="en"><head><meta charset="utf-8"><style>body{margin:0;background:#fff}</style></head><body>${TABLE_PICTURE_HTML}</body></html>\n`);
      const png = join(userDir, 'table-picture.png');
      chrome([`--screenshot=${png}`, '--window-size=760,340', '--force-device-scale-factor=2', '--hide-scrollbars', 'file://' + src], userDir);
      const deck = join(userDir, 'table-slides.html');
      writeFileSync(deck, `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>table-screenshot</title><style>${SLIDE_CSS}</style></head><body>${body('file://' + png)}</body></html>\n`);
      chrome(['--no-pdf-header-footer', `--print-to-pdf=${join(OUT, 'table-screenshot.pdf')}`, 'file://' + deck], userDir);
    }
    console.log('built table-screenshot');
  }
  if (want('side-by-side') || want('side-by-side-untagged')) {
    const html = `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>side-by-side</title><style>${SLIDE_CSS}\n${SBS_CSS}</style></head><body>\n${SBS_BODY}\n</body></html>\n`;
    writeFileSync(join(HERE, 'side-by-side.html'), html);
    for (const name of ['side-by-side', 'side-by-side-untagged']) writeFileSync(join(OUT, `${name}.expected.md`), SBS_MD);
    if (!noPdf) {
      const pdf = join(OUT, 'side-by-side.pdf');
      chrome(['--no-pdf-header-footer', `--print-to-pdf=${pdf}`, 'file://' + join(HERE, 'side-by-side.html')], userDir);
      // untagged copy: blank the catalog's /StructTreeRoot and /MarkInfo keys in place (same length, xref stays valid)
      const bytes = readFileSync(pdf).toString('latin1').replace(/\/StructTreeRoot \d+ 0 R|\/MarkInfo <<[^>]*>>/g, (m) => ' '.repeat(m.length));
      writeFileSync(join(OUT, 'side-by-side-untagged.pdf'), Buffer.from(bytes, 'latin1'));
    }
    console.log('built side-by-side (+ untagged)');
  }
  // a deck built twice: tagged as Chrome writes it, and untagged (struct tree blanked in place)
  const taggedPair = (name, css, body, md) => {
    if (!want(name) && !want(`${name}-untagged`)) return;
    const html = `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>${name}</title><style>${SLIDE_CSS}\n${css}</style></head><body>\n${body}\n</body></html>\n`;
    writeFileSync(join(HERE, `${name}.html`), html);
    if (md) for (const n of [name, `${name}-untagged`]) writeFileSync(join(OUT, `${n}.expected.md`), md);
    if (!noPdf) {
      const pdf = join(OUT, `${name}.pdf`);
      chrome(['--no-pdf-header-footer', `--print-to-pdf=${pdf}`, 'file://' + join(HERE, `${name}.html`)], userDir);
      const bytes = readFileSync(pdf).toString('latin1').replace(/\/StructTreeRoot \d+ 0 R|\/MarkInfo <<[^>]*>>/g, (m) => ' '.repeat(m.length));
      writeFileSync(join(OUT, `${name}-untagged.pdf`), Buffer.from(bytes, 'latin1'));
    }
    console.log(`built ${name} (+ untagged)`);
  };
  taggedPair('comparison-slides', CMP_CSS, CMP_BODY, CMP_MD);
  // expected.md: slides 2 and 3 as tables (one row per label); slide 4 as the engine reads it without `wrappedTables`
  // (written by the test run, checked to be identical with the switch off)
  taggedPair('header-ruled-tables', HR_CSS, HR_BODY, null);
  taggedPair('table-shapes', TS_CSS, TS_BODY, null);
  const deckWith = (name, md, slides, pics) => {
    if (md) writeFileSync(join(OUT, `${name}.expected.md`), md);
    else if (name === 'textless-slides') writeFileSync(join(OUT, `${name}.off.md`), TEXTLESS_MD);
    writeFileSync(join(HERE, `${name}.html`), `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>${name}</title><style>${SLIDE_CSS}</style></head><body>\n${slides(Object.fromEntries(Object.keys(pics).map((k) => [k, `${k}.png`])))}\n</body></html>\n`);
    if (noPdf) return;
    const files = {};
    for (const [k, [html, w, h]] of Object.entries(pics)) {
      const src = join(userDir, `${k}.html`);
      writeFileSync(src, `<!doctype html><html lang="en"><head><meta charset="utf-8"><style>body{margin:0;background:#fff}</style></head><body>${html}</body></html>\n`);
      files[k] = join(userDir, `${k}.png`);
      chrome([`--screenshot=${files[k]}`, `--window-size=${w},${h}`, '--force-device-scale-factor=2', '--hide-scrollbars', 'file://' + src], userDir);
    }
    const deck = join(userDir, `${name}-slides.html`);
    writeFileSync(deck, `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${name}</title><style>${SLIDE_CSS}</style></head><body>${slides(Object.fromEntries(Object.entries(files).map(([k, f]) => [k, 'file://' + f])))}</body></html>\n`);
    chrome(['--no-pdf-header-footer', `--print-to-pdf=${join(OUT, `${name}.pdf`)}`, 'file://' + deck], userDir);
    console.log('built', name);
  };
  if (want('credit-lines')) deckWith('credit-lines', CREDIT_MD, CREDIT_SLIDES, { p1: [PHOTO_HTML(10), 600, 300], p2: [PHOTO_HTML(120), 600, 300], p3: [PHOTO_HTML(220), 600, 300], p4: [PHOTO_HTML(300), 600, 300] });
  // the OCR-off / Ask output goes to .off.md; expected.md is the OCR "always" output (as for scanned-page), checked by eye
  if (want('textless-slides')) deckWith('textless-slides', null, TEXTLESS_SLIDES, { logo: [LOGO_HTML, 300, 110], pasted: [PASTED_SLIDE_HTML, 960, 540], photo: [PHOTO2_HTML, 900, 500], band: [PASTED_BAND_HTML, 960, 540] });
  if (want('textless-document')) {
    writeFileSync(join(OUT, 'textless-document.off.md'), TEXTLESS_DOC_MD);
    writeFileSync(join(HERE, 'textless-document.html'), `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>textless-document</title><style>${TEXTLESS_DOC_CSS}</style></head><body>\n${TEXTLESS_DOC({ logo: 'logo.png', scan: 'scan.png' })}\n</body></html>\n`);
    if (!noPdf) {
      const files = {};
      for (const [k, [html, w, h]] of Object.entries({ logo: [LOGO_HTML, 300, 110], scan: [SCAN_DOC_HTML, 816, 1056] })) {
        const src = join(userDir, `td-${k}.html`);
        writeFileSync(src, `<!doctype html><html lang="en"><head><meta charset="utf-8"><style>body{margin:0;background:#fff}</style></head><body>${html}</body></html>\n`);
        files[k] = 'file://' + join(userDir, `td-${k}.png`);
        chrome([`--screenshot=${join(userDir, `td-${k}.png`)}`, `--window-size=${w},${h}`, '--force-device-scale-factor=2', '--hide-scrollbars', 'file://' + src], userDir);
      }
      const deck = join(userDir, 'textless-document.html');
      writeFileSync(deck, `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>textless-document</title><style>${TEXTLESS_DOC_CSS}</style></head><body>${TEXTLESS_DOC(files)}</body></html>\n`);
      chrome(['--no-pdf-header-footer', `--print-to-pdf=${join(OUT, 'textless-document.pdf')}`, 'file://' + deck], userDir);
    }
    console.log('built textless-document');
  }
  if (want('ppt-attribution')) deckWith('ppt-attribution', ATTR_MD, ATTR_SLIDES, { p1: [PHOTO_HTML(30), 600, 300], p2: [PHOTO_HTML(160), 600, 300], p3: [PHOTO_HTML(260), 600, 300] });
  if (want('wrapped-tables')) {
    for (const n of ['wrapped-tables', 'wrapped-tables-untagged']) writeFileSync(join(OUT, `${n}.expected.md`), WT_MD);
    writeFileSync(join(HERE, 'wrapped-tables.html'), `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>wrapped-tables</title><style>${WT_CSS}</style></head><body>\n${WT_BODY}\n</body></html>\n`);
    if (!noPdf) {
      const pdf = join(OUT, 'wrapped-tables.pdf');
      chrome(['--no-pdf-header-footer', `--print-to-pdf=${pdf}`, 'file://' + join(HERE, 'wrapped-tables.html')], userDir);
      const bytes = readFileSync(pdf).toString('latin1').replace(/\/StructTreeRoot \d+ 0 R|\/MarkInfo <<[^>]*>>/g, (m) => ' '.repeat(m.length));
      writeFileSync(join(OUT, 'wrapped-tables-untagged.pdf'), Buffer.from(bytes, 'latin1'));
    }
    console.log('built wrapped-tables (+ untagged)');
  }
  if (want('table-dense'))
    deckWith('table-dense', DENSE_MD, (p) => `<div class="slide"><h1>Paying for Equipment</h1><p class="sub">Three ways to fund a machine</p></div>
<div class="slide"><h2>Lease, loan or cash</h2><img src="${p['dense-picture']}" style="width:7.125in;height:3.375in"></div>`, { 'dense-picture': [DENSE_PICTURE_HTML, 760, 360] });
  if (want('ocr-overlap'))
    deckWith('ocr-overlap', OVERLAP_MD, (p) => `<div class="slide"><h1>Comparing Bonds Again</h1><p class="sub">Week 5 review</p></div>
<div class="slide"><h2 style="position:relative;z-index:1">Four bonds side by side this week</h2><img src="${p['table-picture']}" style="width:7.125in;height:3.1875in;margin-top:-0.22in"></div>
<div class="slide"><h2>How a bond is priced</h2><div style="position:relative"><img src="${p['text-picture']}" style="width:7.5in;height:3.1875in"><p style="position:absolute;right:0.15in;top:-0.05in;margin:0;font-size:12pt;color:#a00">Draft copy</p></div></div>`, { 'table-picture': [TABLE_PICTURE_HTML, 760, 340], 'text-picture': [TEXT_PICTURE_HTML, 800, 340] });
} finally {
  rmSync(userDir, { recursive: true, force: true });
}
