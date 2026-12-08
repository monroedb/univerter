// WKWebView capability report (docs/desktop.md, "WebKit specifics"): runs once in the main window after the page loads and reports what
// the web platform offers inside WKWebView. Only injected when UNIVERTER_SPIKE=1. The URL-worker probe needs
// src/spike-worker.js copied to <frontendDist>/_app/__spike-worker.js before the build (assets are embedded at compile time).
// The results are summarised in docs/desktop.md, "WebKit specifics".
(function () {
	if (window.top !== window || window.__univerterSpike) return;
	window.__univerterSpike = true;
	const timeout = (ms) => new Promise((r) => setTimeout(() => r('timeout'), ms));
	const head = async (path) => {
		try {
			const res = await fetch(path);
			const h = { status: res.status };
			for (const k of ['content-type', 'cross-origin-opener-policy', 'cross-origin-embedder-policy', 'cross-origin-resource-policy', 'content-security-policy']) h[k] = res.headers.get(k);
			return h;
		} catch (e) {
			return String(e);
		}
	};
	window.addEventListener('load', async () => {
		const r = { href: location.href, origin: location.origin, ua: navigator.userAgent, secure: isSecureContext, coi: self.crossOriginIsolated, sab: typeof SharedArrayBuffer, cores: navigator.hardwareConcurrency };
		try { new WebAssembly.Memory({ initial: 1, maximum: 1, shared: true }); r.sharedMemory = true; } catch (e) { r.sharedMemory = String(e); }
		r.webcodecs = { VideoDecoder: typeof VideoDecoder, VideoEncoder: typeof VideoEncoder, AudioDecoder: typeof AudioDecoder, AudioEncoder: typeof AudioEncoder };
		r.fsAccess = { showDirectoryPicker: typeof showDirectoryPicker, showSaveFilePicker: typeof showSaveFilePicker };
		r.serviceWorker = 'serviceWorker' in navigator;
		r.headers = {
			page: await head('/'),
			convertPage: await head('/convert/pdf-to-markdown/'),
			mjs: await head('/engines/pdfjs/pdf.worker.min.mjs'),
			workerScript: await head('/_app/__spike-worker.js'),
			wasm: await head('/engines/pdfjs/wasm/openjpeg.wasm'),
			traineddata: await head('/engines/tesseract/lang/eng.traineddata.gz'),
			missing: await head('/no-such-file.js')
		};
		try { await WebAssembly.compileStreaming(fetch('/engines/pdfjs/wasm/openjpeg.wasm')); r.wasmStreaming = true; } catch (e) { r.wasmStreaming = String(e); }
		// A module worker (blob) that starts a nested worker; both report isolation from inside.
		const inner = `postMessage({ coi: self.crossOriginIsolated, sab: typeof SharedArrayBuffer, shared: (() => { try { new WebAssembly.Memory({ initial: 1, maximum: 1, shared: true }); return true } catch (e) { return String(e) } })() });`;
		const outer = `const inner = ${JSON.stringify(inner)};
			const me = { coi: self.crossOriginIsolated, sab: typeof SharedArrayBuffer };
			try {
				const w = new Worker(URL.createObjectURL(new Blob([inner], { type: 'text/javascript' })), { type: 'module' });
				w.onmessage = (e) => postMessage({ outer: me, nested: e.data });
				w.onerror = (e) => postMessage({ outer: me, nested: 'error: ' + (e.message || 'load failed') });
			} catch (e) { postMessage({ outer: me, nested: String(e) }); }`;
		r.workers = await Promise.race([
			new Promise((res) => {
				const w = new Worker(URL.createObjectURL(new Blob([outer], { type: 'text/javascript' })), { type: 'module' });
				w.onmessage = (e) => res(e.data);
				w.onerror = (e) => res('error: ' + (e.message || 'load failed'));
			}),
			timeout(5000)
		]);
		// The real pdf.js worker (.mjs, module worker from a same-origin URL): any message means it loaded and started.
		r.pdfjsWorker = await Promise.race([
			new Promise((res) => {
				const w = new Worker('/engines/pdfjs/pdf.worker.min.mjs', { type: 'module' });
				w.onmessage = (e) => res({ started: true, first: typeof e.data === 'object' ? Object.keys(e.data).join(',') : String(e.data) });
				w.onerror = (e) => res('error: ' + (e.message || 'load failed'));
			}),
			timeout(5000)
		]);
		// A module worker from a real same-origin URL (like the engines' workers), and passing shared memory to it.
		r.urlWorker = await Promise.race([
			new Promise((res) => {
				const w = new Worker('/_app/__spike-worker.js', { type: 'module' });
				let buf = null;
				try { buf = new WebAssembly.Memory({ initial: 1, maximum: 1, shared: true }).buffer; } catch {}
				w.onmessage = (e) => res({ ...e.data, pageSawWrite: buf ? new Int32Array(buf)[0] === 42 : 'no shared buffer' });
				w.onerror = (e) => res('error: ' + (e.message || 'load failed'));
				try { w.postMessage({ buf }); } catch (e) { res('postMessage of shared buffer failed: ' + e); }
			}),
			timeout(5000)
		]);
		try {
			const Ctor = new WebAssembly.Memory({ initial: 1, maximum: 1, shared: true }).buffer.constructor;
			r.sabCtorViaMemory = { name: Ctor.name, construct: new Ctor(8).byteLength === 8 };
			new MessageChannel().port1.postMessage(new Ctor(1));
			r.sabCtorViaMemory.postMessage = true;
		} catch (e) { r.sabCtorViaMemory = { error: String(e) }; }
		// <a download> of a Blob: does WKWebView do anything with it? (Reported by Rust if a download event fires.)
		r.appWindowSize = [innerWidth, innerHeight];
		window.__TAURI_INTERNALS__.invoke('spike_report', { report: r });
	});
})();
