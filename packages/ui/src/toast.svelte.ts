/**
 * Tiny toaster store. Render one <Toaster /> near the root, then call `toaster.success("Saved")` from anywhere.
 * At most 3 toasts are visible; later ones wait their turn. Auto-dismiss timers only run while a toast is visible,
 * and pause on hover or focus (handled by the Toast component).
 */
export type ToastVariant = 'info' | 'success' | 'error';

export interface ToastItem {
	id: number;
	variant: ToastVariant;
	message: string;
	/** Optional bold first line. */
	title?: string;
	/** Milliseconds before auto-dismiss; 0 keeps it until closed. Default 5000 (errors 8000). */
	duration: number;
}

export type ToastInput = Partial<Omit<ToastItem, 'id' | 'message'>> & { message: string };

export const MAX_VISIBLE_TOASTS = 3;

class Toaster {
	items = $state<ToastItem[]>([]);
	#next = 1;

	show(input: ToastInput): number {
		const variant = input.variant ?? 'info';
		const id = this.#next++;
		this.items.push({
			id,
			variant,
			message: input.message,
			title: input.title,
			duration: input.duration ?? (variant === 'error' ? 8000 : 5000)
		});
		return id;
	}
	info(message: string, opts: Omit<ToastInput, 'message' | 'variant'> = {}) {
		return this.show({ ...opts, message, variant: 'info' });
	}
	success(message: string, opts: Omit<ToastInput, 'message' | 'variant'> = {}) {
		return this.show({ ...opts, message, variant: 'success' });
	}
	error(message: string, opts: Omit<ToastInput, 'message' | 'variant'> = {}) {
		return this.show({ ...opts, message, variant: 'error' });
	}
	dismiss(id: number) {
		const i = this.items.findIndex((t) => t.id === id);
		if (i !== -1) this.items.splice(i, 1);
	}
	clear() {
		this.items.length = 0;
	}
}

export const toaster = new Toaster();
