/**
 * Runs inside a Web Worker. The app's worker entry is three lines:
 *
 *   import { exposeEngineHost } from '@univerter/core/worker-runtime';
 *   import { registry } from '#lib/registry';
 *   exposeEngineHost(registry);
 *
 * The registry only holds light specs; each engine is a dynamic import, so the bundler code-splits engines into
 * their own chunks and a worker downloads an engine the first time it's needed (then the service worker caches it).
 */
import * as Comlink from 'comlink';
import { EngineHost, type ProbeResult, type ProgressFn, type RunRequest, type RunResult } from './engine-host.ts';
import type { Registry } from './registry.ts';

/** The API a worker exposes to the pool over Comlink. */
export interface EngineHostApi {
	run(req: RunRequest, onProgress: ProgressFn): Promise<RunResult>;
	probe(req: RunRequest): Promise<ProbeResult>;
	cancel(jobId: string): boolean;
	ping(): 'pong';
}

export function createEngineHostApi(registry: Registry): EngineHostApi {
	const host = new EngineHost(registry);
	return {
		async run(req, onProgress) {
			try {
				// onProgress is a Comlink proxy: each call is a fire-and-forget message to the main thread.
				return await host.run(req, (f, label) => void onProgress(f, label));
			} finally {
				(onProgress as unknown as Partial<Record<symbol, () => void>>)[Comlink.releaseProxy]?.();
			}
		},
		probe: (req) => host.probe(req),
		cancel: (jobId) => host.cancel(jobId),
		ping: () => 'pong'
	};
}

/** Expose the engine host on `endpoint` (defaults to the worker's global scope). */
export function exposeEngineHost(registry: Registry, endpoint?: Comlink.Endpoint): void {
	Comlink.expose(createEngineHostApi(registry), endpoint ?? (globalThis as unknown as Comlink.Endpoint));
}
