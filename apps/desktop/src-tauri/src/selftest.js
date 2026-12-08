// In-app parity harness: drives the real UI the way a person would (src/selftest.rs). Injected only in self-test runs.
(() => {
	if (window.top !== window || window.__univerterSelftest) return;
	window.__univerterSelftest = true;
	const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);
	const log = (message) => invoke('selftest_log', { message: String(message) });
	const finish = (ok, message) => invoke('selftest_finish', { ok, message: String(message) });
	const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
	async function until(what, test, timeout) {
		const end = Date.now() + timeout;
		for (;;) {
			const v = test();
			if (v) return v;
			if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
			await sleep(100);
		}
	}
	const rows = () => [...document.querySelectorAll('[role="row"][data-status]')];
	const unsettled = () => rows().filter((r) => ['queued', 'probing', 'converting'].includes(r.dataset.status));
	const rowOf = (name) => rows().find((r) => r.querySelector(`[title="${CSS.escape(name)}"]`));
	const button = (label) => [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === label && !b.disabled);
	const ocrOffers = (name) =>
		[...(rowOf(name)?.querySelectorAll('button[aria-label]') ?? [])].filter((b) => /OCR/.test(b.getAttribute('aria-label')) && b.getAttribute('aria-label').endsWith(`: ${name}`));
	const TYPES = { pdf: 'application/pdf', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' };

	async function run() {
		await until('the page', () => document.querySelector('[data-ready]'), 30_000);
		const step = await invoke('selftest_next');
		if (!step) return finish(true, 'all scenarios done');
		const started = Date.now();
		const files = step.files.map((f) => ({ name: f.name }));
		// A native drag replays dragenter on the page: the website's own overlay ("Drop to add N files") must show.
		let sawOverlay = false;
		const watch = new MutationObserver(() => {
			if (new RegExp(`Drop to add ${files.length} files?`).test(document.body.innerText)) sawOverlay = true;
		});
		watch.observe(document.body, { subtree: true, childList: true, characterData: true });
		if (step.via === 'open') {
			await invoke('selftest_open'); // macOS sends the files back to this app, like a Dock drop
		} else if (step.via === 'drop') {
			await invoke('selftest_drop'); // the window's native drop handler, as for a mouse drop
		} else {
			const dt = new DataTransfer();
			for (const f of step.files) {
				const bytes = await invoke('selftest_file', { index: f.index });
				dt.items.add(new File([bytes], f.name, { type: TYPES[f.name.split('.').pop().toLowerCase()] ?? '' }));
			}
			const input = document.querySelector('input[type="file"][multiple]');
			input.files = dt.files;
			input.dispatchEvent(new Event('change', { bubbles: true }));
		}
		await until(`${files.length} rows`, () => rows().length === files.length, 30_000);
		await until('probing to finish', () => !rows().some((r) => r.dataset.status === 'probing'), 60_000);
		await until('"Convert all"', () => button('Convert all'), 10_000).then((b) => b.click());
		await sleep(500);
		await until('the batch', () => unsettled().length === 0, 30 * 60_000);
		const names = step.ocr === 'all' ? files.map((f) => f.name) : Array.isArray(step.ocr) ? step.ocr : [];
		let ocrRuns = 0;
		for (const name of names) {
			for (const offer of ocrOffers(name)) {
				offer.click();
				ocrRuns++;
				await sleep(500);
				await until(`OCR on ${name}`, () => unsettled().length === 0 && ocrOffers(name).length === 0, 30 * 60_000);
			}
		}
		if (Array.isArray(step.ocr) && step.ocr.length && ocrRuns < step.ocr.length) throw new Error(`expected OCR offers on ${step.ocr.join(', ')}, accepted ${ocrRuns}`);
		const failed = rows().filter((r) => r.dataset.status !== 'done');
		if (failed.length) throw new Error(`not converted: ${failed.map((r) => r.innerText.replace(/\s+/g, ' ').slice(0, 200)).join(' | ')}`);
		if (step.via === 'drop' && !sawOverlay) throw new Error('the drop overlay never appeared for a native drag');
		if (step.save === 'originals') {
			await until('"Save next to originals"', () => button('Save next to originals'), 10_000).then((b) => b.click());
			await until('the files to be saved', () => /Saved \d+ files? next to the originals/.test(document.body.innerText), 5 * 60_000);
		} else {
			await until('"Save to folder…"', () => button('Save to folder…'), 10_000).then((b) => b.click());
			await until('the files to be saved', () => /Saved \d+ files? to/.test(document.body.innerText), 5 * 60_000);
		}
		await log(`${step.name}: ${files.length} files via ${step.via}, ${ocrRuns} OCR re-run(s), converted and saved (${step.save}) in ${((Date.now() - started) / 1000).toFixed(1)} s`);
		await invoke('selftest_done');
		location.assign('/'); // fresh page and queue for the next scenario
	}
	window.addEventListener('load', () => run().catch((e) => finish(false, e?.stack || e)));
})();
