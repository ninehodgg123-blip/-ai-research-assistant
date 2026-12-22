// Calls the real services once each (uses a little free quota) and prints what came back.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.DATA_DIR ||= mkdtempSync(join(tmpdir(), 'rpa-live-'));
const { openalex, crossref, tavily } = await import('../server/providers/search.js');
const { apaText } = await import('../server/apa.js');
const { PROVIDERS_AI } = await import('../server/providers/ai.js');
const step = async (name, fn) => { try { console.log(`OK    ${name}: ${await fn()}`); } catch (e) { console.log(`FAIL  ${name}: ${e.code || ''} ${e.message}`); process.exitCode = 1; } };
let papers = [];
for (const q of ['single person household food packaging', 'ผู้สูงอายุ บรรจุภัณฑ์']) await step(`OpenAlex "${q}"`, async () => { const r = await openalex.search(q, { limit: 5, from: 2018 }); papers.push(...r); return r.map((x) => `\n      ${x.year} ${x.title} [${x.venue || '-'}] doi:${x.doi || '-'} abstract:${x.abstract?.length || 0}`).join(''); });
for (const p of papers.filter((x) => x.doi).slice(0, 4)) await step(`Crossref ${p.doi}`, async () => { const v = await crossref.verify(p.doi, p.title); return `${v.status}\n      ${apaText({ ...p, type: p.kind, ...(v.status === 'verified' ? { names: v.meta.names, volume: v.meta.volume, issue: v.meta.issue, pages: v.meta.pages } : {}) })}`; });
if (tavily.ready()) await step('Tavily', async () => { const r = await tavily.search('ตลาดคนอยู่คนเดียว ประเทศไทย', { limit: 3, country: 'thailand', from: 2022 }); return r.map((x) => `\n      ${x.date || 'no date'} ${x.title} ${x.url} text:${x.text.length}`).join(''); }); else console.log('SKIP  Tavily: no key');
if (PROVIDERS_AI.gemini.ready()) await step('Gemini', async () => { const m = await PROVIDERS_AI.gemini.listModels(); return `${m.join(', ')}\n      reply: ${await PROVIDERS_AI.gemini.call({ system: 'Reply with JSON only.', messages: [{ role: 'user', content: 'Return {"ok": true}' }] })}`; }); else console.log('SKIP  Gemini: no key');
