// Desktop app glue, injected into every page of the app window before the page's own scripts (src/main.rs).
// Not part of the website build. (docs/desktop-plan.md, sections 4 and 5.3)
(() => {
	if (window.top !== window || window.__univerterDesktop) return;
	window.__univerterDesktop = true;
	const invoke = (cmd, args, options) => window.__TAURI_INTERNALS__.invoke(cmd, args, options);

	// WebKit hides the SharedArrayBuffer global in WKWebView even though the app is cross-origin isolated and shared
	// WASM memory works. Restore it (the engine worker does the same: apps/web/src/lib/engine/engine.worker.ts).
	if (typeof SharedArrayBuffer === 'undefined') {
		try {
			const ctor = new WebAssembly.Memory({ initial: 0, maximum: 0, shared: true }).buffer.constructor;
			Object.defineProperty(globalThis, 'SharedArrayBuffer', { value: ctor, writable: true, configurable: true });
		} catch {
			// not isolated
		}
	}

	// File System Access stand-ins backed by Rust (src/files.rs): "Save to folder…" and the zip's save dialog.
	const CHUNK = 8 * 1024 * 1024; // bytes per IPC call: large writes stay fast, memory stays flat
	const fail = (name, message) => new DOMException(message, name);
	const join = (dir, name) => (dir ? `${dir}/${name}` : name);

	const toBytes = async (chunk) => {
		if (chunk instanceof Uint8Array) return chunk;
		if (chunk instanceof ArrayBuffer) return new Uint8Array(chunk);
		if (ArrayBuffer.isView(chunk)) return new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength);
		if (chunk instanceof Blob) return new Uint8Array(await chunk.arrayBuffer());
		if (typeof chunk === 'string') return new TextEncoder().encode(chunk);
		if (chunk && chunk.type === 'write') return toBytes(chunk.data);
		throw new TypeError('Unsupported chunk');
	};

	function nativeWritable(open) {
		let id;
		let parts = [];
		let size = 0;
		const send = (bytes) => invoke('file_write', bytes, { headers: { 'x-univerter-file': String(id) } });
		const flush = async () => {
			if (!size) return;
			const all = parts.length === 1 ? parts[0] : new Uint8Array(size);
			if (parts.length > 1) {
				let at = 0;
				for (const p of parts) all.set(p, at), (at += p.byteLength);
			}
			parts = [];
			size = 0;
			await send(all);
		};
		return new WritableStream({
			async start() {
				id = await open();
			},
			async write(chunk) {
				const bytes = await toBytes(chunk);
				// Copy: the caller may reuse its buffer after write() resolves.
				parts.push(bytes.slice());
				size += bytes.byteLength;
				if (size >= CHUNK) await flush();
			},
			async close() {
				await flush();
				await invoke('file_close', { id });
			},
			async abort() {
				if (id !== undefined) await invoke('file_abort', { id });
			}
		});
	}

	class NativeFile {
		kind = 'file';
		constructor(name, open) {
			this.name = name;
			this.open = open;
		}
		async createWritable() {
			return nativeWritable(this.open);
		}
	}

	class NativeFolder {
		kind = 'directory';
		constructor(rootId, path, name) {
			this.rootId = rootId;
			this.path = path;
			this.name = name;
		}
		async getDirectoryHandle(name, { create = false } = {}) {
			const path = join(this.path, name);
			const kind = await invoke('fs_kind', { rootId: this.rootId, path });
			if (kind === 'file') throw fail('TypeMismatchError', `${name} is a file`);
			if (!kind) {
				if (!create) throw fail('NotFoundError', `${name} not found`);
				await invoke('fs_mkdir', { rootId: this.rootId, path });
			}
			return new NativeFolder(this.rootId, path, name);
		}
		async getFileHandle(name, { create = false } = {}) {
			const path = join(this.path, name);
			const kind = await invoke('fs_kind', { rootId: this.rootId, path });
			if (kind === 'dir') throw fail('TypeMismatchError', `${name} is a folder`);
			if (!kind && !create) throw fail('NotFoundError', `${name} not found`);
			return new NativeFile(name, () => invoke('file_create', { rootId: this.rootId, path }));
		}
	}

	window.showDirectoryPicker = async () => {
		const picked = await invoke('pick_folder');
		if (!picked) throw fail('AbortError', 'The user aborted a request.');
		return new NativeFolder(picked.id, '', picked.name);
	};
	window.showSaveFilePicker = async (options = {}) => {
		const picked = await invoke('pick_save_file', { suggestedName: options.suggestedName || 'Untitled' });
		if (!picked) throw fail('AbortError', 'The user aborted a request.');
		return new NativeFile(picked.name, () => invoke('file_create_target', { targetId: picked.id }));
	};
})();
