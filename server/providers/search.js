// Search providers. Web providers implement search(q, opts); academic providers do the same.
// Every result has the shape made by item(). Fields that the provider did not give stay null.
import { URLS } from '../config.js';
import { AppError, fail } from '../errors.js';
import { request, sleep } from '../http.js';
import { block, metered, quotaError, setReported, syncUsed, unblock } from '../quota.js';
import { getKey } from '../secrets.js';

const item = (o) => ({ provider: '', kind: 'web', title: '', authors: [], year: null, date: null, venue: null, volume: null, issue: null, pages: null, publisher: null, doi: null, url: '', oa_url: null, abstract: null, text: '', cited_by: null, language: null, retracted: false, ...o });
export const cleanDoi = (d) => (d ? String(d).replace(/^https?:\/\/(dx\.)?doi\.org\//i, '').trim().toLowerCase() : null);
const strip = (s) => (s ? String(s).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() : '');
const safeUrl = (u) => (/^https?:\/\//i.test(u || '') ? u : null);

async function guarded(p, units, url, opts) {
  for (let attempt = 0; ; attempt++) {
    const r = await metered(p, units, () => request(url, opts));
    if (p === 'openalex' && r.headers.get('x-ratelimit-limit-usd')) setReported(p, { left_usd: Number(r.headers.get('x-ratelimit-remaining-usd')), limit_usd: Number(r.headers.get('x-ratelimit-limit-usd')) });
    if (r.ok) return r;
    if (r.status >= 500 && attempt < 1) { await sleep(process.env.DISABLE_PACING === '1' ? 5 : 2500); continue; }
    if (r.status === 401 || r.status === 403) fail('bad_key', `${p} rejected the request (HTTP ${r.status})`, { provider: p });
    if (p === 'tavily' && (r.status === 432 || r.status === 433)) { block(p, 'provider'); throw quotaError(p); }
    if (r.status === 429) {
      if (p === 'openalex' && Number(r.headers.get('x-ratelimit-remaining') ?? 1) <= 0) { block(p, 'provider'); throw quotaError(p); }
      if (attempt < 1) { await sleep(Math.min(20, Number(r.headers.get('retry-after')) || 3) * 1000); continue; }
      throw new AppError('rate_limited', `${p}: too many requests`);
    }
    throw new AppError('http', `${p} HTTP ${r.status}`, { status: r.status });
  }
}

export const tavily = {
  id: 'tavily',
  ready: () => !!getKey('tavily'),
  headers: () => ({ authorization: `Bearer ${getKey('tavily')}` }),
  cost: (depth) => (depth === 'advanced' ? 2 : 1),
  async search(q, { limit = 5, depth = 'basic', country, from, to, prefer = [], signal } = {}) {
    const body = { query: q, search_depth: depth, max_results: limit, include_raw_content: 'text', include_published_date: true, topic: 'general' };
    if (country) body.country = country.toLowerCase();
    if (from) body.start_date = `${from}-01-01`;
    if (to) body.end_date = `${to}-12-31`;
    if (prefer.length) { body.include_domains = prefer; body.include_domains_mode = 'prefer'; }
    const send = () => guarded('tavily', this.cost(depth), `${URLS.tavily}/search`, { method: 'POST', headers: this.headers(), body, timeout: 60_000, signal });
    let r;
    try { r = await send(); } catch (e) {
      if (!(e.status === 400 || e.status === 422)) throw e;
      delete body.country; delete body.include_domains; delete body.include_domains_mode; // options this account or API version does not accept
      r = await send();
    }
    return (r.json?.results || []).filter((x) => safeUrl(x.url)).map((x) => {
      const y = /\b(19|20)\d{2}\b/.exec(x.published_date || '')?.[0];
      return item({ provider: 'tavily', title: strip(x.title) || x.url, url: x.url, date: x.published_date || null, year: y ? Number(y) : null, venue: new URL(x.url).hostname.replace(/^www\./, ''), abstract: null, snippet: strip(x.content), text: x.raw_content || '' });
    });
  },
  /** Reads page or PDF text. 1 credit per 5 URLs. */
  async extract(urls, { signal } = {}) {
    const r = await guarded('tavily', Math.ceil(urls.length / 5), `${URLS.tavily}/extract`, { method: 'POST', headers: this.headers(), body: { urls, format: 'text' }, timeout: 90_000, signal });
    return Object.fromEntries((r.json?.results || []).map((x) => [x.url, x.raw_content || '']));
  },
  async test() {
    const r = await request(`${URLS.tavily}/usage`, { headers: this.headers() });
    if (r.status === 401 || r.status === 403) fail('bad_key', 'Tavily rejected the API key', { provider: 'tavily' });
    if (!r.ok) fail('http', `Tavily HTTP ${r.status}`);
    const a = r.json?.account || {};
    const used = Math.max(Number(a.plan_usage) || 0, Number(r.json?.key?.usage) || 0);
    unblock('tavily'); syncUsed('tavily', used);
    setReported('tavily', { used, limit: a.plan_limit ?? null, paygo: Number(a.paygo_limit) > 0 });
    return { plan: a.current_plan || null, used, limit: a.plan_limit ?? null, paygo: Number(a.paygo_limit) > 0 };
  },
};

export function invertAbstract(idx) {
  if (!idx) return null;
  const words = [];
  for (const [w, pos] of Object.entries(idx)) for (const p of pos) words[p] = w;
  return words.filter(Boolean).join(' ') || null;
}
export const openalex = {
  id: 'openalex',
  ready: () => true,
  headers: () => (getKey('openalex') ? { authorization: `Bearer ${getKey('openalex')}` } : {}), // in a header, so the key never appears in a URL
  async search(q, { limit = 5, from, to, signal } = {}) {
    const f = ['is_retracted:false'];
    if (from || to) f.push(`publication_year:${from || 1900}-${to || new Date().getFullYear()}`);
    const p = new URLSearchParams({ search: q.replace(/[?*~"]/g, ' '), per_page: String(limit), filter: f.join(',') });
    const r = await guarded('openalex', 1, `${URLS.openalex}/works?${p}`, { headers: this.headers(), signal });
    return (r.json?.results || []).map((w) => {
      const loc = w.primary_location || {}, b = w.biblio || {}, doi = cleanDoi(w.doi);
      return item({
        provider: 'openalex', kind: w.type === 'article' || w.type === 'review' ? 'journal' : 'research', title: strip(w.title || w.display_name),
        authors: (w.authorships || []).map((a) => a.author?.display_name).filter(Boolean), year: w.publication_year || null, date: w.publication_date || null,
        venue: loc.source?.display_name || null, publisher: loc.source?.host_organization_name || null, volume: b.volume || null, issue: b.issue || null,
        pages: b.first_page ? (b.last_page && b.last_page !== b.first_page ? `${b.first_page}–${b.last_page}` : b.first_page) : null,
        doi, url: doi ? `https://doi.org/${doi}` : safeUrl(loc.landing_page_url) || w.id, oa_url: safeUrl(w.best_oa_location?.pdf_url) || safeUrl(w.open_access?.oa_url),
        abstract: invertAbstract(w.abstract_inverted_index), cited_by: w.cited_by_count ?? null, language: w.language || null,
      });
    }).filter((x) => x.title);
  },
  async test() {
    // With a key, /rate-limit both proves that the key is valid and costs nothing.
    const r = await request(getKey('openalex') ? `${URLS.openalex}/rate-limit` : `${URLS.openalex}/works?per_page=1&select=id&filter=publication_year:2024`, { headers: this.headers() });
    if (!r.ok) fail(r.status === 401 || r.status === 403 ? 'bad_key' : 'http', `OpenAlex HTTP ${r.status}`, { provider: 'openalex' });
    unblock('openalex');
    const rl = r.json?.rate_limit;
    if (rl?.daily_budget_usd != null) setReported('openalex', { left_usd: rl.daily_remaining_usd, limit_usd: rl.daily_budget_usd });
    return { with_key: !!getKey('openalex') };
  },
};

export const semanticscholar = {
  id: 'semanticscholar',
  ready: () => true,
  async search(q, { limit = 5, from, to, signal } = {}) {
    const p = new URLSearchParams({ query: q, limit: String(limit), fields: 'title,authors,year,publicationDate,venue,journal,externalIds,url,abstract,openAccessPdf,citationCount,publicationTypes' });
    if (from || to) p.set('year', `${from || ''}-${to || ''}`);
    const key = getKey('semanticscholar');
    const r = await guarded('semanticscholar', 1, `${URLS.semanticscholar}/graph/v1/paper/search?${p}`, { headers: key ? { 'x-api-key': key } : {}, signal });
    return (r.json?.data || []).map((w) => {
      const doi = cleanDoi(w.externalIds?.DOI);
      return item({ provider: 'semanticscholar', kind: w.publicationTypes?.includes('JournalArticle') ? 'journal' : 'research', title: strip(w.title), authors: (w.authors || []).map((a) => a.name), year: w.year || null, date: w.publicationDate || null, venue: w.journal?.name || w.venue || null, volume: w.journal?.volume || null, pages: w.journal?.pages || null, doi, url: doi ? `https://doi.org/${doi}` : safeUrl(w.url), oa_url: safeUrl(w.openAccessPdf?.url), abstract: w.abstract || null, cited_by: w.citationCount ?? null });
    }).filter((x) => x.title && x.url);
  },
};

const norm = (s) => strip(s).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
export function titleMatch(a, b) {
  const A = new Set(norm(a).split(' ')), B = new Set(norm(b).split(' '));
  const hit = [...A].filter((w) => B.has(w)).length;
  return hit / Math.max(1, Math.min(A.size, B.size)) >= 0.7;
}
const crNames = (l) => (l || []).map((a) => (a.family ? { family: a.family, given: a.given || '' } : { literal: a.name })).filter((a) => a.family || a.literal);
export const crossref = {
  id: 'crossref',
  ready: () => true,
  /** Backup academic search for when OpenAlex cannot be used. Crossref rarely has abstracts, so read levels are lower. */
  async search(q, { limit = 5, from, to, signal } = {}) {
    const p = new URLSearchParams({ 'query.bibliographic': q, rows: String(limit), select: 'DOI,title,author,issued,container-title,volume,issue,page,type,abstract,publisher' });
    const f = ['type:journal-article']; if (from) f.push(`from-pub-date:${from}`); if (to) f.push(`until-pub-date:${to}`);
    p.set('filter', f.join(','));
    const r = await guarded('crossref', 1, `${URLS.crossref}/works?${p}`, { signal });
    return (r.json?.message?.items || []).map((m) => {
      const doi = cleanDoi(m.DOI), names = crNames(m.author);
      return item({ provider: 'crossref', kind: 'journal', title: strip(m.title?.[0]), names, authors: names.map((n) => n.literal || `${n.given} ${n.family}`.trim()), year: m.issued?.['date-parts']?.[0]?.[0] || null, venue: strip(m['container-title']?.[0]) || null, volume: m.volume || null, issue: m.issue || null, pages: (m.page || '').replace(/-/g, '–') || null, publisher: m.publisher || null, doi, doi_status: 'verified', url: `https://doi.org/${doi}`, abstract: strip(m.abstract) || null });
    }).filter((x) => x.title && x.doi);
  },
  /** Returns {status: 'verified'|'mismatch'|'not_found', meta}. */
  async verify(doi, title, { signal } = {}) {
    const mail = process.env.CROSSREF_MAILTO;
    let r;
    try { r = await guarded('crossref', 1, `${URLS.crossref}/works/${encodeURIComponent(doi)}${mail ? `?mailto=${encodeURIComponent(mail)}` : ''}`, { signal }); } catch (e) {
      if (e.status === 404) return { status: 'not_found' };
      throw e;
    }
    const m = r.json?.message || {}, t = m.title?.[0] || '';
    if (!titleMatch(title, t)) return { status: 'mismatch', meta: { title: strip(t) } };
    return {
      status: 'verified',
      meta: {
        names: crNames(m.author),
        venue: strip(m['container-title']?.[0]) || null, volume: m.volume || null, issue: m.issue || null, pages: (m.page || m['article-number'] || '').replace(/-/g, '–') || null,
        publisher: m.publisher || null, year: m.issued?.['date-parts']?.[0]?.[0] || null, type: m.type || null, abstract: strip(m.abstract) || null,
      },
    };
  },
  async test() {
    const r = await request(`${URLS.crossref}/works?rows=0`);
    if (!r.ok) fail('http', `Crossref HTTP ${r.status}`);
    return {};
  },
};
