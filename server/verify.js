// Checks the model's claims against the stored source text. No model is involved here.
const squash = (s) => String(s || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}%]+/gu, '');
export function quoteFound(quote, text) {
  const parts = String(quote || '').split(/\.{3,}|…/).map(squash).filter(Boolean);
  if (!parts.length || parts.join('').length < 10) return false;
  const t = squash(text);
  return parts.every((p) => t.includes(p));
}
const TH_DIGITS = { '๐': 0, '๑': 1, '๒': 2, '๓': 3, '๔': 4, '๕': 5, '๖': 6, '๗': 7, '๘': 8, '๙': 9 };
export const numbersIn = (s) => [...String(s || '').replace(/[๐-๙]/g, (d) => TH_DIGITS[d]).replace(/\[S\d+\]/g, ' ').matchAll(/\d[\d,]*(?:\.\d+)?/g)].map((m) => m[0].replace(/,/g, '').replace(/\.0+$/, '')).filter((x) => x.length > 1);

export const KINDS = ['fact', 'inference', 'hypothesis', 'unverified'];
/**
 * finding: {text, kind, evidence:[{source, quote}]}; sources: Map(num -> {text}).
 * - a citation to a source that is not in the set is removed
 * - a "fact" needs at least one quote that really appears in the source, otherwise it becomes "unverified"
 * - an "inference" needs at least one real source, otherwise it becomes "hypothesis"
 */
export function checkFinding(f, sources) {
  const flags = [], evidence = [];
  for (const e of Array.isArray(f.evidence) ? f.evidence : []) {
    const num = Number(String(e?.source ?? '').replace(/\D/g, ''));
    if (!sources.has(num)) { flags.push('citation_removed'); continue; }
    evidence.push({ source: num, quote: String(e.quote || ''), quote_ok: quoteFound(e.quote, sources.get(num).text) });
  }
  let kind = KINDS.includes(f.kind) ? f.kind : 'unverified';
  const good = evidence.filter((e) => e.quote_ok);
  if (kind === 'fact' && !good.length) { kind = 'unverified'; flags.push(evidence.length ? 'quote_not_found' : 'no_source'); }
  if (kind === 'inference' && !evidence.length) { kind = 'hypothesis'; flags.push('no_source'); }
  if (kind === 'fact') {
    const have = new Set(good.flatMap((e) => numbersIn(sources.get(e.source).text)));
    if (numbersIn(f.text).some((n) => !have.has(n) && !have.has(String(Number(n) - 543)))) flags.push('number_check');
  }
  return { text: String(f.text || ''), kind, evidence, flags: [...new Set(flags)] };
}
/** Keeps only [S#] marks that point to a real source. */
export const cleanCitations = (text, nums) => String(text || '').replace(/\[(S\d+(?:\s*,\s*S\d+)*)\]/g, (_, g) => {
  const ok = g.split(',').map((x) => x.trim()).filter((x) => nums.has(Number(x.slice(1))));
  return ok.length ? ok.map((x) => `[${x}]`).join('') : '';
});
