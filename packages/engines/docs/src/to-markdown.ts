/// <reference path="./vendor.d.ts" />
/**
 * HTML (already parsed and sanitised, see dom.ts) → Markdown with turndown.
 *
 * - GFM: pipe tables, ~~strikethrough~~, task lists, fenced code with the language from `language-*` classes.
 * - CommonMark: no GFM extensions; tables stay as (sanitised) HTML, which CommonMark allows.
 */
import TurndownService from 'turndown';
import { gfm } from '@joplin/turndown-plugin-gfm';

export type Flavor = 'gfm' | 'commonmark';

export function createTurndown(flavor: Flavor): TurndownService {
	const td = new TurndownService({
		headingStyle: 'atx',
		hr: '---',
		bulletListMarker: '-',
		codeBlockStyle: 'fenced',
		fence: '```',
		emDelimiter: '*',
		strongDelimiter: '**',
		linkStyle: 'inlined',
		br: '\\'
	});
	// Superscript/subscript have no Markdown syntax: kept as (attribute-free) HTML, which both flavours allow.
	td.keep(['sup', 'sub']);
	if (flavor === 'gfm') {
		td.use(gfm);
	} else {
		td.keep(['table', 'del', 's']);
		td.addRule('checkbox', {
			filter: (node) => node.nodeName === 'INPUT' && (node as HTMLInputElement).getAttribute('type') === 'checkbox',
			replacement: (_c, node) => ((node as HTMLInputElement).hasAttribute('checked') ? '[x] ' : '[ ] ')
		});
	}
	// "- item" / "1. item" (turndown's default pads markers to four columns: "-   item").
	td.addRule('listItem', {
		filter: 'li',
		replacement: (content, node, options) => {
			const parent = node.parentNode as Element | null;
			let prefix = `${options.bulletListMarker} `;
			if (parent?.nodeName === 'OL') {
				const start = parent.getAttribute('start');
				const index = Array.prototype.indexOf.call(parent.children, node);
				prefix = `${start ? Number(start) + index : index + 1}. `;
			}
			const isParagraph = /\n$/.test(content);
			const body = content.replace(/^\n+|\n+$/g, '') + (isParagraph ? '\n' : '');
			return prefix + body.replace(/\n/gm, `\n${' '.repeat(prefix.length)}`) + (node.nextSibling ? '\n' : '');
		}
	});
	// Images without a usable source (removed as unsafe, or not exported) leave no empty `![]()`.
	td.addRule('imageWithoutSource', {
		filter: (node) => node.nodeName === 'IMG' && !node.getAttribute('src'),
		replacement: (_content, node) => {
			const alt = (node as Element).getAttribute('alt')?.trim();
			return alt ? `*[${alt}]*` : '';
		}
	});
	// Links whose href was removed (javascript: …) keep only their text.
	td.addRule('linkWithoutHref', {
		filter: (node) => node.nodeName === 'A' && !node.getAttribute('href'),
		replacement: (content) => content
	});
	return td;
}

/** Turn a DOM subtree into Markdown, tidied: no wrapper divs around HTML tables, at most one blank line in a row. */
export function toMarkdown(td: TurndownService, root: Node): string {
	const md = td
		.turndown(root as unknown as HTMLElement)
		.replace(/<div class="joplin-table-wrapper">([\s\S]*?<\/table>)<\/div>/g, '$1')
		.replace(/^(\s*(?:[-*+]|\d+\.) \[[ x]\]) {2,}/gm, '$1 ')
		.replace(/[ \t]+$/gm, (m, offset: number, all: string) => (all[offset - 1] === '\\' ? m : ''))
		.replace(/\n{3,}/g, '\n\n')
		.trim();
	return md ? `${md}\n` : '';
}
