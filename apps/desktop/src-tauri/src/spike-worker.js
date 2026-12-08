const mem = (() => { try { return new WebAssembly.Memory({ initial: 1, maximum: 1, shared: true }); } catch (e) { return String(e); } })();
self.onmessage = async (e) => {
	let wrote = false;
	if (e.data && e.data.buf) { new Int32Array(e.data.buf)[0] = 42; wrote = true; }
	// CSP connect-src 'self' must stop this before any network access (and .invalid never resolves anyway).
	const fetchOut = await fetch('https://example.invalid/').then(() => 'allowed', (err) => 'blocked: ' + err);
	const evalBlocked = (() => { try { new Function('return 1')(); return false; } catch { return true; } })();
	postMessage({ evalBlocked, fetchOut, coi: self.crossOriginIsolated, sab: typeof SharedArrayBuffer, sharedMemory: typeof mem === 'object', ctorName: typeof mem === 'object' ? mem.buffer.constructor.name : mem, wrote });
};
