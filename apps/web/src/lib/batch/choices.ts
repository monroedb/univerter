/**
 * The choices the batch panel and the Settings panel both offer, so the two always show the same values:
 * output formats per input format, and "Files at once".
 */
import { FORMATS, type FormatId } from '@univerter/core';
import type { Option } from '@univerter/ui';
import { registry } from '../registry';

/** Files converted at once when nothing is chosen: one fewer than the device's cores. */
export function defaultCores(): number {
	return Math.max(1, (globalThis.navigator?.hardwareConcurrency ?? 2) - 1);
}

/** "Files at once": Automatic, then 1 … max(8, 2 × cores). The value is "auto" or a number as text. */
export function concurrencyOptions(cores: number): Option[] {
	return [
		{ value: 'auto', label: `Automatic (${cores})` },
		...Array.from({ length: Math.max(8, cores * 2) }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))
	];
}

/** Menu label for a converter: its output format, or the converter's own label when that is ambiguous or hidden. */
export function targetOptions(format: FormatId): Option[] {
	const specs = registry.convertersFor(format);
	const seen = new Map<FormatId, number>();
	for (const s of specs) seen.set(s.to, (seen.get(s.to) ?? 0) + 1);
	return specs.map((s) => ({ value: s.id, label: s.hidden || seen.get(s.to)! > 1 ? s.label : FORMATS[s.to].label }));
}
