/**
 * Markdown → HTML with marked.
 *
 * Safety (the output must be safe to open): raw HTML inside the Markdown is **escaped**, except a small allowlist of
 * harmless formatting tags (`<br>`, `<sup>`, `<sub>`, `<kbd>`, `<details>`/`<summary>`, `<u>`, `<mark>`, …) which are
 * re-emitted **without any attributes**. So `<script>`, `<iframe>`, `<img onerror=…>`, `<a href="javascript:…">`
 * and inline event handlers show up as visible text instead of running. Link and image URLs with `javascript:`,
 * `vbscript:`, `file:` or non-image `data:` schemes are dropped. A standalone page also carries a strict
 * Content-Security-Policy (`default-src 'none'`, no scripts at all) as a second line of defence.
 * No DOM is needed, so this runs in a worker.
 */
import { Marked, type Tokens } from 'marked';

export type Flavor = 'gfm' | 'commonmark';

const ALLOWED_TAGS = new Set([
	'b', 'strong', 'i', 'em', 'u', 's', 'del', 'ins', 'mark', 'small', 'sub', 'sup', 'kbd', 'abbr', 'cite', 'code', 'q',
	'br', 'hr', 'p', 'div', 'span', 'details', 'summary', 'blockquote', 'pre', 'dl', 'dt', 'dd', 'center'
]);
const VOID_TAGS = new Set(['br', 'hr']);
const TAG = /<!--[\s\S]*?(?:-->|$)|<(\/?)([a-zA-Z][\w-]*)((?:\s+[^\s"'>\/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*(\/?)>/g;

const escapeText = (s: string) => s.replace(/&(?!#?\w+;)/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Raw HTML from Markdown → allowlisted tags without attributes; everything else escaped as visible text. */
export function sanitizeRawHtml(html: string): string {
	let out = '';
	let last = 0;
	for (const m of html.matchAll(TAG)) {
		out += escapeText(html.slice(last, m.index));
		last = m.index + m[0].length;
		if (m[0].startsWith('<!--')) continue; // comments are dropped
		const [, close, rawName] = m;
		const name = rawName!.toLowerCase();
		if (!ALLOWED_TAGS.has(name)) {
			out += escapeText(m[0]);
			continue;
		}
		if (VOID_TAGS.has(name)) out += close ? '' : `<${name}>`;
		else out += close ? `</${name}>` : `<${name}>`;
	}
	return out + escapeText(html.slice(last));
}

const SAFE_IMAGE_DATA = /^data:image\/(?:png|jpe?g|gif|webp|avif|bmp);/i;

/** Returns the URL if it is safe to put in href/src, else null. */
export function safeUrl(url: string | null | undefined, kind: 'link' | 'image'): string | null {
	if (!url) return null;
	const u = url.trim();
	// eslint-disable-next-line no-control-regex
	const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(u.replace(/[\u0000- ]/g, ''))?.[1]?.toLowerCase();
	if (!scheme) return u; // relative URL or #anchor
	if (scheme === 'http' || scheme === 'https') return u;
	if (kind === 'link' && (scheme === 'mailto' || scheme === 'tel')) return u;
	if (kind === 'image' && scheme === 'data' && SAFE_IMAGE_DATA.test(u)) return u;
	return null;
}

/** GitHub-style heading slug. */
export function slugify(text: string): string {
	return text
		.toLowerCase()
		.replace(/<[^>]*>/g, '')
		.replace(/&\w+;|&#\d+;/g, '')
		.replace(/[^\p{L}\p{N}\s_-]/gu, '')
		.trim()
		.replace(/\s/g, '-');
}

export function createMarked(flavor: Flavor): Marked {
	const slugs = new Map<string, number>();
	const marked = new Marked({ gfm: flavor === 'gfm', breaks: false, async: false });
	marked.use({
		hooks: {
			preprocess(md: string) {
				slugs.clear();
				return md;
			}
		},
		renderer: {
			html(token: Tokens.HTML | Tokens.Tag) {
				const out = sanitizeRawHtml(token.text);
				if (!('block' in token) || !token.block) return out;
				// An escaped block (e.g. a <script> shown as text) still gets its own paragraph.
				return /^\s*<(?:p|div|details|blockquote|pre|dl|hr|center)>/.test(out) || !out.trim() ? out : `<p>${out.trim()}</p>\n`;
			},
			link(this: { parser: { parseInline(t: Tokens.Generic[]): string } }, token: Tokens.Link) {
				const text = this.parser.parseInline(token.tokens);
				const href = safeUrl(token.href, 'link');
				if (href === null) return text;
				const title = token.title ? ` title="${escapeAttr(token.title)}"` : '';
				return `<a href="${escapeAttr(href)}"${title}>${text}</a>`;
			},
			image(token: Tokens.Image) {
				const src = safeUrl(token.href, 'image');
				const alt = escapeAttr(token.text);
				if (src === null) return alt ? `<span class="missing-image">[${alt}]</span>` : '';
				const title = token.title ? ` title="${escapeAttr(token.title)}"` : '';
				return `<img src="${escapeAttr(src)}" alt="${alt}"${title} loading="lazy">`;
			},
			heading(this: { parser: { parseInline(t: Tokens.Generic[]): string } }, token: Tokens.Heading) {
				const inner = this.parser.parseInline(token.tokens);
				let slug = slugify(token.text) || 'section';
				const n = slugs.get(slug) ?? 0;
				slugs.set(slug, n + 1);
				if (n) slug = `${slug}-${n}`;
				return `<h${token.depth} id="${escapeAttr(slug)}">${inner}</h${token.depth}>\n`;
			}
		}
	});
	return marked;
}

export function markdownToHtmlFragment(md: string, flavor: Flavor): string {
	return createMarked(flavor).parse(md.replace(/^﻿/, '')) as string;
}

/** The first level-1 (else level-2) heading's text, for the page title. */
export function documentTitle(md: string): string | undefined {
	const m = /^#{1,2}[ \t]+(.+?)[ \t#]*$/m.exec(md);
	return m?.[1]?.replace(/[*_`[\]]/g, '').trim() || undefined;
}

const CSS = `:root{color-scheme:light dark;--fg:#1f2328;--muted:#59636e;--bg:#fff;--subtle:#f6f8fa;--border:#d1d9e0;--link:#0b6e68}
@media (prefers-color-scheme:dark){:root{--fg:#e6e3dc;--muted:#a9a397;--bg:#17150f;--subtle:#23201a;--border:#3a362e;--link:#5fd0c4}}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif}
main{max-width:46rem;margin:0 auto;padding:2.5rem 1.25rem 4rem}
h1,h2,h3,h4,h5,h6{line-height:1.25;margin:1.6em 0 .6em;font-weight:650}h1{font-size:2em;margin-top:0}h2{font-size:1.5em;padding-bottom:.25em;border-bottom:1px solid var(--border)}h3{font-size:1.25em}
p,ul,ol,dl,table,pre,blockquote,details{margin:0 0 1em}a{color:var(--link)}img{max-width:100%;height:auto}
code,kbd,pre{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:.9em}
:not(pre)>code{background:var(--subtle);padding:.1em .35em;border-radius:4px}
pre{background:var(--subtle);border:1px solid var(--border);border-radius:6px;padding:.9em 1em;overflow:auto;line-height:1.45}
kbd{border:1px solid var(--border);border-bottom-width:2px;border-radius:4px;padding:0 .3em}
blockquote{margin-left:0;padding:0 1em;color:var(--muted);border-left:.25em solid var(--border)}
table{border-collapse:collapse;display:block;overflow:auto;max-width:100%}th,td{border:1px solid var(--border);padding:.4em .75em}th{background:var(--subtle);text-align:left}
hr{border:0;border-top:1px solid var(--border);margin:2em 0}li>p{margin:0}ul ul,ol ol,ul ol,ol ul{margin:0}
input[type=checkbox]{margin:0 .4em 0 0;vertical-align:middle}.missing-image{color:var(--muted);font-style:italic}
@media print{:root{--fg:#000;--muted:#444;--bg:#fff;--subtle:#f3f3f3;--border:#bbb;--link:#000}main{max-width:none;padding:0}
a[href^="http"]::after{content:" (" attr(href) ")";font-size:.85em;color:var(--muted)}pre,blockquote,table,img,h1,h2,h3{break-inside:avoid}h1,h2,h3,h4{break-after:avoid}
pre{white-space:pre-wrap}table{display:table}}`;

const CSP = "default-src 'none'; img-src 'self' data: blob: https: http: file:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";

export function standalonePage(fragment: string, title: string): string {
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<meta name="generator" content="Univerter">
<title>${escapeText(title)}</title>
<style>
${CSS}
</style>
</head>
<body>
<main>
${fragment.trim()}
</main>
</body>
</html>
`;
}

export function markdownToHtml(md: string, opts: { flavor: Flavor; standalone: boolean; fallbackTitle: string }): string {
	const fragment = markdownToHtmlFragment(md, opts.flavor);
	return opts.standalone ? standalonePage(fragment, documentTitle(md) ?? opts.fallbackTitle) : fragment;
}
