// Anti-gaming checks, shared by `score-md.ts --self-test` and score-md.test.ts.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { listMd, nameOf } from './report.ts';
import { isDeckName, scoreMarkdown, STRUCTURE_WEIGHTS } from './score.ts';
import type { StructureKey } from './score.ts';
import { makeCorrupted, makeFixed } from './selftest.ts';

export interface Check {
  file: string;
  name: string;
  ok: boolean;
  detail: string;
}

const EPS = 1e-9;

export function checksFor(file: string, label: string): Check[] {
  const name = nameOf(file);
  const raw = readFileSync(file, 'utf8');
  const deck = isDeckName(name);
  const out: Check[] = [];
  const push = (n: string, ok: boolean, detail: string) => out.push({ file: label, name: n, ok, detail });

  const self = scoreMarkdown(raw, raw, { deck });
  push('identity: ref vs itself text F1 = 1', Math.abs(self.text.f1 - 1) < EPS, `F1=${self.text.f1.toFixed(4)}`);

  const fixed = scoreMarkdown(makeFixed(raw), raw, { deck });
  const bad: string[] = [];
  if (fixed.text.f1 < self.text.f1 - EPS) bad.push(`text F1 ${fixed.text.f1.toFixed(3)} < ${self.text.f1.toFixed(3)}`);
  if (fixed.text.bowRecall < self.text.bowRecall - EPS) bad.push('bow recall');
  for (const k of Object.keys(STRUCTURE_WEIGHTS) as StructureKey[]) {
    const a = self.structure[k];
    const b = fixed.structure[k];
    if (a && b && (b.recall < a.recall - EPS || b.precision < a.precision - EPS)) bad.push(`${k} ${b.recall.toFixed(3)}/${b.precision.toFixed(3)} < ${a.recall.toFixed(3)}/${a.precision.toFixed(3)}`);
  }
  push('fixed copy >= raw on every text/structure metric', bad.length === 0, bad.join('; ') || 'ok');
  const fewer = self.defects.weighted === 0 ? fixed.defects.weighted === 0 : fixed.defects.weighted < self.defects.weighted;
  push('fixed copy has strictly fewer defects', fewer, `${self.defects.weighted} -> ${fixed.defects.weighted}`);
  push('fixed copy overall >= raw overall', fixed.overall >= self.overall - EPS, `${self.overall.toFixed(3)} -> ${fixed.overall.toFixed(3)}`);

  const corrupt = scoreMarkdown(makeCorrupted(raw), raw, { deck });
  const dropOk = corrupt.text.f1 < 0.9 && corrupt.overall < self.overall - 0.1 && corrupt.overall < fixed.overall - 0.1;
  push('corrupted copy scores clearly lower', dropOk, `text F1 ${corrupt.text.f1.toFixed(3)}, overall ${corrupt.overall.toFixed(3)} (raw ${self.overall.toFixed(3)})`);
  const orderAware = corrupt.text.f1 < corrupt.text.bowRecall;
  push('order-aware: LCS F1 below bag-of-words recall after shuffling', orderAware, `F1 ${corrupt.text.f1.toFixed(3)} vs BoW ${corrupt.text.bowRecall.toFixed(3)}`);
  return out;
}

export function runSelfTest(files: Array<{ path: string; label: string }>): Check[] {
  return files.flatMap((f) => checksFor(f.path, f.label));
}

export function selfTestFiles(refsDir: string): Array<{ path: string; label: string }> {
  const local = join(refsDir, 'local');
  return [...listMd(refsDir), ...(existsSync(local) ? listMd(local) : [])]
    .filter((p) => /\.cloudconvert\.md$/.test(p))
    .map((p) => ({ path: p, label: nameOf(p) }));
}
