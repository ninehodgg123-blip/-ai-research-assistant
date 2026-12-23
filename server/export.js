// Exports are built from saved data only; no AI call is made here.
import { all } from './db.js';
import { latestRun, loadProject } from './context.js';
import { library, overview } from './project.js';
import { STAGES } from './stages.js';
import { apaHtml, apaMd, apaText, sortRefs } from './apa.js';

const L = {
  th: { brief: 'โจทย์โปรเจ็กต์', objective: 'วัตถุประสงค์', question: 'โจทย์หลัก', industry: 'อุตสาหกรรมหรือเทรนด์', geography: 'ขอบเขตพื้นที่', consumers: 'กลุ่มผู้บริโภค', materials: 'วัสดุหรือเทคโนโลยี', budget: 'งบประมาณ', instructor: 'ข้อกำหนดของอาจารย์', deliverable: 'รูปแบบผลงาน', extra: 'ข้อกำหนดเพิ่มเติม', stage: 'ขั้นตอนที่', conclusion: 'ข้อสรุปที่ยืนยัน', none: 'ยังไม่ได้ยืนยันข้อสรุป', flagged: 'ต้องทบทวน เพราะขั้นตอนก่อนหน้าเปลี่ยน', findings: 'ผลการศึกษา', gaps: 'สิ่งที่ยังไม่รู้', conflicts: 'หลักฐานที่ขัดแย้งกัน', next: 'ขอบเขตที่ส่งต่อ', decisions: 'บันทึกการตัดสินใจ', reason: 'เหตุผล', stance: 'ความเห็น AI', evaluation: 'การประเมินโปรเจ็กต์', refs: 'รายการอ้างอิง (APA 7)', refnote: 'ตรวจทานชื่อผู้แต่งและตัวพิมพ์ก่อนส่งงาน เพราะข้อมูลมาจากฐานข้อมูลภายนอกโดยอัตโนมัติ', noev: 'ไม่พบหลักฐานเพียงพอ', noresearch: 'ยังไม่ได้ค้นคว้า', fact: 'ข้อเท็จจริง', inference: 'ข้อสรุปจากการวิเคราะห์', hypothesis: 'สมมติฐาน', unverified: 'ยังยืนยันไม่ได้', met: 'ผ่าน', partial: 'ผ่านบางส่วน', not_met: 'ไม่ผ่าน', cannot_tell: 'ยังตัดสินไม่ได้', support: 'สนับสนุน', conditional: 'สนับสนุนแบบมีเงื่อนไข', disagree: 'ไม่เห็นด้วย', insufficient: 'หลักฐานไม่พอ', method: 'ภาคผนวก: วิธีค้นคว้า', method_t: 'คำค้น ฐานข้อมูล และจำนวนผลที่พบในแต่ละครั้ง เพื่อให้ผู้อื่นค้นซ้ำได้ การวิเคราะห์ใช้ AI ช่วยและผู้จัดทำเป็นผู้ยืนยันข้อสรุป', kept: 'ใช้', made: 'สร้างเมื่อ', key: 'ประเด็นสำคัญ', speaker: 'บทพูด', next_steps: 'ขั้นต่อไป', map: 'ตารางเทียบหมายเลขแหล่งข้อมูล', numcheck: 'ตรวจตัวเลขกับต้นฉบับ' },
  en: { brief: 'Project brief', objective: 'Objective', question: 'Main question', industry: 'Industry or trend', geography: 'Geographic scope', consumers: 'Consumer group', materials: 'Materials or technology', budget: 'Budget', instructor: "Instructor's requirements", deliverable: 'Deliverable', extra: 'Other requirements', stage: 'Stage', conclusion: 'Confirmed conclusion', none: 'No confirmed conclusion yet', flagged: 'Needs review because an earlier stage changed', findings: 'Findings', gaps: 'What is still unknown', conflicts: 'Conflicting evidence', next: 'Scope carried forward', decisions: 'Decision log', reason: 'Reason', stance: 'AI stance', evaluation: 'Project evaluation', refs: 'References (APA 7)', refnote: 'Check author names and capitalisation before submitting; the metadata comes automatically from external databases.', noev: 'Not enough evidence found', noresearch: 'No research yet', fact: 'Fact', inference: 'Inference', hypothesis: 'Hypothesis', unverified: 'Unverified', met: 'Met', partial: 'Partly met', not_met: 'Not met', cannot_tell: 'Cannot tell', support: 'Supports', conditional: 'Supports with conditions', disagree: 'Disagrees', insufficient: 'Not enough evidence', method: 'Appendix: search method', method_t: 'Queries, databases and result counts of every run, so that others can repeat the search. The analysis was assisted by AI and the author confirmed the conclusions.', kept: 'used', made: 'Created', key: 'Key points', speaker: 'Speaker notes', next_steps: 'Next steps', map: 'Source number index', numcheck: 'check figure against the source' },
};
const cites = (s) => [...String(s || '').matchAll(/\[S(\d+)\]/g)].map((m) => Number(m[1]));

function collect(pid) {
  const p = overview(pid), t = L[p.lang], cited = new Set();
  const stages = p.stages.map((s) => {
    const r = latestRun(pid, s.n), res = r?.result;
    cites(s.conclusion).forEach((x) => cited.add(x));
    if (res && !res.insufficient) { res.topics.forEach((tp) => tp.findings.forEach((f) => f.evidence.forEach((e) => cited.add(e.source)))); cites(JSON.stringify([res.summary, res.tables, res.conflicts])).forEach((x) => cited.add(x)); res.conflicts.forEach((c) => c.sources.forEach((x) => cited.add(x))); }
    return { ...s, meta: STAGES[s.n - 1], res };
  });
  return { p, t, stages, refs: library(pid).filter((s) => cited.has(s.num)) };
}

export function reportMd(pid) {
  const { p, t, stages, refs } = collect(pid), o = [`# ${p.name}`, '', `${t.made} ${new Date().toISOString().slice(0, 10)}`, '', `## ${t.brief}`, ''];
  for (const [k, v] of Object.entries(p.brief)) if (v?.trim()) o.push(`- **${t[k]}:** ${v.trim().replace(/\n+/g, ' ')}`);
  for (const s of stages) {
    o.push('', `## ${t.stage} ${s.n}: ${s.meta.title[p.lang]}`, '');
    if (s.status === 'needs_review') o.push(`> ${t.flagged}`, '');
    o.push(`### ${t.conclusion}`, '', s.conclusion || `*${t.none}*`, '');
    if (s.next_scope) o.push(`**${t.next}:** ${s.next_scope}`, '');
    if (!s.res) { o.push(`*${t.noresearch}*`); continue; }
    if (s.res.insufficient) { o.push(`*${t.noev}*`); continue; }
    o.push(`### ${t.findings}`, '', s.res.summary, '');
    for (const tp of s.res.topics) {
      o.push(`#### ${tp.title}`, '');
      for (const f of tp.findings) o.push(`- **${t[f.kind]}:** ${f.text.replace(/\s*\[S[\d, S]+\]/g, '')} ${[...new Set(f.evidence.map((e) => `[S${e.source}]`))].join('')}${f.flags.includes('number_check') ? ` (${t.numcheck})` : ''}`);
      if (!tp.findings.length) o.push(`*${t.noev}*`);
      if (tp.missing) o.push('', tp.missing);
      o.push('');
    }
    const cell = (c) => String(c).replace(/\|/g, '\\|').replace(/\n/g, ' ');
    for (const tb of s.res.tables) o.push(`**${tb.title}**`, '', `| ${tb.columns.map(cell).join(' | ')} |`, `|${tb.columns.map(() => '---').join('|')}|`, ...tb.rows.map((r) => `| ${tb.columns.map((_, i) => cell(r[i] ?? '–')).join(' | ')} |`), '');
    if (s.res.conflicts.length) o.push(`**${t.conflicts}**`, '', ...s.res.conflicts.map((c) => `- ${c.issue} ${c.sources.map((x) => `[S${x}]`).join('')}: ${c.explanation}`), '');
    if (s.res.gaps.length) o.push(`**${t.gaps}**`, '', ...s.res.gaps.map((g) => `- ${g}`), '');
  }
  o.push('', `## ${t.decisions}`, '', ...[...p.decisions].reverse().map((d) => `- ${d.created_at.slice(0, 10)} · ${t.stage} ${d.n}: ${d.choice.replace(/\n+/g, ' ')}. **${t.reason}:** ${d.reason}${d.ai_stance ? ` **${t.stance}:** ${t[d.ai_stance]}` : ''}`));
  if (p.evaluation) o.push('', `## ${t.evaluation}`, '', ...p.evaluation.items.map((i) => `- **${t[i.field]}:** ${t[i.verdict]}. ${i.reason}${i.fix ? ` → ${i.fix}` : ''}`), '', p.evaluation.links);
  o.push('', `## ${t.refs}`, '', `*${t.refnote}*`, '', ...sortRefs(refs).flatMap((r) => [apaMd(r), '']), `### ${t.map}`, '', ...refs.map((r) => `- [S${r.num}] ${r.title} (${r.assessment?.grade || '–'})`));
  const runs = all("SELECT id, n, level, mode, focus, finished_at, result FROM runs WHERE project_id=? AND result IS NOT NULL ORDER BY n, id", Number(pid));
  if (runs.length) {
    o.push('', `## ${t.method}`, '', t.method_t, '');
    for (const r of runs) {
      const c = JSON.parse(r.result).coverage;
      o.push(`**${t.stage} ${r.n}** · ${(r.finished_at || '').slice(0, 10)} · ${r.level} · ${c.model}${r.focus ? ` · ${r.focus.replace(/\n+/g, ' ')}` : ''} · ${t.kept} ${c.used}/${c.found}`, '');
      o.push(...all('SELECT provider, query, results FROM searches WHERE run_id=? AND error IS NULL ORDER BY id', r.id).map((q) => `- ${q.provider}: “${q.query}” (${q.results})`), '');
    }
  }
  return o.join('\n');
}
/** Slides as data: [{title, body, bullets, notes}]. The Marp and PowerPoint exports share it. */
export function slides(pid) {
  const { p, t, stages, refs } = collect(pid), out = [{ title: p.name, body: p.brief.question || p.brief.objective || '', cover: true }];
  const plain = (x) => String(x || '').trim();
  for (const s of stages) {
    if (!s.conclusion) continue;
    const pts = s.res && !s.res.insufficient ? s.res.topics.flatMap((x) => x.findings).filter((f) => f.kind === 'fact' && !f.flags.includes('number_check')).slice(0, 4).map((f) => `${f.text.replace(/\s*\[S[\d, S]+\]/g, '')} ${[...new Set(f.evidence.map((e) => `[S${e.source}]`))].join('')}`) : [];
    out.push({ title: `${s.n}. ${s.meta.title[p.lang]}`, body: plain(s.conclusion) });
    if (pts.length) out.push({ title: `${s.meta.title[p.lang]}: ${t.key}`, bullets: pts, notes: plain(s.res.recommendation.reason) });
  }
  if (p.evaluation) out.push({ title: t.evaluation, bullets: p.evaluation.items.map((i) => `${t[i.field]}: ${t[i.verdict]}`) }, { title: t.next_steps, bullets: p.evaluation.next_steps.slice(0, 5).map(plain) });
  const list = sortRefs(refs).map((r) => `[S${r.num}] ${apaText(r)}`);
  for (let i = 0; i < list.length; i += 5) out.push({ title: t.refs, bullets: list.slice(i, i + 5), small: true });
  return out;
}
export function slidesMd(pid) {
  const safe = (x) => String(x).replace(/-->/g, '');
  return slides(pid).map((s) => (s.cover ? `---\nmarp: true\npaginate: true\n---\n\n# ${s.title}\n\n${s.body}` : `## ${s.title}\n\n${s.body || ''}${(s.bullets || []).map((b) => `- ${b}`).join('\n')}${s.notes ? `\n\n<!-- ${safe(s.notes)} -->` : ''}`)).join('\n\n---\n\n');
}
export function refsHtml(pid) {
  const { refs } = collect(pid);
  return sortRefs(refs).map((r) => ({ num: r.num, html: apaHtml(r) }));
}
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const inline = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\*(.+?)\*/g, '<em>$1</em>').replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>');
/** Printable page (browser "Save as PDF"; Word can open it too). */
export function reportHtml(pid) {
  const p = loadProject(pid), out = []; let list = false, table = null;
  const end = () => { if (list) { out.push('</ul>'); list = false; } if (table) { const [h, , ...b] = table, row = (r, c) => `<tr>${r.replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((x) => `<${c}>${inline(x.trim().replace(/\\\|/g, '|'))}</${c}>`).join('')}</tr>`; out.push(`<table><thead>${row(h, 'th')}</thead><tbody>${b.map((r) => row(r, 'td')).join('')}</tbody></table>`); table = null; } };
  for (const line of reportMd(pid).split('\n')) {
    if (line.startsWith('|')) { if (!table) { end(); table = []; } table.push(line); continue; }
    if (line.startsWith('- ')) { if (table) end(); if (!list) { out.push('<ul>'); list = true; } out.push(`<li>${inline(line.slice(2))}</li>`); continue; }
    end();
    const h = /^(#{1,4}) (.*)/.exec(line);
    if (h) out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`); else if (line.startsWith('> ')) out.push(`<blockquote>${inline(line.slice(2))}</blockquote>`); else if (line.trim()) out.push(`<p>${inline(line)}</p>`);
  }
  end();
  return `<!doctype html><html lang="${p.lang}"><meta charset="utf-8"><title>${esc(p.name)}</title><style>body{font:11pt/1.65 "IBM Plex Sans Thai","Sarabun","Leelawadee UI",sans-serif;max-width:44rem;margin:2rem auto;padding:0 1rem;color:#17212b}h1{font-size:22pt;line-height:1.3}h2{font-size:15pt;margin-top:2.2em;border-bottom:1px solid #9aa7b2;padding-bottom:.2em;break-after:avoid}h3{font-size:12pt;break-after:avoid}h4{font-size:11pt;margin-bottom:.2em;break-after:avoid}table{border-collapse:collapse;width:100%;font-size:9.5pt;margin:.8em 0}th,td{border:1px solid #c3ccd4;padding:.35em .5em;text-align:left;vertical-align:top}blockquote{margin:0;padding:.4em .8em;background:#fff3d6}a{color:inherit;overflow-wrap:anywhere}@media print{body{margin:0;max-width:none}}</style><body>${out.join('\n')}</body></html>`;
}
