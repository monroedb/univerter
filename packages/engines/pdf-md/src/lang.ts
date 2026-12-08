/**
 * Language for the spacing tidy (D17): French typesetting puts a space (often a no-break space) before `? ! : ;`,
 * so French text keeps it; other text loses an ordinary space there.
 *
 * Order of evidence, cheapest and surest first:
 *  1. a language declared on the paragraph's structure element (`/Lang` in the structure tree);
 *  2. the paragraph's own words: French and English function words, plus French-only letters and « »;
 *  3. the document default: the catalog `/Lang`, else the same word count over the whole document.
 * A paragraph's own clear signal overrides the default (a French quote in an English deck keeps its spaces, an
 * English line in a French document is tidied). Short paragraphs (under `MIN_WORDS` words) follow the default, and
 * accented letters alone never decide: "café" or "Montréal" do not make an English sentence French.
 */

export const FR_WORDS = new Set(['le', 'la', 'les', 'des', 'du', 'une', 'est', 'et', 'pour', 'que', 'qui', 'dans', 'avec', 'sur', 'pas', 'ce', 'cette', 'nous', 'vous', 'au', 'aux', 'un', 'il', 'elle', 'sont', 'mais', 'ou', 'où', 'leur', 'ces', 'son', 'sa', 'ses', 'par', 'plus', 'tout', 'été', 'être', 'avons', 'avez', 'parce']);
export const EN_WORDS = new Set(['the', 'and', 'of', 'to', 'is', 'in', 'that', 'for', 'with', 'on', 'are', 'this', 'be', 'it', 'as', 'by', 'at', 'from', 'or', 'not', 'which', 'an', 'was', 'were', 'will', 'you', 'we', 'can', 'have', 'has', 'they', 'their', 'what', 'did', 'does', 'how', 'why', 'when', 'there', 'would', 'should', 'into', 'than', 'then', 'these', 'those']);
const FR_MARKS = /[éèêàùçœ«»]/g;
/** Paragraphs shorter than this follow the document default. */
export const MIN_WORDS = 5;

export interface LangVotes {
	fr: number;
	en: number;
	words: number;
	/** French-only letters and guillemets. */
	marks: number;
}

/** Count French / English function words and French-only marks in a text. */
export function langVotes(text: string): LangVotes {
	const words = text.toLowerCase().match(/[\p{L}’']+/gu) ?? [];
	let fr = 0;
	let en = 0;
	for (const raw of words) {
		// elisions: l’ancienne, s’allongent, qu’il → the article / pronoun counts
		const w = raw.replace(/^[ldjmnstc]['’]|^qu['’]/, (m) => {
			fr++;
			return '';
		});
		if (FR_WORDS.has(w)) fr++;
		if (EN_WORDS.has(w)) en++;
	}
	return { fr, en, words: words.length, marks: (text.match(FR_MARKS) ?? []).length };
}

/** A clear vote: 'fr', 'en' (any non-French), or null when the text says too little. */
export function voteOf(v: LangVotes): 'fr' | 'en' | null {
	if (v.words < MIN_WORDS) return null;
	// accents add weight only next to French function words (a loanword or a place name alone never decides)
	const fr = v.fr + (v.fr >= 1 ? Math.min(2, v.marks * 0.5) : 0);
	if (fr >= 2 && fr > 1.5 * v.en) return 'fr';
	if (v.en >= 2 && v.en > 1.5 * fr) return 'en';
	return null;
}

/** BCP 47 tag → French or not (undefined for no / empty tag). */
export function declaredFrench(tag: string | undefined | null): boolean | undefined {
	if (!tag || !tag.trim()) return undefined;
	return /^fr(?:-|$)/i.test(tag.trim());
}

/** Document default: the declared language, else a vote over all of the document's text. */
export function documentFrench(declared: string | undefined | null, texts: Iterable<string>): boolean {
	const d = declaredFrench(declared);
	if (d !== undefined) return d;
	const v: LangVotes = { fr: 0, en: 0, words: 0, marks: 0 };
	for (const t of texts) {
		const x = langVotes(t);
		v.fr += x.fr;
		v.en += x.en;
		v.words += x.words;
		v.marks += x.marks;
	}
	return voteOf(v) === 'fr';
}

/** Is this paragraph French? Its declared language, then its own clear vote, then the document default. */
export function paragraphFrench(text: string, declared: string | undefined, docFrench: boolean): boolean {
	const d = declaredFrench(declared);
	if (d !== undefined) return d;
	const v = voteOf(langVotes(text));
	return v === null ? docFrench : v === 'fr';
}
