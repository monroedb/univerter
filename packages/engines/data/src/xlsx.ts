/**
 * Excel (.xlsx) reading with SheetJS CE. Values come straight from the cells (not their display text), so numbers
 * stay numbers, text stays text ("00123" typed as text stays "00123"), and date-formatted cells become ISO strings
 * ("2024-03-01", or "2024-03-01T14:30:00" when the format shows a time). Formula cells give their cached result.
 */
import { ConversionError } from '@univerter/core';
import { read, SSF, utils, type CellObject, type WorkBook, type WorkSheet } from 'xlsx';

export interface Sheet {
	readonly name: string;
	/** Rows as arrays of cell values (null for empty cells), trailing empty rows removed. */
	readonly rows: unknown[][];
}

export function readWorkbook(bytes: Uint8Array): WorkBook {
	if (bytes.byteLength === 0) throw new ConversionError('empty-input');
	// ZIP magic "PK": anything else is not an .xlsx (old .xls, or a renamed CSV).
	if (!(bytes[0] === 0x50 && bytes[1] === 0x4b)) {
		throw new ConversionError('unsupported-input', 'This is not an Excel .xlsx file.', { detail: 'missing ZIP signature' });
	}
	try {
		return read(bytes, { type: 'array', cellNF: true, cellDates: false, cellHTML: false, cellFormula: false, dense: false });
	} catch (e) {
		const msg = e instanceof Error ? e.message : String(e);
		if (/password|encrypt|ECMA-376|CFB/i.test(msg)) throw new ConversionError('password-protected', undefined, { detail: msg });
		throw new ConversionError('corrupt-input', undefined, { detail: msg });
	}
}

/** Sheet names in workbook order. `which: 'first'` gives the first visible sheet. */
export function sheetNames(wb: WorkBook, which: 'first' | 'all'): string[] {
	if (which === 'all') return [...wb.SheetNames];
	const meta = wb.Workbook?.Sheets ?? [];
	const visible = wb.SheetNames.find((_, i) => !meta[i]?.Hidden);
	const first = visible ?? wb.SheetNames[0];
	return first ? [first] : [];
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

/** Excel serial date → ISO string, independent of the device time zone. */
export function excelDateToIso(serial: number, date1904: boolean, withTime: boolean): string {
	const d = SSF.parse_date_code(serial, { date1904 }) as { y: number; m: number; d: number; H: number; M: number; S: number };
	const date = `${pad(d.y, 4)}-${pad(d.m)}-${pad(d.d)}`;
	if (!withTime) return date;
	return `${date}T${pad(d.H)}:${pad(d.M)}:${pad(d.S)}`;
}

function cellValue(cell: CellObject | undefined, date1904: boolean): unknown {
	if (!cell) return null;
	switch (cell.t) {
		case 'n': {
			const v = cell.v as number;
			const fmt = typeof cell.z === 'string' ? cell.z : '';
			if (fmt && SSF.is_date(fmt)) {
				const clean = fmt.replace(/\[[^\]]*\]|"[^"]*"|\\./g, '');
				const showsDate = /[dy]/i.test(clean) || /m{3,}/i.test(clean);
				const showsTime = /[hs]/i.test(clean);
				if (!showsDate && showsTime) {
					// Pure time format ("hh:mm"): keep a time of day.
					return excelDateToIso(v, date1904, true).slice(11);
				}
				return excelDateToIso(v, date1904, showsTime || v % 1 !== 0);
			}
			return v;
		}
		case 'd':
			return (cell.v as Date).toISOString();
		case 'b':
			return cell.v as boolean;
		case 'e':
			return cell.w ?? '#ERROR';
		case 's':
			return cell.v as string;
		case 'z':
			return null;
		default:
			return cell.v ?? null;
	}
}

export function sheetRows(wb: WorkBook, name: string, signal?: AbortSignal): unknown[][] {
	const ws: WorkSheet | undefined = wb.Sheets[name];
	if (!ws || !ws['!ref']) return [];
	const date1904 = Boolean(wb.Workbook?.WBProps?.date1904);
	const range = utils.decode_range(ws['!ref']);
	const rows: unknown[][] = [];
	for (let r = range.s.r; r <= range.e.r; r++) {
		if (signal?.aborted && r % 1000 === 0) throw new ConversionError('cancelled');
		const row: unknown[] = [];
		for (let c = range.s.c; c <= range.e.c; c++) {
			row.push(cellValue(ws[utils.encode_cell({ r, c })] as CellObject | undefined, date1904));
		}
		rows.push(row);
	}
	while (rows.length && rows[rows.length - 1]!.every((v) => v === null || v === '')) rows.pop();
	return rows;
}

const isBlank = (row: unknown[]) => row.every((v) => v === null || v === '');

/** Rows → array of objects keyed by the first row (blank header cells become column_N; duplicates get _2, _3). */
export function rowsToObjects(rows: unknown[][]): Record<string, unknown>[] {
	if (rows.length === 0) return [];
	const seen = new Map<string, number>();
	const header = rows[0]!.map((h, i) => {
		const base = (h === null || h === undefined || String(h).trim() === '' ? `column_${i + 1}` : String(h).trim());
		const n = (seen.get(base) ?? 0) + 1;
		seen.set(base, n);
		return n === 1 ? base : `${base}_${n}`;
	});
	return rows
		.slice(1)
		.filter((r) => !isBlank(r))
		.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? null])));
}
