// Project state: create, update, confirm conclusions and flag the stages that a change affects.
import { all, get, now, run as sql, tx } from './db.js';
import { BRIEF_FIELDS, SCOPE_FIELDS, latestRun, loadProject, loadStage, runSources } from './context.js';
import { fail } from './errors.js';
import { defaultSettings } from './research.js';
import { GEO, LEVELS, SOURCE_TYPES, STAGES, downstream } from './stages.js';

const text = (v, max = 5000) => (typeof v === 'string' ? v.slice(0, max) : '');
const cleanBrief = (b = {}) => Object.fromEntries(BRIEF_FIELDS.map((k) => [k, text(b[k])]));

export function createProject({ name, brief, lang }) {
  if (!text(name).trim()) fail('invalid', 'Project name is required');
  return tx(() => {
    const t = now(), id = Number(sql('INSERT INTO projects(name,brief,lang,created_at,updated_at) VALUES(?,?,?,?,?)', text(name, 200).trim(), JSON.stringify(cleanBrief(brief)), lang === 'en' ? 'en' : 'th', t, t).lastInsertRowid);
    for (const s of STAGES) sql('INSERT INTO stages(project_id,n,settings) VALUES(?,?,?)', id, s.n, JSON.stringify(defaultSettings()));
    return id;
  });
}
export function listProjects() {
  return all('SELECT id, name, brief, updated_at FROM projects ORDER BY updated_at DESC').map((p) => ({ id: p.id, name: p.name, question: JSON.parse(p.brief).question, updated_at: p.updated_at, stages: all('SELECT n, status FROM stages WHERE project_id=? ORDER BY n', p.id), sources: get('SELECT COUNT(*) c FROM sources WHERE project_id=?', p.id).c }));
}
/** Switches the stage to an earlier result. */
export function useRun(pid, n, runId) {
  get('SELECT 1 FROM runs WHERE id=? AND project_id=? AND n=? AND result IS NOT NULL', Number(runId), Number(pid), Number(n)) || fail('not_found', 'run not found');
  sql('UPDATE stages SET active_run=? WHERE project_id=? AND n=?', Number(runId), Number(pid), Number(n));
}
export const touch = (id) => sql('UPDATE projects SET updated_at=? WHERE id=?', now(), Number(id));

/** Marks finished later stages for review. Returns [{n, how}]. */
function flag(pid, from, before, after) {
  const targets = from === 0 ? new Map(STAGES.map((s) => [s.n, 'direct'])) : downstream(from), hit = [];
  for (const [n, how] of targets) {
    const st = loadStage(pid, n);
    if (!st.conclusion && !get('SELECT 1 FROM runs WHERE project_id=? AND n=? AND result IS NOT NULL', pid, n)) continue;
    const old = st.review.find((r) => r.from === from);
    const review = [...st.review.filter((r) => r.from !== from), { from, how, at: now(), before: old?.before ?? before, after }];
    sql("UPDATE stages SET status='needs_review', review=? WHERE project_id=? AND n=?", JSON.stringify(review), pid, n);
    hit.push({ n, how });
  }
  return hit;
}
export function updateProject(id, { name, brief, lang }) {
  const p = loadProject(id), next = cleanBrief({ ...p.brief, ...brief });
  const changed = BRIEF_FIELDS.filter((k) => next[k].trim() !== (p.brief[k] || '').trim());
  return tx(() => {
    sql('UPDATE projects SET name=?, brief=?, lang=?, updated_at=? WHERE id=?', text(name, 200).trim() || p.name, JSON.stringify(next), lang === 'en' || lang === 'th' ? lang : p.lang, now(), p.id);
    const show = (b) => changed.map((k) => `${k}: ${b[k] || '-'}`).join('\n');
    return { flagged: changed.length ? flag(p.id, 0, show(p.brief), show(next)) : [] };
  });
}
export function deleteProject(id) {
  loadProject(id);
  if (get("SELECT 1 FROM runs WHERE project_id=? AND status='running'", Number(id))) fail('busy', 'A run is in progress');
  sql('DELETE FROM projects WHERE id=?', Number(id));
}

export function updateStage(pid, n, { scope, settings, topics }) {
  const st = loadStage(pid, n), thisYear = new Date().getFullYear();
  if (scope) st.scope = Object.fromEntries(SCOPE_FIELDS.map((k) => [k, text(scope[k], 2000)]));
  if (settings) {
    const s = { ...st.settings, ...settings }, year = (v) => (v === null || v === '' ? null : Number.isInteger(Number(v)) && v >= 1900 && v <= thisYear ? Number(v) : fail('invalid', 'Year is out of range'));
    st.settings = { level: LEVELS[s.level] ? s.level : 'standard', geo: GEO.includes(s.geo) ? s.geo : 'thailand', countries: text(s.countries, 300), source_types: SOURCE_TYPES.filter((t) => s.source_types?.includes(t)), from: year(s.from), to: year(s.to), prefer: text(s.prefer, 500) };
    if (!st.settings.source_types.length) fail('invalid', 'Choose at least one source type');
    if (st.settings.from && st.settings.to && st.settings.from > st.settings.to) fail('invalid', 'Year range is reversed');
  }
  if (Array.isArray(topics)) st.topics = topics.slice(0, 30).map((t) => ({ title: text(t.title, 120).trim(), why: text(t.why, 400), on: t.on !== false })).filter((t) => t.title);
  sql('UPDATE stages SET scope=?, settings=?, topics=? WHERE project_id=? AND n=?', JSON.stringify(st.scope), JSON.stringify(st.settings), JSON.stringify(st.topics), st.project_id, st.n);
  touch(pid);
}

export function addDecision(pid, n, { choice, reason, assessment_id }) {
  loadStage(pid, n);
  if (!text(choice).trim() || !text(reason).trim()) fail('invalid', 'A decision needs a choice and a reason');
  const a = assessment_id ? get('SELECT * FROM assessments WHERE id=? AND project_id=?', Number(assessment_id), Number(pid)) : null;
  const res = a && JSON.parse(a.result);
  sql('INSERT INTO decisions(project_id,n,kind,choice,reason,ai_stance,ai_advice,created_at) VALUES(?,?,?,?,?,?,?,?)', Number(pid), Number(n), 'scope', text(choice).trim(), text(reason).trim(), res?.stance || null, res?.advice || null, now());
  touch(pid);
}
export function confirmStage(pid, n, { conclusion, reason, next_scope }) {
  const st = loadStage(pid, n), c = text(conclusion, 10000).trim(), ns = text(next_scope, 3000).trim();
  if (!c) fail('invalid', 'The conclusion is empty');
  const first = !st.conclusion, changed = st.conclusion !== c || st.next_scope !== ns;
  if (changed && !text(reason).trim()) fail('invalid', 'Please give a reason for this conclusion');
  return tx(() => {
    sql("UPDATE stages SET conclusion=?, next_scope=?, status='confirmed', confirmed_at=?, review='[]' WHERE project_id=? AND n=?", c, ns, now(), st.project_id, st.n);
    const why = text(reason).trim() || (st.review.length ? 'ทบทวนแล้ว ยังใช้ข้อสรุปเดิม / Reviewed, conclusion unchanged' : '');
    if (why) sql('INSERT INTO decisions(project_id,n,kind,choice,reason,created_at) VALUES(?,?,?,?,?,?)', st.project_id, st.n, changed ? 'conclusion' : 'review', c, why, now());
    touch(pid);
    return { flagged: changed ? flag(st.project_id, st.n, first ? '(ยังไม่มีข้อสรุป / no conclusion yet)' : `${st.conclusion}\n${st.next_scope}`, `${c}\n${ns}`) : [] };
  });
}

const publicSource = ({ content, ...s }) => ({ ...s, text_preview: content.slice(0, 1500) });
export function stageBundle(pid, n) {
  const st = loadStage(pid, n), r = latestRun(pid, n), last = get('SELECT id, status, level, log, error, created_at, mode, focus FROM runs WHERE project_id=? AND n=? ORDER BY id DESC LIMIT 1', Number(pid), Number(n));
  return {
    ...st, result: r ? { run_id: r.id, level: r.level, at: r.finished_at, ...r.result } : null,
    sources: r ? runSources(r.id).map(publicSource) : [],
    last_run: last ? { ...last, log: JSON.parse(last.log), error: parseError(last.error), saved: get('SELECT COUNT(*) c FROM run_sources WHERE run_id=?', last.id).c } : null,
    versions: all('SELECT id, level, mode, focus, finished_at FROM runs WHERE project_id=? AND n=? AND result IS NOT NULL ORDER BY id DESC', Number(pid), Number(n)),
    assessments: all('SELECT id, proposal, result, created_at FROM assessments WHERE project_id=? AND n=? ORDER BY id DESC LIMIT 10', Number(pid), Number(n)).map((a) => ({ ...a, result: JSON.parse(a.result) })),
    messages: all('SELECT role, content, created_at FROM messages WHERE project_id=? AND n=? ORDER BY id', Number(pid), Number(n)),
    history: all('SELECT provider, query, lang, round, results, error, created_at FROM searches WHERE project_id=? AND n=? ORDER BY id DESC LIMIT 100', Number(pid), Number(n)),
  };
}
export const parseError = (e) => { try { return e ? JSON.parse(e) : null; } catch { return { code: e }; } };
/** Every source with the most recent assessment it received. */
export function library(pid) {
  return all('SELECT * FROM sources WHERE project_id=? ORDER BY num', Number(pid)).map((s) => {
    const uses = all('SELECT r.n, rs.assessment, rs.excluded FROM run_sources rs JOIN runs r ON r.id=rs.run_id WHERE rs.source_id=? ORDER BY r.id DESC', s.id);
    const last = uses.find((u) => u.assessment);
    return publicSource({ ...JSON.parse(s.data), id: s.id, num: s.num, content: s.content, assessment: last ? JSON.parse(last.assessment) : null, excluded: uses.length && uses.every((u) => u.excluded) ? uses[0].excluded : null, stages: [...new Set(uses.map((u) => u.n))].sort() });
  });
}
export function overview(pid) {
  const p = loadProject(pid), ev = get('SELECT result, created_at FROM evaluations WHERE project_id=? ORDER BY id DESC LIMIT 1', p.id);
  return {
    ...p, stages: all('SELECT n, status, conclusion, next_scope, confirmed_at, review FROM stages WHERE project_id=? ORDER BY n', p.id).map((s) => {
      const r = latestRun(p.id, s.n), f = r && !r.result.insufficient ? r.result.topics.flatMap((t) => t.findings) : [];
      return { ...s, review: JSON.parse(s.review), research: r ? { at: r.finished_at, insufficient: !!r.result.insufficient, used: r.result.coverage.used, facts: f.filter((x) => x.kind === 'fact').length, open: f.filter((x) => x.kind === 'unverified' || x.kind === 'hypothesis').length } : null };
    }),
    decisions: all('SELECT * FROM decisions WHERE project_id=? ORDER BY id DESC', p.id), evaluation: ev ? { ...JSON.parse(ev.result), at: ev.created_at } : null,
    running: get("SELECT id, n FROM runs WHERE project_id=? AND status='running'", p.id) || null, source_count: get('SELECT COUNT(*) c FROM sources WHERE project_id=?', p.id).c,
  };
}
