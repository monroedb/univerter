// Anti-gaming self-test helpers: derive "fixed" and "corrupted" copies of a reference in code.
import { mapSymbolPua } from '../../packages/engines/pdf-md/src/symbol-font-map.ts';

/** What a good engine would do to a CloudConvert reference: no PUA, no slide numbers, figure placeholders, clean headings/bullets. */
export function makeFixed(md: string): string {
  let s = md.replace(/\r\n?/g, '\n');
  s = s.replace(/<!--\s*Start of picture text\s*-->[\s\S]*?<!--\s*End of picture text\s*-->/gi, '*[Figure]*');
  s = mapSymbolPua(s);
  let first = true;
  const out: string[] = [];
  for (let line of s.split('\n')) {
    if (/^\s*\d{1,4}\s*$/.test(line)) continue;
    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) {
      line = (first ? '# ' : '## ') + h[2];
      first = false;
    }
    line = line.replace(/^(\s*(?:>\s*)*[-*+]\s+)[-+•◦▪](?=\s|\p{L})\s*/u, '$1');
    line = line.replace(/^(\s*)[•◦▪]\s+/, '$1- ');
    out.push(line);
  }
  return out.join('\n');
}

/** deterministic PRNG (mulberry32) */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Drop 20% of non-empty lines, shuffle ~30% of paragraphs, demote headings to plain text. */
export function makeCorrupted(md: string, seed = 7): string {
  const r = rng(seed);
  const lines = md.replace(/\r\n?/g, '\n').split('\n').filter((l) => l.trim() === '' || r() >= 0.2);
  const demoted = lines.map((l) => l.replace(/^#{1,6}\s+/, ''));
  const paras = demoted.join('\n').split(/\n{2,}/);
  const idx: number[] = [];
  paras.forEach((_, i) => {
    if (r() < 0.3) idx.push(i);
  });
  const vals = idx.map((i) => paras[i]);
  for (let i = vals.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [vals[i], vals[j]] = [vals[j], vals[i]];
  }
  idx.forEach((i, k) => {
    paras[i] = vals[k];
  });
  return paras.join('\n\n');
}
