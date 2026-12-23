// Research pipeline for one stage: plan -> search rounds -> read -> check DOIs -> assess -> analyse -> verify.
import { createHash } from 'node:crypto';
import { all, get, getSetting, now, run as sql, tx } from './db.js';
import { RULES, briefText, clip, confirmedText, decisionsText, langName, loadProject, latestRun, loadStage, runSources, limitsText, talkText, topicList, workingConclusion } from './context.js';
import { fail } from './errors.js';
import { gradeSource, typeByDomain } from './grade.js';
import { activeAI, askJSON, requireAI } from './providers/ai.js';
import { crossref, openalex, semanticscholar, tavily } from './providers/search.js';
import { usage, waitNote } from './quota.js';
import { ASSESS_BATCH, LEVELS, SOURCE_TYPES, STAGES } from './stages.js';
import { checkFinding, cleanCitations } from './verify.js';

const arr = (v) => (Array.isArray(v) ? v : []);
const str = (v) => (typeof v === 'string' ? v : v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));
const ACADEMIC_TYPES = ['research', 'journal'];
const TH_GOV = ['nso.go.th', 'nesdc.go.th', 'moc.go.th', 'tpso.go.th', 'dbd.go.th', 'industry.go.th', 'oie.go.th', 'bot.or.th', 'dop.go.th', 'moph.go.th', 'etda.or.th', 'depa.or.th', 'cea.or.th', 'nia.or.th'];

export const defaultSettings = (lang = 'th') => ({ level: 'standard', geo: lang === 'en' ? 'international' : 'thailand', countries: '', source_types: [...SOURCE_TYPES], from: null, to: null, prefer: '' });
export const researchLevel = () => { const l = getSetting('research_level', 'standard'); return LEVELS[l] ? l : 'standard'; };
/** Turns the limits that the planner read in the brief into search settings; anything odd is ignored. */
function readLimits(x, lang) {
  const base = defaultSettings(lang), year = (v) => (Number.isInteger(v) && v >= 1900 && v <= new Date().getFullYear() ? v : null);
  const places = arr(x?.countries).map((c) => str(c).trim().slice(0, 60)).filter(Boolean).slice(0, 6), types = SOURCE_TYPES.filter((t) => arr(x?.source_types).includes(t));
  let from = year(x?.from_year), to = year(x?.to_year);
  if (from && to && from > to) [from, to] = [to, from];
  const thai = places.length ? places.every((c) => /^thailand$/i.test(c)) : base.geo === 'thailand';
  return { ...base, geo: thai ? 'thailand' : places.length > 1 ? 'compare' : places.length ? 'custom' : 'international', countries: places.join(', '), from, to, source_types: types.length ? types : base.source_types };
}
const wantsAcademic = (s) => s.source_types.some((t) => ACADEMIC_TYPES.includes(t));
const wantsWeb = (s) => s.source_types.some((t) => t !== 'research') ;

/** Follow-up searches add to an earlier result: one round, on one focus. */
export const MODES = ['new', 'more', 'deep', 'compare'];
const levelFor = (st, mode) => { const L = LEVELS[st.settings.level]; return mode === 'new' ? L : { ...L, rounds: 1, doiChecks: Math.min(L.doiChecks, 6), fullText: Math.min(L.fullText, 5) }; };
const FOLLOW = {
  new: () => '',
  more: (f) => `The user already has a result and wants MORE evidence on: "${f}". Aim every query at that.`,
  deep: (f) => `The user already has a result and wants to go DEEPER into: "${f}". Look for causes, detailed figures, mechanisms and first-hand studies on exactly that.`,
  compare: (f) => `The user already has a result and wants a COMPARISON: "${f}". Search for each side separately, with the same measure, so that the sides can be compared fairly.`,
};
const cleanAsk = (o = {}) => { const mode = MODES.includes(o.mode) ? o.mode : 'new', focus = str(o.focus).trim().slice(0, 400); if (mode !== 'new' && !focus) fail('invalid', 'Say what to look for'); return { mode, focus }; };

function normaliseQueries(list, st, L = LEVELS[st.settings.level]) {
  const out = [], seen = new Set();
  const left = { web: wantsWeb(st.settings) ? L.web : 0, academic: wantsAcademic(st.settings) ? L.academic : 0 };
  for (const q of arr(list)) {
    const text = str(q?.q).trim().slice(0, 300), channel = q?.channel === 'academic' ? 'academic' : 'web';
    if (!text || seen.has(channel + text.toLowerCase()) || left[channel] <= 0) continue;
    seen.add(channel + text.toLowerCase()); left[channel]--;
    out.push({ q: text, channel, lang: q.lang === 'en' ? 'en' : 'th', target: SOURCE_TYPES.includes(q.target) ? q.target : null, country: str(q.country).slice(0, 60) || null, why: str(q.why).slice(0, 400) });
  }
  return out;
}

/** Plans the queries from the brief alone. For a fresh search it also reads the limits that the brief states. */
async function makePlan(pid, n, ask, st, signal) {
  const { mode, focus } = ask, p = loadProject(pid), L = levelFor(st, mode), talk = talkText(p.id, n);
  const base = mode === 'new' ? null : latestRun(p.id, st.n);
  const webN = wantsWeb(st.settings) ? L.web : 0, acN = wantsAcademic(st.settings) ? L.academic : 0;
  const d = await askJSON({
    system: RULES(p.lang), signal,
    prompt: `Plan the evidence search for one stage. Do not answer the research questions yet.

<data name="brief">\n${briefText(p)}\n</data>
<data name="confirmed_conclusions">\n${confirmedText(pid, n)}\n</data>
Stage ${n}: ${STAGES[n - 1].title.en}. Purpose: ${STAGES[n - 1].purpose.en}
Topics to cover: ${topicList(st, 'en').join('; ')}
${mode === 'new' ? 'The brief is the only place where the user states wishes and limits. The user may have no idea yet what to look for, so choose the angles yourself.' : `<data name="limits">\n${limitsText(st)}\n</data>`}${talk ? `\n<data name="conversation">\n${talk}\n</data>` : ''}
Today: ${now().slice(0, 10)}
${FOLLOW[mode](focus)}${base ? `\n<data name="already_found">\n${runSources(base.id).filter((x) => !x.excluded).map((x) => x.title).join('\n')}\n</data>\nDo not repeat searches that would only find these again.` : ''}

Write exactly ${webN} web queries and ${acN} academic queries. Mix Thai (lang "th") and English (lang "en"). Academic queries are 3 to 7 keywords without operators. If several countries are compared, cover each one and put its English name in "country".
If the brief states an assumption or hypothesis, include at least one query that could prove it wrong.
${mode === 'new' ? `"limits": only what the brief says explicitly. countries = English names of the places to study; years only when the brief gives them; source_types only when the brief restricts them. Leave the rest null or empty.\n` : ''}Shape: {${mode === 'new' ? '"limits": {"countries": [], "from_year": null, "to_year": null, "source_types": []}, ' : ''}"goal": "what this search must establish", "questions": ["key question", ...max 5], "queries": [{"q": "...", "channel": "web|academic", "lang": "th|en", "target": "${st.settings.source_types.join('|')}", "country": "English country name or empty", "why": "what this query should find"}]}`,
  });
  if (mode === 'new') st.settings = { ...readLimits(d.limits, p.lang), level: st.settings.level };
  const plan = { goal: str(d.goal), questions: arr(d.questions).map(str).slice(0, 5), queries: normaliseQueries(d.queries, st, L), mode, focus, created_at: now() };
  if (!plan.queries.length) fail('ai_format', 'The plan had no usable queries');
  sql('UPDATE stages SET plan=?, settings=? WHERE project_id=? AND n=?', JSON.stringify(plan), JSON.stringify(st.settings), p.id, st.n);
  return plan;
}

const active = new Map(); // runId -> AbortController
export const cancelRun = (id) => active.get(Number(id))?.abort();

/** Starts a run. The run plans its own queries, so the user only has to press one button. */
export function startRun(pid, n, body = {}) {
  const ask = cleanAsk(body), p = loadProject(pid), st = loadStage(pid, n);
  requireAI();
  st.settings = { ...(ask.mode === 'new' ? defaultSettings(p.lang) : st.settings), level: researchLevel() };
  if (get("SELECT id FROM runs WHERE project_id=? AND status='running'", p.id)) fail('busy', 'A run is already in progress for this project');
  const base = ask.mode === 'new' ? null : latestRun(p.id, st.n) || fail('invalid', 'Run the first research before a follow-up');
  const canWeb = tavily.ready() && usage('tavily').remaining > 0;
  if (!canWeb && !wantsAcademic(st.settings)) fail(tavily.ready() ? 'quota' : 'no_key', 'Web search is not available', { provider: 'tavily', resets: 'month' });
  const id = Number(sql('INSERT INTO runs(project_id,n,status,level,queries,created_at,mode,focus,base_run) VALUES(?,?,?,?,?,?,?,?,?)', p.id, st.n, 'running', st.settings.level, '[]', now(), ask.mode, ask.focus, base?.id ?? null).lastInsertRowid);
  // A follow-up keeps the sources of the result it builds on; their saved assessments are reused.
  if (base) for (const s of runSources(base.id)) if (s.excluded !== 'irrelevant') sql('INSERT INTO run_sources(run_id,source_id) VALUES(?,?)', id, s.id);
  if (st.status === 'not_started') sql("UPDATE stages SET status='in_progress' WHERE project_id=? AND n=?", p.id, st.n);
  execute(id, p, st, { search: true });
  return id;
}
/** Analyses sources that an earlier run already saved, without searching again. */
export function resumeRun(id) {
  const r = get('SELECT * FROM runs WHERE id=?', Number(id)) || fail('not_found', 'run not found');
  if (r.status === 'running' || r.status === 'done') fail('invalid', 'This run cannot be resumed');
  if (get("SELECT id FROM runs WHERE project_id=? AND status='running'", r.project_id)) fail('busy', 'A run is already in progress for this project');
  requireAI();
  if (!get('SELECT 1 FROM run_sources WHERE run_id=?', r.id)) fail('invalid', 'No saved sources to analyse');
  sql("UPDATE runs SET status='running', error=NULL WHERE id=?", r.id);
  const st = loadStage(r.project_id, r.n);
  st.settings.level = r.level;
  execute(r.id, loadProject(r.project_id), st, { search: false });
}

async function execute(runId, p, st, { search }) {
  const ctl = new AbortController();
  active.set(runId, ctl);
  const logs = JSON.parse(get('SELECT log FROM runs WHERE id=?', runId).log);
  const log = (code, data = {}) => { logs.push({ t: now(), code, ...data }); sql('UPDATE runs SET log=? WHERE id=?', JSON.stringify(logs), runId); };
  const row = get('SELECT mode, focus, base_run FROM runs WHERE id=?', runId), L = levelFor(st, row.mode), had = row.base_run ? countSources({ runId }) : 0;
  const c = { runId, p, st, L: { ...L, maxSources: had + Math.min(L.maxSources, had ? (L.web + L.academic) * L.perQuery : Infinity) }, mode: row.mode, focus: row.focus, base: row.base_run ? get('SELECT result FROM runs WHERE id=?', row.base_run) : null, log, signal: ctl.signal, limits: new Set(logs.filter((x) => x.code === 'provider_stopped').map((x) => x.provider)) };
  try {
    await waitNote.run((provider, seconds) => log('wait', { provider, seconds }), async () => {
      if (search) {
        log('plan');
        const { queries } = await makePlan(p.id, st.n, { mode: row.mode, focus: row.focus }, st, ctl.signal);
        sql('UPDATE runs SET queries=? WHERE id=?', JSON.stringify(queries), runId);
        await searchRounds(c, queries); await readFullText(c); await checkDois(c);
      }
      const result = await analyse(c);
      tx(() => {
        sql("UPDATE runs SET status='done', result=?, finished_at=? WHERE id=?", JSON.stringify(result), now(), runId);
        sql('UPDATE stages SET active_run=?, draft=\'\' WHERE project_id=? AND n=?', runId, p.id, st.n);
      });
      log('done');
      if (search && tavily.ready() && !c.limits.has('tavily')) tavily.test().catch(() => {}); // free call that refreshes the real credit count
    });
  } catch (e) {
    if (!e.code || e instanceof TypeError) console.error(e);
    sql('UPDATE runs SET status=?, error=?, finished_at=? WHERE id=?', e.code === 'cancelled' ? 'cancelled' : 'failed', JSON.stringify({ code: e.code || 'internal', message: e.code ? e.message : 'internal error', provider: e.provider, resets: e.resets }), now(), runId);
  } finally { active.delete(runId); }
}

// ---------- search ----------
const keyOf = (x) => (x.doi ? `doi:${x.doi}` : `url:${x.url.replace(/^https?:\/\/(www\.)?/, '').replace(/[#?].*$/, '').replace(/\/$/, '').toLowerCase()}${/[?&](id|p|article|newsid)=/i.exec(x.url) ? x.url.slice(x.url.indexOf('?')) : ''}`);

function saveSource(c, x) {
  const cap = c.L.chars, full = x.text?.trim() || '';
  const body = full.length > 400 ? full : '';
  const content = body ? body.slice(0, cap) : x.abstract || x.snippet || '';
  const read_level = body ? (body.length <= cap ? 'full' : 'partial') : x.abstract ? 'abstract' : x.snippet ? 'snippet' : 'metadata';
  const { text, snippet, ...meta } = x;
  const type = x.provider === 'tavily' ? typeByDomain(x.url) : x.kind;
  const data = { ...meta, abstract: x.abstract ? clip(x.abstract, 6000) : null, snippet: snippet ? clip(snippet, 1500) : null, type, type_from: type ? 'rule' : null, read_level, read_chars: content.length, total_chars: body.length || null, accessed: now().slice(0, 10) };
  const key = keyOf(x);
  let row = get('SELECT id, num, data, content FROM sources WHERE project_id=? AND key=?', c.p.id, key);
  if (!row) {
    const num = (get('SELECT MAX(num) m FROM sources WHERE project_id=?', c.p.id).m || 0) + 1;
    const id = Number(sql('INSERT INTO sources(project_id,num,key,data,content,created_at) VALUES(?,?,?,?,?,?)', c.p.id, num, key, JSON.stringify(data), content, now()).lastInsertRowid);
    row = { id, num };
  } else if (content.length > row.content.length) {
    const old = JSON.parse(row.data);
    sql('UPDATE sources SET data=?, content=? WHERE id=?', JSON.stringify({ ...old, read_level, read_chars: content.length, total_chars: data.total_chars }), content, row.id);
  }
  return Number(sql('INSERT OR IGNORE INTO run_sources(run_id,source_id) VALUES(?,?)', c.runId, row.id).changes) > 0;
}
const countSources = (c) => get('SELECT COUNT(*) k FROM run_sources WHERE run_id=?', c.runId).k;

function stopProvider(c, provider, e) {
  if (c.limits.has(provider)) return;
  c.limits.add(provider);
  c.log('provider_stopped', { provider, reason: e.code, resets: e.resets });
}
async function searchOne(c, q, round) {
  const s = c.st.settings, opts = { limit: c.L.perQuery, from: s.from, to: s.to, signal: c.signal };
  // Crossref joins in when OpenAlex cannot be used, so a stopped service does not end the academic search.
  const providers = q.channel === 'web' ? [tavily] : [openalex, ...(getSetting('use_semanticscholar', false) ? [semanticscholar] : []), crossref];
  let openalexOk = false;
  for (const pr of providers) {
    if (pr === crossref && openalexOk) continue;
    if (c.limits.has(pr.id)) continue;
    if (!pr.ready()) { stopProvider(c, pr.id, { code: 'no_key' }); continue; }
    const o = { ...opts };
    if (pr === tavily) {
      o.depth = c.L.depth;
      o.country = q.country || (s.geo === 'thailand' ? 'thailand' : null);
      const prefer = str(s.prefer).split(/[\s,]+/).map((d) => d.replace(/^https?:\/\//, '').replace(/\/.*$/, '')).filter((d) => /^[\w.-]+\.[a-z]{2,}$/i.test(d));
      if (q.target === 'government' && s.geo === 'thailand') prefer.push(...TH_GOV);
      if (ACADEMIC_TYPES.includes(q.target) && q.lang === 'th') prefer.push('tci-thaijo.org');
      o.prefer = [...new Set(prefer)];
    }
    let found = [], error = null, cached = false;
    try {
      // The same question within a week is answered from the saved copy and costs no quota.
      const { signal, ...plain } = o, key = createHash('sha256').update(JSON.stringify([pr.id, q.q, plain])).digest('hex');
      const hit = get('SELECT value FROM api_cache WHERE key=? AND created_at>?', key, new Date(Date.now() - 7 * 86400_000).toISOString());
      if (hit) { found = JSON.parse(hit.value); cached = true; } else {
        found = await pr.search(q.q, o);
        if (found.length) sql('INSERT OR REPLACE INTO api_cache(key,value,created_at) VALUES(?,?,?)', key, JSON.stringify(found), now());
      }
      if (pr === openalex) openalexOk = true;
    } catch (e) {
      if (e.code === 'cancelled') throw e;
      if (!e.code) throw e;
      error = e.code;
      if (['quota', 'bad_key', 'no_key', 'network'].includes(e.code)) stopProvider(c, pr.id, e);
    }
    const inRange = found.filter((x) => !x.year || ((!s.from || x.year >= s.from) && (!s.to || x.year <= s.to)));
    let fresh = 0;
    tx(() => { for (const x of inRange) if (countSources(c) < c.L.maxSources && saveSource(c, x)) fresh++; });
    sql('INSERT INTO searches(project_id,run_id,n,provider,query,lang,round,results,error,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)', c.p.id, c.runId, c.st.n, pr.id, q.q, q.lang, round, found.length, error, now());
    c.log('search', { provider: pr.id, q: q.q, round, found: found.length, fresh, cached, out_of_range: found.length - inRange.length, error });
  }
}
async function searchRounds(c, queries) {
  let qs = queries;
  for (let round = 1; round <= c.L.rounds && qs.length; round++) {
    c.log('round', { round, of: c.L.rounds });
    for (const q of qs) await searchOne(c, q, round);
    if (round === c.L.rounds || countSources(c) >= c.L.maxSources) break;
    const have = runSources(c.runId);
    const done = JSON.stringify(all('SELECT query, provider, results FROM searches WHERE run_id=?', c.runId));
    const d = await askJSON({
      system: RULES(c.p.lang), signal: c.signal,
      prompt: `Decide whether more searching is needed for stage ${c.st.n} (${STAGES[c.st.n - 1].title.en}).
<data name="brief">\n${briefText(c.p)}\n</data>
<data name="limits">\n${limitsText(c.st)}\n</data>
Topics: ${topicList(c.st, 'en').join('; ')}
<data name="searches_done">${done}</data>
<data name="found">\n${have.map((s) => `S${s.num} ${s.title} (${s.year || 'no year'}) ${clip(s.content, 250)}`).join('\n') || '(nothing)'}\n</data>
If a topic has no usable source, or sources disagree and need a tie-breaker, propose up to ${c.L.web} web and ${c.L.academic} academic queries that differ from those already done. If the evidence is enough, set "enough" to true and give no queries.
Shape: {"enough": true, "missing": ["..."], "queries": [{"q": "", "channel": "web|academic", "lang": "th|en", "target": "", "country": "", "why": ""}]}`,
    });
    c.log('gap_check', { enough: d.enough === true, missing: arr(d.missing).map(str).slice(0, 6) });
    if (d.enough === true) break;
    qs = normaliseQueries(d.queries, c.st, c.L);
  }
}
async function readFullText(c) {
  if (!c.L.fullText || !tavily.ready() || c.limits.has('tavily')) return;
  const todo = runSources(c.runId).filter((s) => s.oa_url && ['abstract', 'metadata'].includes(s.read_level)).slice(0, c.L.fullText);
  if (!todo.length) return;
  try {
    const got = await tavily.extract(todo.map((s) => s.oa_url), { signal: c.signal });
    let ok = 0;
    for (const s of todo) {
      const text = (got[s.oa_url] || '').trim();
      if (text.length < 1500) continue;
      const content = text.slice(0, c.L.chars);
      const { id, num, content: _c, assessment, excluded, ...data } = s;
      sql('UPDATE sources SET data=?, content=? WHERE id=?', JSON.stringify({ ...data, read_level: text.length <= c.L.chars ? 'full' : 'partial', read_chars: content.length, total_chars: text.length }), content, id);
      ok++;
    }
    c.log('full_text', { tried: todo.length, ok });
  } catch (e) { if (e.code === 'cancelled' || !e.code) throw e; c.log('full_text', { tried: todo.length, ok: 0, error: e.code }); if (e.code === 'quota') stopProvider(c, 'tavily', e); }
}
async function checkDois(c) {
  const todo = runSources(c.runId).filter((s) => s.doi && !s.doi_status).slice(0, c.L.doiChecks);
  let verified = 0, checked = 0;
  for (const s of todo) {
    try {
      const v = await crossref.verify(s.doi, s.title, { signal: c.signal });
      const { id, num, content, assessment, excluded, ...data } = s;
      data.doi_status = v.status; checked++;
      if (v.status === 'verified') {
        verified++;
        const m = v.meta;
        Object.assign(data, { names: m.names.length ? m.names : null, venue: m.venue || data.venue, volume: m.volume || data.volume, issue: m.issue || data.issue, pages: m.pages || data.pages, publisher: m.publisher || data.publisher, year: data.year || m.year });
      }
      sql('UPDATE sources SET data=? WHERE id=?', JSON.stringify(data), id);
    } catch (e) { if (e.code === 'cancelled' || !e.code) throw e; if (['quota', 'network', 'rate_limited'].includes(e.code)) { stopProvider(c, 'crossref', e); break; } }
  }
  if (todo.length) c.log('doi_check', { checked, verified });
}

// ---------- analysis ----------
const sourceBlock = (s) => `<source id="S${s.num}" type="${s.type || 'unknown'}" year="${s.year || 'unknown'}" read="${s.read_level}">\nTitle: ${s.title}\nPublisher: ${s.venue || s.publisher || 'unknown'}\n${s.content}\n</source>`;

/** Judgements depend on the brief, the stage and the target; while those are unchanged an earlier judgement still holds. */
const contextKey = (c) => createHash('sha256').update(JSON.stringify([c.p.name, c.p.brief, c.p.lang, c.st.n, c.st.settings.geo, c.st.settings.countries || ''])).digest('hex').slice(0, 16);
const whyOut = (c, type, a) => (!c.st.settings.source_types.includes(type) ? 'type' : a.irrelevant ? 'irrelevant' : null);

async function assess(c, sources) {
  const ctx = contextKey(c);
  let reused = 0;
  for (const s of sources) {
    if (s.assessment) continue;
    const old = all('SELECT rs.assessment FROM run_sources rs JOIN runs r ON r.id=rs.run_id WHERE rs.source_id=? AND r.n=? AND rs.assessment IS NOT NULL ORDER BY r.id DESC LIMIT 5', s.id, c.st.n).map((x) => JSON.parse(x.assessment)).find((a) => a.ctx === ctx && a.read === s.content.length && a.grade);
    if (!old) continue;
    s.assessment = old; reused++;
    sql('UPDATE run_sources SET assessment=?, excluded=? WHERE run_id=? AND source_id=?', JSON.stringify(old), whyOut(c, s.type || 'web', old), c.runId, s.id);
  }
  if (reused) c.log('assess_reused', { n: reused });
  const pending = sources.filter((s) => !s.assessment && !s.excluded);
  for (let i = 0; i < pending.length; i += ASSESS_BATCH) {
    const batch = pending.slice(i, i + ASSESS_BATCH);
    c.log('assess', { from: i + 1, to: i + batch.length, total: pending.length });
    const d = await askJSON({
      system: RULES(c.p.lang), signal: c.signal,
      prompt: `Judge each source for this project. Use only the text given; when something is not stated, use null.
<data name="brief">\n${briefText(c.p)}\n</data>
Stage: ${STAGES[c.st.n - 1].title.en}
<data name="limits">\n${limitsText(c.st)}\n</data>
${batch.map(sourceBlock).join('\n')}

Scores are integers 0 to 3 (0 = none/poor, 3 = strong) with a short reason, or null when the text does not say.
method = soundness of the study method; sample = size and fit of the sample; relevance = relevance to the brief and stage; area = fit with the geographic area and target group; consistency = agreement with the other sources here (null if nothing comparable).
type: research (thesis, preprint, institute study), journal, government, market_research, company, news, web.
Shape: {"sources": [{"id": "S1", "type": "...", "method": {"score": 2, "reason": ""}, "sample": {"score": null, "reason": ""}, "relevance": {"score": 3, "reason": ""}, "area": {"score": 1, "reason": ""}, "consistency": {"score": null, "reason": ""}, "study_method": "how the study was done, or null", "study_sample": "who/how many, or null", "findings": "findings that matter for this project, or null", "limitations": "limits stated by the source or visible in the text, or null", "use_reason": "why this source helps the project, or null"}]}`,
    });
    const by = new Map(arr(d.sources).map((x) => [str(x?.id).replace(/\D/g, ''), x]));
    for (const s of batch) {
      const a = by.get(String(s.num));
      const { id, num, content, assessment, excluded, ...data } = s;
      if (a && !data.type) { data.type = SOURCE_TYPES.includes(a.type) ? a.type : 'web'; data.type_from = 'ai'; sql('UPDATE sources SET data=? WHERE id=?', JSON.stringify(data), id); }
      const type = data.type || 'web';
      const g = gradeSource({ ...data, type }, a);
      const n = (k) => (a?.[k] ? str(a[k]) : null);
      const out = { ...g, study_method: n('study_method'), study_sample: n('study_sample'), findings: n('findings'), limitations: n('limitations'), use_reason: n('use_reason'), irrelevant: a?.relevance?.score === 0, ctx, read: s.content.length };
      sql('UPDATE run_sources SET assessment=?, excluded=? WHERE run_id=? AND source_id=?', JSON.stringify(out), whyOut(c, type, out), c.runId, id);
    }
  }
}

function coverage(c, used, allSources) {
  const logs = JSON.parse(get('SELECT log FROM runs WHERE id=?', c.runId).log);
  const count = (f) => used.filter(f).length;
  return {
    found: allSources.length, used: used.length,
    excluded_type: allSources.filter((s) => s.excluded === 'type').length, excluded_irrelevant: allSources.filter((s) => s.excluded === 'irrelevant').length,
    read: { full: count((s) => s.read_level === 'full'), partial: count((s) => s.read_level === 'partial'), abstract: count((s) => s.read_level === 'abstract'), snippet: count((s) => s.read_level === 'snippet'), metadata: count((s) => s.read_level === 'metadata') },
    grades: Object.fromEntries(['A', 'B', 'C', 'D'].map((g) => [g, count((s) => s.assessment?.grade === g)])),
    stopped: logs.filter((x) => x.code === 'provider_stopped').map(({ provider, reason }) => ({ provider, reason })),
    rounds: logs.filter((x) => x.code === 'round').length, model: activeAI().model(),
  };
}

/** Keeps the prompt inside the free tier's tokens-per-minute limit by shortening long texts evenly. */
function fit(sources, budget = 240_000) {
  const total = sources.reduce((a, s) => a + s.content.length, 0);
  if (total <= budget) return sources;
  const cap = Math.max(800, Math.floor(budget / sources.length));
  return sources.map((s) => ({ ...s, content: s.content.slice(0, cap) }));
}
const TASK = {
  new: () => '',
  more: (f) => `This updates an earlier result with extra evidence on: "${f}".`,
  deep: (f) => `This updates an earlier result with a deeper look at: "${f}". Give that part the most detail.`,
  compare: (f) => `This updates an earlier result with a comparison: "${f}". One table must compare the sides on the same measures; write "–" where a side has no evidence.`,
};

async function analyse(c) {
  await assess(c, runSources(c.runId));
  const everything = runSources(c.runId), used = everything.filter((s) => !s.excluded);
  const cov = coverage(c, used, everything);
  if (!used.length) return { insufficient: true, coverage: cov };
  c.log('analyse', { sources: used.length });
  const S = STAGES[c.st.n - 1], sources = new Map(used.map((s) => [s.num, { text: `${s.title}\n${s.content}\n${s.abstract || ''}` }]));
  const topics = topicList(c.st, c.p.lang), talk = talkText(c.p.id, S.n), agreed = c.base ? workingConclusion(c.p.id, S.n)?.text : '';
  const d = await askJSON({
    system: RULES(c.p.lang), signal: c.signal,
    prompt: `Write the study result for stage ${S.n}: ${S.title.en}. ${S.purpose.en}
<data name="brief">\n${briefText(c.p)}\n</data>
<data name="confirmed_conclusions">\n${confirmedText(c.p.id, 10, S.n)}\n</data>
<data name="decisions">\n${decisionsText(c.p.id)}\n</data>
<data name="limits">\n${limitsText(c.st)}\n</data>
${agreed ? `<data name="current_conclusion">\n${agreed}\n</data>\nBuild "conclusion_draft" on the current conclusion: keep what the user chose, and change it where the new evidence calls for it.\n` : ''}${talk ? `<data name="conversation">\n${talk}\n</data>\nTake the user's objections and choices into account. They steer the focus; facts still come only from the sources.\n` : ''}${TASK[c.mode](c.focus)}${c.base ? `\n<data name="earlier_result">\n${str(JSON.parse(c.base.result || '{}').summary)}\n</data>\nIn "focus_answer" answer the user's follow-up directly, and say honestly when the evidence does not settle it.` : ''}
${fit(used).map((s) => sourceBlock(s).replace('<source ', `<source grade="${s.assessment?.grade || 'none'}" `)).join('\n')}

Topics, use these titles: ${topics.map((t) => `"${t}"`).join(', ')}

Every finding has a kind:
- fact: stated by a source. It needs evidence with "quote" copied word for word from that source's text (one unbroken passage of 5 to 30 words, original language, no edits). Quotes are checked by software and a fact whose quote is not found is downgraded.
- inference: your conclusion drawn from sources. List the sources, quote may be empty.
- hypothesis: plausible, still needs proof.
- unverified: a claim that the sources cannot confirm.
If a topic has no evidence, give it an empty findings list and explain what is missing in "missing". Do not fill gaps from memory. Prefer grade A and B sources; say when a point rests only on C or D. Keep figures in the unit and scale of the source.
Give 2 to 4 real options the user could choose at this stage, with honest pros and cons, and recommend one.
"tables": ${S.table}. Put source marks such as [S3] in cells with figures and write "–" when unknown.
Shape: {${c.base ? '"focus_answer": {"text": "2 to 5 sentences with [S#] marks", "enough": true}, ' : ''}"summary": "3 to 5 sentences with [S#] marks", "topics": [{"title": "", "findings": [{"text": "", "kind": "fact|inference|hypothesis|unverified", "evidence": [{"source": "S1", "quote": ""}]}], "missing": ""}], "tables": [{"title": "", "columns": [""], "rows": [[""]]}], "conflicts": [{"issue": "", "sources": ["S1", "S2"], "explanation": ""}], "gaps": ["what still needs research"], "options": [{"name": "", "description": "", "pros": [""], "cons": [""], "sources": ["S1"], "brief_fit": "how it fits the brief"}], "recommendation": {"option": "name", "reason": "with [S#] marks", "confidence": "high|medium|low"}, "conclusion_draft": "the answer of this stage that the next stage will build on, 2 to 5 plain sentences with one clear direction and [S#] marks", "next_scope": "scope suggested for the next stage", "lesson": {"concept": "one idea or framework worth learning from this stage", "explanation": "plain explanation using this project as the example", "check_question": "a question that lets the user test their understanding"}}`,
  });
  const nums = new Set(sources.keys()), cc = (t) => cleanCitations(str(t), nums);
  const ids = (l) => [...new Set(arr(l).map((x) => Number(str(x).replace(/\D/g, ''))).filter((x) => nums.has(x)))];
  const result = {
    insufficient: false, coverage: cov, focus: c.base ? { mode: c.mode, text: c.focus, answer: cc(d.focus_answer?.text), enough: d.focus_answer?.enough === true } : null, summary: cc(d.summary),
    topics: arr(d.topics).map((t) => ({ title: str(t?.title), findings: arr(t?.findings).map((f) => checkFinding(f || {}, sources)).filter((f) => f.text), missing: str(t?.missing) })).filter((t) => t.title),
    tables: arr(d.tables).slice(0, 3).map((t) => ({ title: str(t?.title), columns: arr(t?.columns).map(str), rows: arr(t?.rows).map((r) => arr(r).map(cc)) })).filter((t) => t.columns.length && t.rows.length),
    conflicts: arr(d.conflicts).map((x) => ({ issue: str(x?.issue), sources: ids(x?.sources), explanation: cc(x?.explanation) })).filter((x) => x.issue),
    gaps: arr(d.gaps).map(str).filter(Boolean),
    options: arr(d.options).slice(0, 5).map((o) => ({ name: str(o?.name), description: cc(o?.description), pros: arr(o?.pros).map(cc), cons: arr(o?.cons).map(cc), sources: ids(o?.sources), brief_fit: cc(o?.brief_fit) })).filter((o) => o.name),
    recommendation: { option: str(d.recommendation?.option), reason: cc(d.recommendation?.reason), confidence: ['high', 'medium', 'low'].includes(d.recommendation?.confidence) ? d.recommendation.confidence : 'low' },
    conclusion_draft: cc(d.conclusion_draft), next_scope: str(d.next_scope), lesson: { concept: str(d.lesson?.concept), explanation: str(d.lesson?.explanation), check_question: str(d.lesson?.check_question) },
    second_check: null,
  };
  if (c.L.verify) await secondCheck(c, result, used);
  return result;
}

/** Academic and Deep levels: a separate pass that sees only claims and source texts. */
async function secondCheck(c, result, used) {
  const facts = result.topics.flatMap((t) => t.findings).filter((f) => f.kind === 'fact');
  if (!facts.length) return;
  c.log('second_check', { claims: facts.length });
  const need = new Set(facts.flatMap((f) => f.evidence.map((e) => e.source)));
  try {
    const d = await askJSON({
      system: RULES(c.p.lang), signal: c.signal,
      prompt: `Check claims written by someone else. For each claim decide whether the cited source text supports it: "supported", "partial" (overstated, wrong scope, year, area or unit) or "unsupported".
${fit(used.filter((s) => need.has(s.num))).map(sourceBlock).join('\n')}
<data name="claims">\n${facts.map((f, i) => `${i + 1}. ${f.text} (cites ${f.evidence.map((e) => `S${e.source}`).join(', ')})`).join('\n')}\n</data>
Shape: {"checks": [{"claim": 1, "verdict": "supported|partial|unsupported", "note": "short reason when not supported"}]}`,
    });
    const tally = { supported: 0, partial: 0, unsupported: 0, unchecked: 0 };
    const by = new Map(arr(d.checks).map((x) => [Number(x?.claim), x]));
    facts.forEach((f, i) => {
      const v = by.get(i + 1);
      if (!v || !(v.verdict in tally)) { tally.unchecked++; return; }
      tally[v.verdict]++;
      if (v.verdict === 'partial') { f.flags.push('second_check_partial'); f.note = str(v.note); }
      if (v.verdict === 'unsupported') { f.kind = 'unverified'; f.flags.push('second_check_failed'); f.note = str(v.note); }
    });
    result.second_check = tally;
  } catch (e) {
    if (e.code === 'cancelled' || !e.code) throw e;
    result.second_check = { error: e.code }; // the first analysis is still valid, the UI says this step did not run
  }
}
