/**
 * The app's executor: a Web Worker pool for normal engines plus the main thread for DOM-only ones.
 * Created lazily in the browser (never during prerendering).
 */
import { MainThreadExecutor, RoutingExecutor, WorkerPool, defaultConcurrency } from '@univerter/core';
import { registry } from '../registry';

let pool: WorkerPool | undefined;
let executor: RoutingExecutor | undefined;

export function getExecutor(): RoutingExecutor {
	if (!executor) {
		pool = new WorkerPool({
			createWorker: () =>
				new Worker(new URL('./engine.worker.ts', import.meta.url), { type: 'module', name: 'univerter-engine' }),
			concurrency: defaultConcurrency()
		});
		executor = new RoutingExecutor(registry, pool, new MainThreadExecutor(registry, 1));
	}
	return executor;
}

/** Settings override for how many files convert at once. */
export function setConcurrency(n: number): void {
	getExecutor();
	pool!.setConcurrency(n);
}
