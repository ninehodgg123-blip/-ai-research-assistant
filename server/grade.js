// Evidence grade A–D. The arithmetic is fixed so the same inputs always give the same grade.
// The model only supplies four judgements (method, sample, relevance, area, consistency), each with a reason.
const GOV = /(^|\.)(go\.th|gov|gov\.[a-z]{2}|go\.[a-z]{2}|mil|europa\.eu|who\.int|un\.org|worldbank\.org|oecd\.org|bot\.or\.th|depa\.or\.th|tcdc\.or\.th|cea\.or\.th|nia\.or\.th|tpso\.go\.th)$/;
const JOURNAL = /(^|\.)(tci-thaijo\.org|sciencedirect\.com|springer\.com|nature\.com|wiley\.com|tandfonline\.com|mdpi\.com|frontiersin\.org|plos\.org|ncbi\.nlm\.nih\.gov|sagepub\.com|emerald\.com|ieee\.org|acm\.org|jstor\.org)$/;
const ACADEMIC = /(^|\.)(ac\.th|edu|edu\.[a-z]{2}|ac\.[a-z]{2}|arxiv\.org|ssrn\.com|researchgate\.net|tdri\.or\.th)$/;
const MARKET = /(^|\.)(nielsen\.com|nielseniq\.com|euromonitor\.com|statista\.com|mintel\.com|kantar\.com|ipsos\.com|gfk\.com|mckinsey\.com|bcg\.com|bain\.com|deloitte\.com|pwc\.com|grandviewresearch\.com|mordorintelligence\.com|marketsandmarkets\.com|fortunebusinessinsights\.com|kasikornresearch\.com|krungsri\.com|scbeic\.com|imarcgroup\.com)$/;
const NEWS = /(^|\.)(reuters\.com|bbc\.com|bbc\.co\.uk|nytimes\.com|cnn\.com|cnbc\.com|bloomberg\.com|ft\.com|theguardian\.com|bangkokpost\.com|nationthailand\.com|prachachat\.net|bangkokbiznews\.com|thansettakij\.com|matichon\.co\.th|thairath\.co\.th|thaipbs\.or\.th|mgronline\.com|brandbuffet\.in\.th|marketingoops\.com|thestandard\.co|forbes\.com)$/;

/** Type known from the domain; null means the model may classify it. */
export function typeByDomain(url) {
  let h; try { h = new URL(url).hostname.toLowerCase(); } catch { return null; }
  return GOV.test(h) ? 'government' : JOURNAL.test(h) ? 'journal' : ACADEMIC.test(h) ? 'research' : MARKET.test(h) ? 'market_research' : NEWS.test(h) ? 'news' : null;
}

export const WEIGHTS = { credibility: 3, method: 2, sample: 1, recency: 2, relevance: 3, area: 2, access: 1, consistency: 2 };
const CRED = { government: 3, journal: 3, research: 2, market_research: 2, news: 2, company: 1, web: 1 };
const ACCESS = { full: 3, partial: 2, abstract: 2, snippet: 1, metadata: 0 };
const score = (v) => (Number.isInteger(v) && v >= 0 && v <= 3 ? v : null);

export function gradeSource(src, ai, thisYear = new Date().getFullYear()) {
  if (!ai || score(ai.relevance?.score) === null) return { grade: null, percent: null, criteria: [], caps: [] };
  const study = ['journal', 'research'].includes(src.type);
  const age = src.year ? thisYear - src.year : null;
  const c = [];
  const push = (key, s, reason, na = false) => c.push({ key, score: s, max: 3, weight: WEIGHTS[key], reason, na });
  push('credibility', CRED[src.type] ?? 1, `type:${src.type}`);
  // A study that does not report its method or sample loses the points; for other source types the criterion does not apply.
  for (const k of ['method', 'sample']) { const s = score(ai[k]?.score); push(k, s ?? 0, ai[k]?.reason || 'not_reported', s === null && !study); }
  push('recency', age === null ? 0 : age <= 3 ? 3 : age <= 6 ? 2 : age <= 10 ? 1 : 0, age === null ? 'year:unknown' : `year:${src.year}`);
  push('relevance', score(ai.relevance.score), ai.relevance.reason || '');
  { const s = score(ai.area?.score); push('area', s ?? 0, ai.area?.reason || 'not_reported'); }
  push('access', ACCESS[src.read_level] ?? 0, `read:${src.read_level}`);
  { const s = score(ai.consistency?.score); push('consistency', s ?? 0, ai.consistency?.reason || 'not_comparable', s === null); }
  const used = c.filter((x) => !x.na);
  const percent = Math.round((100 * used.reduce((a, x) => a + x.score * x.weight, 0)) / used.reduce((a, x) => a + 3 * x.weight, 0));
  let grade = percent >= 80 ? 'A' : percent >= 62 ? 'B' : percent >= 42 ? 'C' : 'D';
  const caps = [], cap = (g, why) => { if (g > grade) { grade = g; caps.push(why); } };
  if (src.read_level === 'metadata') cap('C', 'metadata_only');
  if (src.read_level === 'snippet') cap('B', 'snippet_only');
  if (src.doi_status === 'mismatch') cap('C', 'doi_problem');
  if (ai.relevance.score === 0) cap('D', 'irrelevant');
  return { grade, percent, criteria: c, caps };
}
