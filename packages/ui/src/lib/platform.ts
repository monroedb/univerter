/** True on Apple platforms, where the command key is ⌘. Browser only; returns false during prerender. */
export function isApplePlatform(): boolean {
	if (typeof navigator === 'undefined') return false;
	const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
	const p = nav.userAgentData?.platform ?? navigator.platform ?? '';
	return /mac|iphone|ipad|ipod/i.test(p);
}
