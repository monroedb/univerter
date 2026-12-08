/**
 * Image credit lines (iteration 4.1, `creditLines`): a slide's small source line under a photo, such as
 * "Image: https://example.com/about" or "Photos: https://a.example/1, https://a.example/2". They follow "Include images":
 * with images on, each credit line is moved right after the nearest exported picture on its page (kept where it is when
 * the page has none); with images off (and in plain text) it is left out.
 *
 * A credit line holds **only** a credit label and links: URLs or linked text, separated by commas, semicolons, "and" /
 * "et" / "&". `Source:` is never a credit label (a citation stays), and a label with other words ("Image of the plant:
 * https://…") is not a credit. A paragraph whose links wrap onto following lines is one credit; a following block of
 * links only joins it when the credit ends with a separator.
 */
import { lineText, type Line } from './lines.ts';
import type { Block } from './blocks.ts';

const LABEL = /^\s*(?:\*\*)?(?:image|images|photo|photos|picture|pictures|credit|credits|image credits?|photo credits?|crédits?|crédits? photos?|crédit photo)(?:\*\*)?\s*[:\-–—]\s*/iu;
const URL = /(?:https?:\/\/|www\.)[^\s,;]+[^\s,;.)]/giu;
const LINK = '\u0001';

/** The block's text with every link (a URL or a run with a link annotation) replaced by one marker. */
function linkText(lines: readonly Line[]): string {
	let s = '';
	for (const l of lines) {
		let prevLink = false;
		let lineS = '';
		for (const sp of l.spans) {
			if (sp.href && sp.text.trim()) {
				if (!prevLink) lineS += (sp.spaceBefore || /\s$/.test(lineS) ? ' ' : lineS ? ' ' : '') + LINK;
				prevLink = true;
				continue;
			}
			prevLink = false;
			if (sp.spaceBefore && lineS && !/\s$/.test(lineS)) lineS += ' ';
			lineS += sp.text;
		}
		s += (s ? ' ' : '') + lineS;
	}
	return s.replace(URL, LINK).replace(/\s+/g, ' ').trim();
}

/** Only links after the label, with separators between them. */
const ONLY_LINKS = new RegExp(`^${LINK}(?:\\s*(?:[,;&]|\\band\\b|\\bet\\b)?\\s*${LINK})*\\s*[,;.]?$`, 'iu');
const ENDS_OPEN = /(?:[,;&]|\band|\bet)\s*$/iu;

type Lines = Extract<Block, { lines: Line[] }>;
const isText = (b: Block): b is Lines => 'lines' in b && (b.kind === 'para' || b.kind === 'item');

/**
 * PowerPoint's automatic attribution (D20, extended): "This Photo by Unknown Author is licensed under CC BY-SA-NC",
 * also Picture / Image and real author names, matched on that fixed wording only (the whole paragraph).
 */
const PPT_ATTRIBUTION = /^This (?:Photo|Picture|Image) by .{1,120}? is licensed under .{2,80}$/iu;

/** True when a block is a credit line. */
export function isCredit(b: Block): boolean {
	if (!isText(b)) return false;
	if (PPT_ATTRIBUTION.test(b.lines.map((l) => lineText(l)).join(' ').replace(/\s+/g, ' ').trim())) return true;
	const t = linkText(b.lines);
	const m = LABEL.exec(t);
	if (!m) return false;
	return ONLY_LINKS.test(t.slice(m[0].length).trim());
}

/** Links only (no label): the wrapped tail of a credit line that became a block of its own. */
function linksOnly(b: Block): boolean {
	return isText(b) && ONLY_LINKS.test(linkText(b.lines));
}

/**
 * Apply the rule to a document's blocks. `pictures`: figure ids exported as images (images on), or null (images off,
 * plain text): credits are then left out.
 */
export function placeCredits(blocks: readonly Block[], pictures: ReadonlySet<string> | null): Block[] {
	// credit groups: a credit block, plus following link-only blocks when it ends open
	const credit = new Map<number, number[]>();
	for (let i = 0; i < blocks.length; i++) {
		if (!isCredit(blocks[i]!)) continue;
		const group = [i];
		let j = i;
		while (j + 1 < blocks.length && ENDS_OPEN.test(lineText((blocks[j] as Lines).lines.at(-1)!)) && linksOnly(blocks[j + 1]!) && blocks[j + 1]!.page === blocks[i]!.page) group.push(++j);
		credit.set(i, group);
		i = j;
	}
	if (!credit.size) return blocks.slice();
	const inCredit = new Set([...credit.values()].flat());
	if (!pictures) return blocks.filter((_, i) => !inCredit.has(i));
	// images on: after the nearest exported picture on the same page
	const after = new Map<number, number[]>();
	const stay = new Set<number>();
	for (const [i, group] of credit) {
		let best = -1;
		for (let k = 0; k < blocks.length; k++) {
			const f = blocks[k]!;
			if (f.kind !== 'figure' || !f.id || !pictures.has(f.id) || f.page !== blocks[i]!.page) continue;
			if (best < 0 || Math.abs(k - i) < Math.abs(best - i)) best = k;
		}
		if (best < 0) for (const g of group) stay.add(g);
		else (after.get(best) ?? after.set(best, []).get(best)!).push(...group);
	}
	const out: Block[] = [];
	blocks.forEach((b, i) => {
		if (inCredit.has(i) && !stay.has(i)) return;
		out.push(b);
		for (const g of after.get(i) ?? []) out.push(blocks[g]!);
	});
	return out;
}
