/** Something the default fuzzy filter can score. */
export interface Searchable {
	label: string;
	keywords?: string[];
}

/**
 * Scores `query` against `text` as a case-insensitive subsequence. Higher is better, -1 means no match.
 * Rewards prefix and word-start hits and consecutive runs; cheap enough for a few hundred items per keystroke.
 */
export function fuzzyScore(query: string, text: string): number {
	const q = query.toLowerCase().replace(/\s+/g, ' ').trim();
	if (!q) return 0;
	const t = text.toLowerCase();
	const direct = t.indexOf(q);
	if (direct === 0) return 1000 - t.length;
	if (direct > 0) return 800 - direct - t.length * 0.1 + (/[\s\-_./→>]/.test(t[direct - 1]) ? 100 : 0);
	let score = 0;
	let ti = 0;
	let run = 0;
	for (const ch of q) {
		if (ch === ' ') continue;
		const found = t.indexOf(ch, ti);
		if (found === -1) return -1;
		run = found === ti ? run + 1 : 0;
		score += 1 + run * 2 + (found === 0 || /[\s\-_./→>]/.test(t[found - 1]) ? 4 : 0);
		ti = found + 1;
	}
	return score;
}

/** Default CommandPalette filter: best of label and keywords, sorted by score (stable). Empty query returns the input. */
export function fuzzyFilter<T extends Searchable>(items: readonly T[], query: string): T[] {
	if (!query.trim()) return items.slice();
	const scored: { item: T; score: number; i: number }[] = [];
	items.forEach((item, i) => {
		let best = fuzzyScore(query, item.label);
		for (const k of item.keywords ?? []) best = Math.max(best, fuzzyScore(query, k) - 5);
		if (best >= 0) scored.push({ item, score: best, i });
	});
	scored.sort((a, b) => b.score - a.score || a.i - b.i);
	return scored.map((s) => s.item);
}
