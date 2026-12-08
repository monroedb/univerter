#!/usr/bin/env node
/**
 * Builds the binary data fixtures (the text ones are hand-written): run `node fixtures/data/public/src/build.mjs`.
 * - workbook.xlsx: written with SheetJS CE (three sheets, dates, times, leading-zero text, a formula, a hidden sheet)
 * - people-utf16le.csv: tab-separated, UTF-16LE with BOM (what Excel's "Unicode Text" export produces)
 * - people-utf16le-nobom.csv: the same without a BOM
 * - legacy-windows1252.csv: Windows-1252 bytes (old Excel "CSV" export on Windows)
 */
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as XLSX from 'xlsx';

const out = join(dirname(fileURLToPath(import.meta.url)), '..');
const serial = (y, m, d, hh = 0, mm = 0) => (Date.UTC(y, m - 1, d, hh, mm) - Date.UTC(1899, 11, 30)) / 86400000;

const people = XLSX.utils.aoa_to_sheet([
	['id', 'name', 'born', 'score', 'member', 'last_login', 'double_score'],
	['00123', 'Ana Souza', null, 91.5, true, null, null],
	['00456', 'Bjørn Ek', null, 78, false, null, null],
	['1001', 'Chen Wei', null, 100, true, null, null]
]);
const dates = [serial(1990, 5, 17), serial(1985, 12, 1), serial(2000, 2, 29)];
const logins = [serial(2024, 3, 1, 14, 30), serial(2024, 1, 2, 8, 5), serial(2023, 12, 31, 23, 59)];
for (let i = 0; i < 3; i++) {
	people[`C${i + 2}`] = { t: 'n', v: dates[i], z: 'yyyy-mm-dd' };
	people[`F${i + 2}`] = { t: 'n', v: logins[i], z: 'yyyy-mm-dd hh:mm' };
	people[`G${i + 2}`] = { t: 'n', v: [91.5, 78, 100][i] * 2, f: `D${i + 2}*2` };
}
const totals = XLSX.utils.aoa_to_sheet([
	['quarter', 'revenue', 'start'],
	['Q1', 1200.5, null],
	['Q2', 980, null],
	[],
	['Total', 2180.5, null]
]);
totals.C2 = { t: 'n', v: serial(2024, 1, 1), z: 'd mmm yyyy' };
totals.C3 = { t: 'n', v: serial(2024, 4, 1), z: 'd mmm yyyy' };
const hidden = XLSX.utils.aoa_to_sheet([['secret'], ['lookup']]);

const wb = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(wb, people, 'People');
XLSX.utils.book_append_sheet(wb, totals, 'Totals');
XLSX.utils.book_append_sheet(wb, hidden, 'Lookup');
wb.Workbook = { Sheets: [{ Hidden: 0 }, { Hidden: 0 }, { Hidden: 1 }] };
writeFileSync(join(out, 'workbook.xlsx'), XLSX.write(wb, { type: 'buffer', bookType: 'xlsx', compression: true }));

const tsv = 'id\tname\tcity\n00123\tAna Souza\tSão Paulo\n1001\tChen Wei\t北京\n';
writeFileSync(join(out, 'people-utf16le.csv'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(tsv, 'utf16le')]));
writeFileSync(join(out, 'people-utf16le-nobom.csv'), Buffer.from(tsv, 'utf16le'));
writeFileSync(join(out, 'legacy-windows1252.csv'), Buffer.from('name,city\r\nRené,Besançon\r\nZoë,Köln\r\n', 'latin1'));
console.log('data fixtures written');
