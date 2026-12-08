/**
 * Dev-only test converter. Registered only when `import.meta.env.DEV`, so it
 * never ships. It accepts every format and lets you exercise the whole batch flow (queue, progress, cancel,
 * failures, multi-file outputs, Download all .zip, Save to folder) before the real engines exist.
 * Hidden: no /convert/ route, not in search or category pages, but offered in each row's "convert to" menu.
 */
import { defineConverter, FORMAT_IDS, type AnyConverterSpec } from '@univerter/core';

export const devCopy = defineConverter({
	id: 'dev-copy',
	label: 'Dev: test conversion',
	description: 'Fake converter for testing the batch flow. Dev builds only.',
	category: 'documents',
	from: FORMAT_IDS.filter((f) => f !== 'zip'),
	to: 'txt',
	hidden: true,
	options: {
		fields: [
			{ kind: 'number', id: 'seconds', label: 'Takes', default: 1.5, min: 0, max: 60, step: 0.5, unit: 's', control: 'input' },
			{
				kind: 'select',
				id: 'outcome',
				label: 'Outcome',
				default: 'by-name',
				help: 'By file name: "fail" → damaged, "locked" → password, "crash" → error, "multi" → several files, "slow" → 20× longer, "suggest" → a one-click follow-up, "warn" / "warnmany" → warnings, "hang" → never finishes (stall watchdog). Checked before converting: "damaged", "alien", "oldbrowser" → unsupported, "huge" → memory warning.',
				choices: [
					{ value: 'by-name', label: 'By file name' },
					{ value: 'ok', label: 'Succeeds (one file)' },
					{ value: 'multi', label: 'Succeeds (several files)' },
					{ value: 'corrupt', label: 'Fails: damaged file' },
					{ value: 'password', label: 'Fails: password-protected' },
					{ value: 'throw', label: 'Fails: unexpected error' },
					{ value: 'random', label: 'Random (1 in 4 fails)' }
				]
			}
		]
	},
	engine: () => import('./dev-engine').then((m) => m.devEngine)
});

export const devSpecs: readonly AnyConverterSpec[] = [devCopy];
