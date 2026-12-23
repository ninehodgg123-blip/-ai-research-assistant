// STUB for automated tests only. All data here is invented and must never be shown as research results.
import { createServer } from 'node:http';

export const PAGE = 'TEST DATA. Survey of 400 people living alone in Bangkok. The market reached 1,250 million baht in 2024. 62% of respondents bought single-serve packs every week. ' + 'Filler sentence for the test page. '.repeat(20);
export const stub = { mode: 'ok', calls: { gemini: 0, tavily: 0, openalex: 0, crossref: 0 }, prompts: [], tavilyBodies: [] };

function ai(prompt, system) {
  if (prompt.startsWith('Connection test')) return { ok: true };
  const ids = [...prompt.matchAll(/<source [^>]*id="(S\d+)"/g)].map((m) => m[1]);
  if (prompt.startsWith('Review this project brief')) return { verdict: 'improve', summary: 'กว้างไป', issues: [{ field: 'consumers', problem: 'p', suggestion: 's' }], sharper_question: 'คำถามที่คมขึ้น' };
  if (prompt.startsWith('Plan the evidence')) return { goal: 'TEST goal', questions: ['q1'], queries: [{ q: 'คนอยู่คนเดียว ตลาด', channel: 'web', lang: 'th', target: 'government', why: 'w' }, { q: 'solo living market', channel: 'web', lang: 'en', target: 'news', why: 'w' }, { q: 'single person household packaging', channel: 'academic', lang: 'en', why: 'w' }], scope_warning: '' };
  if (prompt.startsWith('Decide whether more')) return { enough: false, missing: ['size'], queries: [{ q: `follow up ${stub.calls.gemini}`, channel: 'academic', lang: 'en' }] };
  if (prompt.startsWith('Judge each source')) return { sources: ids.map((id, i) => ({ id, type: 'news', method: { score: 2, reason: 'survey' }, sample: { score: 2, reason: 'n=400' }, relevance: { score: i === ids.length - 1 && ids.length > 2 ? 0 : 3, reason: 'on topic' }, area: { score: 3, reason: 'Bangkok' }, consistency: { score: null, reason: '' }, study_method: 'survey', study_sample: '400', findings: 'f', limitations: null, use_reason: 'u' })) };
  if (prompt.startsWith('Write the study result')) return {
    ...(prompt.includes('"focus_answer"') ? { focus_answer: { text: `focus [${ids.at(-1)}] [S999]`, enough: false } } : {}), summary: `TEST summary [${ids[0]}] [S999]`, topics: [{ title: 'ขนาดตลาด', findings: [
      { text: 'Market is 1,250 million baht', kind: 'fact', evidence: [{ source: ids[0], quote: 'The market reached 1,250 million baht in 2024' }] },
      { text: 'Made up quote', kind: 'fact', evidence: [{ source: ids[0], quote: 'this sentence is nowhere in the page' }] },
      { text: 'Made up source', kind: 'fact', evidence: [{ source: 'S999', quote: 'x' }] },
      { text: 'Share is 77%', kind: 'fact', evidence: [{ source: ids[0], quote: '62% of respondents bought single-serve packs' }] },
      { text: 'No basis', kind: 'inference', evidence: [] }], missing: '' }],
    tables: [{ title: 'T', columns: ['metric', 'value'], rows: [['size', '1,250 [S999]']] }], conflicts: [{ issue: 'i', sources: ids, explanation: 'e' }], gaps: ['g'],
    options: [{ name: 'A', description: 'd', pros: ['p'], cons: ['c'], sources: [ids[0]], brief_fit: 'ok' }, { name: 'B', description: 'd', pros: ['p'], cons: ['c'], sources: [], brief_fit: 'ok' }],
    recommendation: { option: 'A', reason: `r [${ids[0]}]`, confidence: 'medium' }, conclusion_draft: `draft [${ids[0]}]`, next_scope: 'next', lesson: { concept: 'TAM', explanation: 'e', check_question: 'q?' } };
  if (prompt.startsWith('Check claims')) return { checks: [{ claim: 1, verdict: 'supported' }, { claim: 2, verdict: 'unsupported', note: 'wrong share' }] };
  if (prompt.includes('The user proposes this scope')) return { meaning: 'm', pros: ['p'], cons: ['c'], supporting: [{ text: 's', sources: ['S1', 'S999'] }], contradicting: [], brief_fit: { verdict: 'misaligned', reason: 'r' }, feasibility: { level: 'low', reason: 'งบไม่พอ [S1]' }, risks: [{ risk: 'r', response: 'x' }], more_research: ['x'], alternatives: [{ name: 'B', why: 'w' }], stance: 'disagree', advice: 'choose B', advice_reason: 'because [S1]', lesson: 'l' };
  if (prompt.includes('Suggest 3 to 5 extra')) return { topics: [{ title: 'หัวข้อเพิ่ม', why: 'w' }] };
  if (prompt.includes('An earlier part of the project changed')) return { topics: [{ title: 'x', action: 'redo', reason: 'r' }], advice: 'a' };
  if (prompt.startsWith('Evaluate whether')) return { items: [{ field: 'question', verdict: 'partial', reason: 'r', fix: 'f' }], links: 'ok', strengths: ['s'], weaknesses: ['w'], next_steps: ['n'] };
  if (system.includes('You are the advisor beside')) return { answer: `echo ${prompt} [S1] [S999]`, needs_research: '' };
  throw new Error('unknown prompt');
}
export const server = createServer(async (req, res) => {
  let b = ''; for await (const c of req) b += c;
  const send = (code, o, h = {}) => { res.writeHead(code, { 'content-type': 'application/json', ...h }); res.end(JSON.stringify(o)); };
  const u = new URL(req.url, 'http://x'), base = `http://localhost:${server.address().port}`;
  if (u.pathname.startsWith('/v1beta/models/')) {
    stub.calls.gemini++;
    if (stub.mode === 'gemini-daily') return send(429, { error: { message: 'quota', details: [{ violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }] }] } });
    if (stub.mode === 'overloaded' && stub.fails-- > 0) return send(503, { error: { message: 'overloaded' } });
    if (stub.mode === 'bad-json') return send(200, { candidates: [{ content: { parts: [{ text: 'not json' }] }, finishReason: 'STOP' }] });
    const j = JSON.parse(b), system = j.systemInstruction.parts[0].text, prompt = j.contents.at(-1).parts[0].text;
    stub.prompts.push({ system, prompt });
    if (stub.delay) await new Promise((r) => setTimeout(r, stub.delay));
    return send(200, { candidates: [{ content: { parts: [{ text: JSON.stringify(ai(prompt, system)) }] }, finishReason: 'STOP' }] });
  }
  const auth = req.headers.authorization || '';
  if (u.pathname === '/v1beta/models') return req.headers['x-goog-api-key'] === 'BAD' ? send(400, { error: { message: 'API key not valid', status: 'INVALID_ARGUMENT' } }) : send(200, { models: [{ name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: ['generateContent'] }] });
  if (u.pathname === '/usage') return auth.includes('BAD') ? send(401, {}) : send(200, { key: { usage: 40 }, account: { current_plan: 'Researcher', plan_usage: 40, plan_limit: 1000, paygo_limit: null } });
  if (u.pathname === '/rate-limit') return !auth || auth.includes('BAD') ? send(401, {}) : send(200, {});
  if (u.pathname === '/search') {
    stub.calls.tavily++; const q = JSON.parse(b); stub.tavilyBodies.push(q);
    if (stub.mode === 'tavily-limit') return send(432, {});
    if (stub.mode === 'nothing') return send(200, { results: [] });
    const k = encodeURIComponent(q.query).slice(-8).replace(/%/g, '');
    return send(200, { results: [{ title: `TEST page ${k}`, url: `https://www.nso.go.th/test/${k}`, content: 'snippet', raw_content: PAGE, published_date: '2024-05-01' }, { title: `TEST old ${k}`, url: `https://example.com/old/${k}`, content: 'old snippet', raw_content: null, published_date: '2009-01-01' }, { title: `TEST x ${k}`, url: `https://example.com/x/${k}`, content: 'short snippet', raw_content: null, published_date: null }] });
  }
  if (u.pathname === '/extract') { stub.calls.tavily++; return send(200, { results: JSON.parse(b).urls.map((x) => ({ url: x, raw_content: PAGE.repeat(4) })) }); }
  if (u.pathname === '/works') {
    if (u.searchParams.has('query.bibliographic')) { stub.calls.crossref++; return send(200, { message: { items: [{ DOI: '10.5555/cr', title: ['TEST Crossref paper'], author: [{ family: 'Roe', given: 'Ann' }], issued: { 'date-parts': [[2022]] }, 'container-title': ['J'], type: 'journal-article' }] } }); }
    stub.calls.openalex++;
    if (stub.mode === 'openalex-down') return send(500, {});
    if (stub.mode === 'nothing') return send(200, { results: [] });
    return send(200, { results: [{ id: 'https://openalex.org/W1', doi: 'https://doi.org/10.1234/TEST', title: 'TEST Paper On Solo Living', publication_year: 2023, type: 'article', language: 'en', cited_by_count: 3, authorships: [{ author: { display_name: 'Jane Mary Doe' } }], primary_location: { source: { display_name: 'Journal of Tests' } }, biblio: { volume: '5', issue: '2', first_page: '10', last_page: '20' }, best_oa_location: { pdf_url: `${base}/paper.pdf` }, abstract_inverted_index: { We: [0], tested: [1], packs: [2] } }] });
  }
  if (u.pathname.startsWith('/works/')) { stub.calls.crossref++; return send(200, { message: { title: ['TEST paper on solo living'], author: [{ family: 'Doe', given: 'Jane Mary' }], 'container-title': ['Journal of Tests'], volume: '5', issue: '2', page: '10-20', issued: { 'date-parts': [[2023]] } } }); }
  send(404, {});
});
