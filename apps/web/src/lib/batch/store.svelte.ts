/**
 * One BatchController per tab, shared by every page (home and tool pages), so the queue survives client-side
 * navigation. Created lazily in the browser by the first page or drop that needs it; never during prerendering.
 */
import { BatchController } from './batch.svelte';

let current = $state.raw<BatchController | undefined>();

export const batchStore = {
	/** The controller, once something has created it. Reactive. */
	get current(): BatchController | undefined {
		return current;
	},
	/** The controller, created on first use. Browser only. */
	ensure(): BatchController {
		if (!current) current = new BatchController();
		return current;
	}
};
