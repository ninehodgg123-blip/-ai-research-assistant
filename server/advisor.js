// Advisor functions: the conversation of a stage, the brief review and the final evaluation.
import { createHash } from 'node:crypto';
import { all, get, now, run as sql, tx } from './db.js';
import { BRIEF_FIELDS, RULES, briefText, clip, confirmedText, decisionsText, latestRun, loadProject, loadStage, runSources, limitsText, messageMeta, workingConclusion } from './context.js';
import { fail } from './errors.js';
import { askJSON } from './providers/ai.js';
import { STAGES } from './stages.js';
import { cleanCitations } from './verify.js';

const arr = (v) => (Array.isArray(v) ? v : []);
const str = (v) => (typeof v === 'string' ? v : v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));
const digest = (...x) => createHash('sha256').update(JSON.stringify(x)).digest('hex').slice(0, 24);
const projectNums = (pid) => new Set(all('SELECT num FROM sources WHERE project_id=?', pid).map((r) => r.num));

function evidence(pid, n, chars = 700) {
  const r = latestRun(pid, n);
  if (!r) return { text: '(no research has been run for this stage)', has: false };
  const src = runSources(r.id).filter((s) => !s.excluded);
  const res = r.result;
  const body = res.insufficient ? 'The research found no usable evidence.' : [
    ...(res.focus ? [`Latest follow-up (${res.focus.mode}: ${res.focus.text}): ${res.focus.answer}`] : []),
    `Summary: ${res.summary}`,
    ...res.topics.map((t) => `${t.title}:\n${t.findings.map((f) => `- [${f.kind}] ${f.text} ${f.evidence.map((e) => `[S${e.source}]`).join('')}`).join('\n') || '- no evidence'}`),
    `Options: ${res.options.map((o) => `${o.name}: ${o.description}`).join(' | ')}`, `Conflicts: ${res.conflicts.map((x) => x.issue).join(' | ') || 'none'}`, `Gaps: ${res.gaps.join(' | ') || 'none'}`,
  ].join('\n');
  return { has: !res.insufficient, text: `${body}\n\nSources:\n${src.map((s) => `[S${s.num}] grade ${s.assessment?.grade || '-'} ${s.title} (${s.year || 'no year'}, ${s.type}, read: ${s.read_level}) ${clip(s.assessment?.findings || s.content, chars)}`).join('\n')}` };
}
function earlierEvidence(pid, n) {
  const out = [];
  for (const s of STAGES) {
    if (s.n >= n) break;
    const r = latestRun(pid, s.n);
    if (r && !r.result.insufficient) out.push(`Stage ${s.n}: ${clip(r.result.summary, 900)}`);
  }
  return out.join('\n') || '(none)';
}
const head = (p, n) => `<data name="brief">\n${briefText(p)}\n</data>
<data name="confirmed_conclusions">\n${confirmedText(p.id, 10)}\n</data>
<data name="decisions">\n${decisionsText(p.id)}\n</data>
Current stage ${n}: ${STAGES[n - 1].title.en}. ${STAGES[n - 1].purpose.en}`;

const STANCE = ['agree', 'partly', 'disagree'];
/** The one conversation of a stage: the user asks or objects, the AI answers on evidence and may rewrite the conclusion. */
export async function chat(pid, n, text) {
  const p = loadProject(pid), st = loadStage(pid, n), ask = str(text).trim(), ev = evidence(p.id, st.n), now0 = workingConclusion(p.id, st.n);
  if (!ask) fail('invalid', 'Empty message');
  const history = all('SELECT role, content, meta FROM (SELECT * FROM messages WHERE project_id=? AND n=? ORDER BY id DESC LIMIT 12) ORDER BY id', p.id, st.n);
  const system = `${RULES(p.lang)}

You are the advisor beside the user in this stage. The user has seen the result below and now asks about it, objects to it, or tells you which way they want to go. The user may have no research background, so use plain words. Everything you know about the project is below.
${head(p, n)}
<data name="limits">\n${limitsText(st)}\n</data>
<data name="stage_evidence">\n${ev.text}\n</data>
<data name="current_conclusion">\n${now0?.text || '(none yet)'}\n</data>
<data name="earlier_stages">\n${earlierEvidence(p.id, st.n)}\n</data>
Answer from this evidence and mark sources as [S#]. General methods and concepts may be explained from your own knowledge, but say that they are general knowledge. Any market figure or study not listed above must be reported as not found.
When the user objects or wants a direction, weigh it against the evidence and the brief before you answer: say whether it holds, the strongest reason for and against it, whether a student project can really do it, the main risk, and a better alternative if there is one. Evidence about another group, area or period is weak support.
stance: agree, partly (holds only under conditions, or evidence is thin), disagree, or none when the user only asked a question.
conclusion: rewrite the current conclusion in full only when it should change: the user showed a real flaw, or chose a direction. If you disagree with their direction, object first and leave the conclusion unchanged; if they still want it after your objection, respect it and state the unproven part inside the conclusion. Otherwise leave it empty.
search: only when an answer needs evidence that is not above. mode is more, deep or compare.
Shape of every reply: {"answer": "plain text, short paragraphs, may use - lists", "stance": "agree|partly|disagree|none", "conclusion": "", "search": {"mode": "more", "focus": "what to look for, or empty"}}`;
  const past = (m) => { const x = messageMeta(m); return JSON.stringify({ answer: m.content, stance: x?.stance || 'none', conclusion: x?.conclusion || '', search: x?.search || { mode: 'more', focus: '' } }); };
  const d = await askJSON({ system, messages: [...history.map((m) => ({ role: m.role, content: m.role === 'assistant' ? past(m) : m.content })), { role: 'user', content: ask }] });
  const nums = projectNums(p.id), answer = cleanCitations(str(d.answer), nums).trim();
  if (!answer) fail('ai_format', 'Empty answer');
  const focus = str(d.search?.focus).trim().slice(0, 400), changed = now0 ? cleanCitations(str(d.conclusion), nums).trim() : '';
  const meta = { stance: STANCE.includes(d.stance) ? d.stance : 'none', conclusion: changed && changed !== now0?.text ? changed : '', search: focus ? { mode: ['more', 'deep', 'compare'].includes(d.search.mode) ? d.search.mode : 'more', focus } : null };
  tx(() => {
    sql('INSERT INTO messages(project_id,n,role,content,created_at) VALUES(?,?,?,?,?)', p.id, st.n, 'user', ask, now());
    sql('INSERT INTO messages(project_id,n,role,content,created_at,meta) VALUES(?,?,?,?,?,?)', p.id, st.n, 'assistant', answer, now(), JSON.stringify(meta));
    if (meta.conclusion) sql('UPDATE stages SET draft=? WHERE project_id=? AND n=?', meta.conclusion, p.id, st.n);
  });
  return { reply: answer, ...meta };
}

export async function evaluate(pid) {
  const p = loadProject(pid);
  const stages = all('SELECT n, status, conclusion FROM stages WHERE project_id=? ORDER BY n', p.id);
  const done = stages.filter((s) => s.conclusion && s.status !== 'in_progress');
  if (!done.length) fail('invalid', 'Confirm at least one stage first');
  const fields = ['question', ...BRIEF_FIELDS.filter((f) => f !== 'question')].filter((f) => p.brief[f]?.trim());
  const ctx = digest(briefText(p), confirmedText(p.id, 10), decisionsText(p.id), stages.map((s) => [s.n, s.status, latestRun(p.id, s.n)?.id]), p.lang);
  const last = get('SELECT result FROM evaluations WHERE project_id=? ORDER BY id DESC LIMIT 1', p.id);
  if (last && JSON.parse(last.result).ctx === ctx) return { ...JSON.parse(last.result), reused: true };
  const strength = done.map((s) => { const r = latestRun(p.id, s.n); return `Stage ${s.n}: ${r && !r.result.insufficient ? `grades ${JSON.stringify(r.result.coverage.grades)}, findings ${JSON.stringify(tally(r.result))}` : 'no research evidence'}`; }).join('\n');
  const d = await askJSON({
    system: RULES(p.lang),
    prompt: `Evaluate whether the final outcome answers the project brief. Be strict: work that is missing or unsupported is not "met".
${briefText(p)}
<data name="confirmed_conclusions">\n${confirmedText(p.id, 10)}\n</data>
<data name="decisions">\n${decisionsText(p.id)}\n</data>
<data name="evidence_strength">\n${strength}\n</data>
Stages without a confirmed conclusion: ${stages.filter((s) => !done.includes(s)).map((s) => s.n).join(', ') || 'none'}
Judge each of these brief items: ${fields.join(', ')}. The question item may also hold limits and conditions (place, budget, course rules): check each of them and name any that is not met.
Shape: {"items": [{"field": "question", "verdict": "met|partial|not_met|cannot_tell", "reason": "refer to stages by number", "fix": "what to do, or empty"}], "links": "do the nine stages follow logically from one another? name any broken link", "strengths": [""], "weaknesses": [""], "next_steps": ["most important first"]}`,
  });
  const by = new Map(arr(d.items).map((x) => [str(x?.field), x])), V = ['met', 'partial', 'not_met', 'cannot_tell'];
  const items = fields.map((f) => { const x = by.get(f); return { field: f, verdict: V.includes(x?.verdict) ? x.verdict : 'cannot_tell', reason: str(x?.reason), fix: str(x?.fix) }; });
  const result = { items, links: str(d.links), strengths: arr(d.strengths).map(str), weaknesses: arr(d.weaknesses).map(str), next_steps: arr(d.next_steps).map(str), checks: checks(p.id), ctx };
  sql('INSERT INTO evaluations(project_id,result,created_at) VALUES(?,?,?)', p.id, JSON.stringify(result), now());
  return result;
}
export const tally = (res) => res.topics.flatMap((t) => t.findings).reduce((a, f) => ({ ...a, [f.kind]: (a[f.kind] || 0) + 1 }), { fact: 0, inference: 0, hypothesis: 0, unverified: 0 });
/** Counts taken straight from the database, independent of the model. */
export function checks(pid) {
  const st = all('SELECT n, status FROM stages WHERE project_id=?', pid);
  const sum = { fact: 0, inference: 0, hypothesis: 0, unverified: 0 }, grades = { A: 0, B: 0, C: 0, D: 0 };
  for (const s of st) { const r = latestRun(pid, s.n); if (!r || r.result.insufficient) continue; const t = tally(r.result); for (const k in sum) sum[k] += t[k]; for (const g in grades) grades[g] += r.result.coverage.grades[g]; }
  return { confirmed: st.filter((s) => s.status === 'confirmed').length, needs_review: st.filter((s) => s.status === 'needs_review').map((s) => s.n), without_research: st.filter((s) => !latestRun(pid, s.n)).map((s) => s.n), findings: sum, grades };
}

/** Reads the brief like a supervisor would and points out what is vague. Saves nothing. */
export async function reviewBrief(pid) {
  const p = loadProject(pid);
  const d = await askJSON({
    system: RULES(p.lang),
    prompt: `Review this project brief before any research starts. The user may have no research background.
<data name="brief">\n${briefText(p)}\n</data>
Empty items: ${BRIEF_FIELDS.filter((f) => !p.brief[f]?.trim()).join(', ') || 'none'}
Name only problems that would really harm the research: a question that is too broad, cannot be answered with evidence, already assumes a solution, or lacks a group or place. Do not invent facts about the project.
Shape: {"verdict": "ready|improve", "summary": "one or two sentences", "issues": [{"field": "question", "problem": "", "suggestion": ""}], "sharper_question": "a better main question that keeps the user's intent, or empty when it is already good"}`,
  });
  return { verdict: d.verdict === 'ready' ? 'ready' : 'improve', summary: str(d.summary), issues: arr(d.issues).map((x) => ({ field: BRIEF_FIELDS.includes(x?.field) ? x.field : 'question', problem: str(x?.problem), suggestion: str(x?.suggestion) })).filter((x) => x.problem).slice(0, 6), sharper_question: str(d.sharper_question) };
}
