const mem = (() => { try { return new WebAssembly.Memory({ initial: 1, maximum: 1, shared: true }); } catch (e) { return String(e); } })();
self.onmessage = (e) => {
	let wrote = false;
	if (e.data && e.data.buf) { new Int32Array(e.data.buf)[0] = 42; wrote = true; }
	postMessage({ coi: self.crossOriginIsolated, sab: typeof SharedArrayBuffer, sharedMemory: typeof mem === 'object', ctorName: typeof mem === 'object' ? mem.buffer.constructor.name : mem, wrote });
};
