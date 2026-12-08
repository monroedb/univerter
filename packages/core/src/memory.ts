/**
 * Memory warnings: the UI warns before a file is likely too large for the device, instead of letting the tab crash.
 * Estimates come from `ConverterSpec.estimatePeakMemory`. `navigator.deviceMemory` (Chromium only) is rounded down
 * and capped at 8 GB for privacy, so it is treated as a lower bound.
 */

export type MemoryRisk = 'ok' | 'warn' | 'likely-fail';

/** 32-bit WebAssembly can address at most 4 GiB; real-world headroom is lower. */
export const WASM32_PRACTICAL_LIMIT = 3.5 * 1024 ** 3;

/** Device RAM in bytes when the browser reports it. */
export function deviceMemoryBytes(): number | undefined {
	const gb = (globalThis.navigator as (Navigator & { deviceMemory?: number }) | undefined)?.deviceMemory;
	return typeof gb === 'number' && gb > 0 ? gb * 1024 ** 3 : undefined;
}

export function assessMemory(peakBytes: number, deviceBytes: number | undefined = deviceMemoryBytes(), usesWasm = false): MemoryRisk {
	if (usesWasm && peakBytes > WASM32_PRACTICAL_LIMIT) return 'likely-fail';
	if (deviceBytes === undefined) return peakBytes > 2 * 1024 ** 3 ? 'warn' : 'ok';
	if (peakBytes > deviceBytes) return 'likely-fail';
	if (peakBytes > deviceBytes * 0.5) return 'warn';
	return 'ok';
}

/** "1.4 MB", "980 KB", "3 B": decimal units, as file managers show them. */
export function formatBytes(bytes: number): string {
	if (!Number.isFinite(bytes) || bytes < 0) return '–';
	if (bytes < 1000) return `${bytes} B`;
	const units = ['KB', 'MB', 'GB', 'TB'];
	let v = bytes;
	let u = -1;
	do {
		v /= 1000;
		u++;
	} while (v >= 1000 && u < units.length - 1);
	return `${v >= 100 ? Math.round(v) : v.toFixed(1).replace(/\.0$/, '')} ${units[u]}`;
}
