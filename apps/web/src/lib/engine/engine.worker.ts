// Engine worker: exposes the engine host over Comlink. Engines are loaded lazily, inside the worker.
import { exposeEngineHost } from '@univerter/core/worker-runtime';
import { registry } from '../registry';

// Desktop app only (compiled out of the website build): WKWebView isolates the app and shared WASM memory works, but
// WebKit hides the SharedArrayBuffer global there, so threaded WASM (the AVIF encoder) would silently fall back to one
// thread. Restore the global from a shared memory's buffer. Engines load lazily, so this runs before any of them.
// (docs/desktop-plan.md, "Phase 0 results")
if (__UNIVERTER_DESKTOP__ && typeof SharedArrayBuffer === 'undefined') {
	try {
		const ctor = new WebAssembly.Memory({ initial: 0, maximum: 0, shared: true }).buffer.constructor;
		Object.defineProperty(globalThis, 'SharedArrayBuffer', { value: ctor, writable: true, configurable: true });
	} catch {
		// not isolated: threaded WASM stays off, as on the website without isolation
	}
}

exposeEngineHost(registry);
