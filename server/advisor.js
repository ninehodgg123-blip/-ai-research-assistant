// Advisor functions: suggest topics, assess the user's choice, chat, impact of a change, final evaluation.
import { createHash } from 'node:crypto';
import { all, get, now, run as sql } from './db.js';
import { BRIEF_FIELDS, RULES, briefText, clip, confirmedText, decisionsText, latestRun, loadProject, loadStage, runSources, scopeText, topicList } from './context.js';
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

export async function suggestTopics(pid, n) {
  const p = loadProject(pid), st = loadStage(pid, n);
  const d = await askJSON({
    system: RULES(p.lang),
    prompt: `${head(p, n)}
Topics already on the list: ${topicList(st, 'en').join('; ')}
Suggest 3 to 5 extra subtopics that this particular project needs at this stage and the list lacks.
Shape: {"topics": [{"title": "short title", "why": "one sentence"}]}`,
  });
  const have = new Set(st.topics.map((t) => t.title));
  const add = arr(d.topics).map((t) => ({ title: str(t?.title).slice(0, 120), why: str(t?.why).slice(0, 400), on: false })).filter((t) => t.title && !have.has(t.title)).slice(0, 5);
  const topics = [...st.topics, ...add];
  sql('UPDATE stages SET topics=? WHERE project_id=? AND n=?', JSON.stringify(topics), p.id, st.n);
  return topics;
}

const STANCE = ['support', 'conditional', 'disagree', 'insufficient'];
export async function assessChoice(pid, n, proposal) {
  const p = loadProject(pid), st = loadStage(pid, n), ev = evidence(p.id, st.n);
  if (!proposal?.trim()) fail('invalid', 'Nothing to assess');
  // Asking the same thing again while nothing changed returns the saved assessment instead of spending quota.
  const ctx = digest(proposal.trim(), briefText(p), confirmedText(p.id, 10), decisionsText(p.id), scopeText(st), ev.text, p.lang);
  const same = all('SELECT id, proposal, result FROM assessments WHERE project_id=? AND n=? ORDER BY id DESC LIMIT 10', p.id, st.n).map((a) => ({ ...a, result: JSON.parse(a.result) })).find((a) => a.result.ctx === ctx);
  if (same) return { ...same, reused: true };
  const d = await askJSON({
    system: RULES(p.lang),
    prompt: `${head(p, n)}
<data name="user_scope">\n${scopeText(st)}\n</data>
<data name="stage_evidence">\n${ev.text}\n</data>
<data name="earlier_stages">\n${earlierEvidence(p.id, st.n)}\n</data>
The user proposes this scope or choice:
<data name="proposal">\n${proposal.trim()}\n</data>
Assess it honestly. Cite evidence with [S#] marks that exist above. If this stage has no research yet, the stance is normally "insufficient"; the exception is a clear clash with the brief or with a confirmed conclusion.
When the evidence covers a different group, area or period than the brief, treat it as weak support and say so.
feasibility: can this student project really do it, given the budget, time, skills and access in the brief? Say what you could not judge.
stance: support, conditional (good only under stated conditions), disagree, insufficient (evidence too thin to judge).
Shape: {"meaning": "what this choice means in practice", "pros": [""], "cons": ["disadvantages and limits"], "supporting": [{"text": "", "sources": ["S1"]}], "contradicting": [{"text": "", "sources": ["S2"]}], "brief_fit": {"verdict": "aligned|partial|misaligned", "reason": ""}, "feasibility": {"level": "high|medium|low|unknown", "reason": ""}, "risks": [{"risk": "", "response": "how to reduce or test it"}], "more_research": [""], "alternatives": [{"name": "", "why": "why it may fit better"}], "stance": "support|conditional|disagree|insufficient", "advice": "what you recommend", "advice_reason": "why, with [S#] marks", "lesson": "the general principle a student should take from this decision"}`,
  });
  const nums = projectNums(p.id), cc = (t) => cleanCitations(str(t), nums);
  const ev2 = (l) => arr(l).map((x) => ({ text: cc(x?.text ?? x), sources: arr(x?.sources).map((s) => Number(str(s).replace(/\D/g, ''))).filter((s) => nums.has(s)) })).filter((x) => x.text);
  const result = {
    meaning: cc(d.meaning), pros: arr(d.pros).map(cc), cons: arr(d.cons).map(cc), supporting: ev2(d.supporting), contradicting: ev2(d.contradicting),
    brief_fit: { verdict: ['aligned', 'partial', 'misaligned'].includes(d.brief_fit?.verdict) ? d.brief_fit.verdict : 'partial', reason: cc(d.brief_fit?.reason) },
    feasibility: { level: ['high', 'medium', 'low'].includes(d.feasibility?.level) ? d.feasibility.level : 'unknown', reason: cc(d.feasibility?.reason) },
    risks: arr(d.risks).map((x) => ({ risk: cc(x?.risk), response: cc(x?.response) })).filter((x) => x.risk),
    more_research: arr(d.more_research).map(str), alternatives: arr(d.alternatives).map((a) => ({ name: str(a?.name), why: cc(a?.why) })).filter((a) => a.name),
    stance: STANCE.includes(d.stance) ? d.stance : 'insufficient', advice: cc(d.advice), advice_reason: cc(d.advice_reason), lesson: str(d.lesson), had_research: ev.has, ctx,
  };
  const id = Number(sql('INSERT INTO assessments(project_id,n,proposal,result,created_at) VALUES(?,?,?,?,?)', p.id, st.n, proposal.trim(), JSON.stringify(result), now()).lastInsertRowid);
  return { id, proposal: proposal.trim(), result };
}

export async function chat(pid, n, text) {
  const p = loadProject(pid), st = loadStage(pid, n);
  if (!text?.trim()) fail('invalid', 'Empty message');
  const history = all('SELECT role, content FROM (SELECT * FROM messages WHERE project_id=? AND n=? ORDER BY id DESC LIMIT 12) ORDER BY id', p.id, st.n);
  const system = `${RULES(p.lang)}

You are the advisor beside the user in this stage. Everything you know about the project is below.
${head(p, n)}
<data name="user_scope">\n${scopeText(st)}\n</data>
<data name="stage_evidence">\n${evidence(p.id, st.n).text}\n</data>
<data name="earlier_stages">\n${earlierEvidence(p.id, st.n)}\n</data>
Answer from this evidence and mark sources as [S#]. General methods and concepts may be explained from your own knowledge, but say that they are general knowledge. Any market figure or study not listed above must be reported as not found; suggest a search instead.
Shape of every reply: {"answer": "plain text, short paragraphs, may use - lists", "needs_research": "a search worth running, or empty"}`;
  const d = await askJSON({ system, messages: [...history.map((m) => ({ role: m.role, content: m.role === 'assistant' ? JSON.stringify({ answer: m.content, needs_research: '' }) : m.content })), { role: 'user', content: text.trim() }] });
  const answer = cleanCitations(str(d.answer), projectNums(p.id));
  if (!answer) fail('ai_format', 'Empty answer');
  const next = str(d.needs_research).trim(), mark = p.lang === 'en' ? 'Worth searching next' : 'ควรค้นเพิ่ม';
  const reply = next ? `${answer}\n\n${mark}: ${next}` : answer;
  sql('INSERT INTO messages(project_id,n,role,content,created_at) VALUES(?,?,?,?,?)', p.id, st.n, 'user', text.trim(), now());
  sql('INSERT INTO messages(project_id,n,role,content,created_at) VALUES(?,?,?,?,?)', p.id, st.n, 'assistant', reply, now());
  return reply;
}

/** Which topics of a flagged stage does an earlier change really touch? */
export async function impact(pid, n) {
  const p = loadProject(pid), st = loadStage(pid, n);
  if (!st.review.length) fail('invalid', 'This stage is not flagged');
  const d = await askJSON({
    system: RULES(p.lang),
    prompt: `${head(p, n)}
An earlier part of the project changed after this stage was done:
<data name="changes">\n${st.review.map((r) => `${r.from === 0 ? 'Project brief' : `Stage ${r.from}`}\nBefore: ${clip(r.before, 1500)}\nAfter: ${clip(r.after, 1500)}`).join('\n\n')}\n</data>
<data name="stage_evidence">\n${evidence(p.id, st.n, 200).text}\n</data>
For each topic of this stage say whether it must be redone, only checked, or still holds.
Topics: ${topicList(st, p.lang).join('; ')}
Shape: {"topics": [{"title": "", "action": "redo|check|keep", "reason": ""}], "advice": "what to do first"}`,
  });
  const res = { topics: arr(d.topics).map((t) => ({ title: str(t?.title), action: ['redo', 'check', 'keep'].includes(t?.action) ? t.action : 'check', reason: str(t?.reason) })), advice: str(d.advice), at: now() };
  const review = st.review.map((r, i) => (i === st.review.length - 1 ? { ...r, impact: res } : r));
  sql('UPDATE stages SET review=? WHERE project_id=? AND n=?', JSON.stringify(review), p.id, st.n);
  return res;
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
Judge each of these brief items: ${fields.join(', ')}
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
