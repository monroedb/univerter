const FOCUSABLE =
	'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Keeps Tab / Shift+Tab inside `root` (a modal <dialog>). showModal() already makes the page inert, but browsers
 * still let Tab escape to the address bar; wrapping keeps keyboard users in the dialog until they close it.
 */
export function wrapTab(e: KeyboardEvent, root: HTMLElement) {
	if (e.key !== 'Tab' || e.altKey || e.ctrlKey || e.metaKey) return;
	const els = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null || el === document.activeElement);
	if (!els.length) return;
	const first = els[0];
	const last = els[els.length - 1];
	const a = document.activeElement;
	if (e.shiftKey && (a === first || !root.contains(a))) {
		e.preventDefault();
		last.focus();
	} else if (!e.shiftKey && (a === last || !root.contains(a))) {
		e.preventDefault();
		first.focus();
	}
}
