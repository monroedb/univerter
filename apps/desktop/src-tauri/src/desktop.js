// Desktop app glue, injected into every page of the app window before the page's own scripts (src/main.rs).
// Not part of the website build. (docs/desktop.md, "WebKit specifics" and "Saving")
(() => {
	if (window.top !== window || window.__univerterDesktop) return;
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

	// Files handed over by macOS (Dock, Open With, File → Open…): src/opened.rs keeps them until a batch panel is on
	// the page (it calls attach() when it mounts), then they go through the same add() as a drop. The page only gets
	// a number per file; `sources` remembers it for "Save next to originals".
	const TYPES = {
		pdf: 'application/pdf', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
		docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
		xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', html: 'text/html', htm: 'text/html',
		md: 'text/markdown', txt: 'text/plain', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp',
		avif: 'image/avif', heic: 'image/heic', heif: 'image/heif', gif: 'image/gif', bmp: 'image/bmp', svg: 'image/svg+xml',
		mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', flac: 'audio/flac', m4a: 'audio/x-m4a', mp4: 'video/mp4',
		mov: 'video/quicktime', webm: 'video/webm', csv: 'text/csv', json: 'application/json', xml: 'application/xml',
		yaml: 'application/yaml', yml: 'application/yaml', zip: 'application/zip'
	};
	const sources = new WeakMap();
	let addFiles = null;
	let pulling = Promise.resolve();
	let fallback = null;

	function pullOpened() {
		pulling = pulling.then(async () => {
			if (!addFiles) {
				// No batch panel on this page (e.g. Privacy): go to the home page, which has one; files keep waiting.
				clearTimeout(fallback);
				fallback = setTimeout(() => addFiles || location.assign('/'), 1500);
				return;
			}
			const list = await invoke('take_opened_files');
			if (!list.length) return;
			const picked = [];
			for (const f of list) {
				const bytes = await invoke('read_opened_file', { token: f.token });
				const ext = f.name.includes('.') ? f.name.split('.').pop().toLowerCase() : '';
				const file = new File([bytes], f.name, { type: TYPES[ext] ?? '', lastModified: f.last_modified });
				sources.set(file, f.token);
				picked.push({ file, relativePath: f.relative_path });
			}
			addFiles(picked);
		}).catch((e) => console.error('Univerter: opening files failed', e));
	}

	// Native drag and drop (src/main.rs, on_drag_drop): the browser's own drag events don't reach the page, so replay
	// enter/leave for the website's drop overlay, with N placeholder entries so it can say "Drop to add N files".
	// The files themselves arrive through pullOpened, with their paths known.
	let dragDepth = 0;
	function dragEnter(count) {
		const dt = new DataTransfer();
		for (let i = 0; i < count; i++) dt.items.add(new File([], `file-${i}`));
		dragDepth++;
		window.dispatchEvent(new DragEvent('dragenter', { dataTransfer: dt, bubbles: true, cancelable: true }));
	}
	function dragLeave() {
		for (; dragDepth > 0; dragDepth--) window.dispatchEvent(new DragEvent('dragleave', { bubbles: true, cancelable: true }));
	}

	window.__univerterDesktop = {
		pullOpened,
		dragEnter,
		dragLeave,
		/** A batch panel mounted: opened files go to `add`. Returns the detach function. */
		attach(add) {
			addFiles = add;
			pullOpened();
			return () => {
				if (addFiles === add) addFiles = null;
			};
		},
		/** True for files that came from a known place on disk (Dock, Open With, ⌘O). */
		hasSource: (file) => sources.has(file),
		/** The original's folder, writable through the same stand-in as "Save to folder…". */
		async sourceFolder(file) {
			const token = sources.get(file);
			if (token === undefined) throw fail('NotFoundError', 'This file has no original on disk.');
			const picked = await invoke('source_folder', { token });
			return new NativeFolder(picked.id, '', picked.name);
		}
	};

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
