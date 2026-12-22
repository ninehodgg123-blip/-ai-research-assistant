// APA 7 reference formatting from stored metadata. Missing data stays missing (n.d.), nothing is guessed.
const THAI = /[\u0E00-\u0E7F]/;
const initials = (g) => g.split(/\s+/).filter(Boolean).map((p) => p.split('-').filter(Boolean).map((x) => `${[...x][0].toUpperCase()}.`).join('-')).join(' ');
function person(a) {
  if (a.literal) return a.literal;
  if (a.family) return THAI.test(a.family) ? `${a.given} ${a.family}`.trim() : a.given ? `${a.family}, ${initials(a.given)}` : a.family;
  return '';
}
export function splitName(full) {
  const s = String(full).trim();
  if (THAI.test(s)) return { literal: s };
  if (s.includes(',')) { const [family, given] = s.split(','); return { family: family.trim(), given: (given || '').trim() }; }
  const p = s.split(/\s+/);
  if (p.length === 1) return { literal: s };
  let i = p.length - 1;
  while (i > 1 && /^(van|von|de|der|den|da|di|la|le|bin|al|el)$/i.test(p[i - 1])) i--;
  return { family: p.slice(i).join(' '), given: p.slice(0, i).join(' ') };
}
export function authorList(src) {
  const n = (src.names?.length ? src.names : (src.authors || []).map(splitName)).map(person).filter(Boolean);
  if (!n.length) return '';
  if (n.length === 1) return n[0];
  const join = n.some((x) => THAI.test(x)) ? ' และ ' : ', & ';
  if (n.length <= 20) return n.slice(0, -1).join(', ') + join + n.at(-1);
  return `${n.slice(0, 19).join(', ')}, . . . ${n.at(-1)}`;
}
/** Returns [{t, i}] runs so that each export can draw italics its own way. */
export function apaRuns(src) {
  const thai = THAI.test(src.title), nd = thai ? 'ม.ป.ป.' : 'n.d.';
  const year = `(${src.year || nd}).`;
  const who = authorList(src), title = src.title.replace(/[.\s]+$/, '');
  const link = src.doi ? `https://doi.org/${src.doi}` : src.url;
  const dot = (s) => (/[.!?]$/.test(s) ? s : `${s}.`);
  const article = src.type === 'journal' && src.venue && src.provider !== 'tavily';
  const lead = (t, i) => (who ? [{ t: `${dot(who)} ${year} ` }, { t: dot(t), i }] : [{ t: dot(t), i }, { t: ` ${year}` }]);
  if (article) {
    const r = [...lead(title, false), { t: ' ' }, { t: src.venue + (src.volume ? `, ${src.volume}` : ''), i: true }];
    r.push({ t: `${src.issue ? `(${src.issue})` : ''}${src.pages ? `, ${src.pages}` : ''}. ${link}` });
    return r;
  }
  const site = src.publisher || src.venue;
  return [...lead(title, true), { t: ` ${site ? dot(site) + ' ' : ''}${link}` }];
}
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export const apaText = (s) => apaRuns(s).map((r) => r.t).join('');
export const apaMd = (s) => apaRuns(s).map((r) => (r.i ? `*${r.t}*` : r.t)).join('');
export const apaHtml = (s) => apaRuns(s).map((r) => (r.i ? `<em>${esc(r.t)}</em>` : esc(r.t))).join('');
export const sortRefs = (list) => [...list].sort((a, b) => apaText(a).localeCompare(apaText(b), 'th'));
