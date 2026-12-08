/** Splits a file name so CSS can truncate the middle: the head shrinks with an ellipsis, the tail (last chars + extension) stays. */
export function splitForMiddleTruncate(name: string, tail = 10): [string, string] {
	if (name.length <= tail + 4) return [name, ''];
	const dot = name.lastIndexOf('.');
	const keep = dot > 0 && name.length - dot <= 8 ? Math.max(tail, name.length - dot + 4) : tail;
	return [name.slice(0, name.length - keep), name.slice(name.length - keep)];
}
