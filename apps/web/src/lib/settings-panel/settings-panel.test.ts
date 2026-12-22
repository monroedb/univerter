import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FormatId } from '@univerter/core';
import { registry } from '../registry';
import { loadSettings, SETTINGS_KEY, updateSettings, watchSettings } from '../settings';
import { clearRecent, loadRecent, pushRecent, RECENT_KEY } from '../recent';
import { targetOptions } from '../batch/choices';
import { entries, formatGroups, search, sectionsFor } from './model';
import * as act from './actions';

/** A Map-backed localStorage for the duration of each test (Node has none without a file). */
function fakeStorage(): Storage {
	const m = new Map<string, string>();
	return {
		get length() {
			return m.size;
		},
		key: (i) => [...m.keys()][i] ?? null,
		getItem: (k) => m.get(k) ?? null,
		setItem: (k, v) => void m.set(k, String(v)),
		removeItem: (k) => void m.delete(k),
		clear: () => m.clear()
	};
}

beforeEach(() => {
	Object.defineProperty(globalThis, 'localStorage', { value: fakeStorage(), configurable: true, writable: true });
});
afterEach(() => {
	Reflect.deleteProperty(globalThis, 'localStorage');
});

const groups = formatGroups((f) => registry.convertersFor(f), registry.acceptedFormats());

describe('settings panel: sections and search', () => {
	it('shows Updates in the Mac app only, and the Mac app link on the website only', () => {
		expect(sectionsFor(false).map((s) => s.id)).toEqual(['general', 'formats', 'appearance', 'privacy', 'about']);
		expect(sectionsFor(true).map((s) => s.id)).toEqual(['general', 'formats', 'appearance', 'privacy', 'updates', 'about']);
		const web = entries({ desktop: false, groups }).map((e) => e.id);
		const app = entries({ desktop: true, groups }).map((e) => e.id);
		expect(web).toContain('mac-app');
		expect(web).not.toContain('auto-updates');
		expect(app).toEqual(expect.arrayContaining(['auto-updates', 'check-now']));
		expect(app).not.toContain('mac-app');
		expect(new Set(app).size).toBe(app.length);
	});

	it('lists only file types with a choice of output, grouped by category', () => {
		const formats = groups.flatMap((g) => g.formats);
		expect(formats).toEqual(expect.arrayContaining(['heic', 'pdf', 'png', 'mp4']));
		for (const f of formats) expect(targetOptions(f).length, f).toBeGreaterThan(1);
		expect(groups.map((g) => g.label)).toEqual(['Documents', 'Images', 'Audio', 'Video', 'Data']);
	});

	it('search matches names and descriptions, every word, ignoring case and accents', () => {
		const list = entries({ desktop: false, groups });
		expect(search(list, '')).toEqual([]);
		expect(search(list, 'files AT once').map((e) => e.id)).toEqual(['concurrency']);
		expect(search(list, 'memory').map((e) => e.id)).toEqual(['concurrency']); // description only
		expect(search(list, 'heic').map((e) => e.id)).toEqual(['format:heic']);
		expect(search(list, 'thème').map((e) => e.id)).toEqual(['theme']);
		expect(search(list, 'download each').map((e) => e.id)).toEqual(['auto-download']);
		expect(search(list, 'zzz nothing')).toEqual([]);
	});
});

describe('settings panel: actions', () => {
	it('without a batch, changes go straight to storage and listeners hear them', () => {
		const heard = vi.fn();
		const stop = watchSettings(heard);
		act.setAutoDownload(undefined, true);
		act.setConcurrency(undefined, 3);
		act.setFormatTarget(undefined, 'heic' as FormatId, 'heic-to-png');
		expect(loadSettings()).toMatchObject({ autoDownload: true, concurrency: 3, defaultTargets: { heic: 'heic-to-png' } });
		act.setFormatTarget(undefined, 'heic' as FormatId, undefined);
		expect(loadSettings().defaultTargets).toEqual({});
		expect(heard).toHaveBeenCalledTimes(4);
		stop();
		act.setAutoDownload(undefined, false);
		expect(heard).toHaveBeenCalledTimes(4);
	});

	it('with a batch, changes go through the batch controller', () => {
		const batch = { setAutoDownload: vi.fn(), setConcurrency: vi.fn(), rememberTarget: vi.fn(), forgetTargets: vi.fn(), resetOptions: vi.fn() };
		act.setAutoDownload(batch, true);
		act.setConcurrency(batch, null);
		act.setFormatTarget(batch, 'pdf' as FormatId, 'pdf-to-txt');
		act.resetConverterOptions(batch);
		expect(batch.setAutoDownload).toHaveBeenCalledWith(true);
		expect(batch.setConcurrency).toHaveBeenCalledWith(null);
		expect(batch.rememberTarget).toHaveBeenCalledWith('pdf', 'pdf-to-txt');
		expect(batch.resetOptions).toHaveBeenCalled();
	});

	it('Restore defaults resets General, Formats and Appearance, and keeps recent converters', () => {
		updateSettings((s) => {
			s.autoDownload = true;
			s.concurrency = 2;
			s.defaultTargets = { pdf: 'pdf-to-txt' };
			s.options = { 'png-to-jpg': { quality: 50 } };
		});
		pushRecent('heic-to-jpg');
		const setTheme = vi.fn();
		act.restoreDefaults(undefined, setTheme);
		expect(loadSettings()).toEqual({ defaultTargets: {}, concurrency: null, autoDownload: false, options: {} });
		expect(setTheme).toHaveBeenCalledWith('system');
		expect(loadRecent()).toEqual(['heic-to-jpg']);
		expect(localStorage.getItem(SETTINGS_KEY)).not.toBeNull();
	});

	it('Clear recent converters empties the list and nothing else', () => {
		updateSettings((s) => void (s.autoDownload = true));
		pushRecent('heic-to-jpg', 'pdf-to-md');
		clearRecent();
		expect(loadRecent()).toEqual([]);
		expect(localStorage.getItem(RECENT_KEY)).toBeNull();
		expect(loadSettings().autoDownload).toBe(true);
	});
});
