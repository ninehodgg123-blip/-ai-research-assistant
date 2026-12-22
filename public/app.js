import { getLang, has, setLang, t } from './i18n.js';

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const cited = (s) => esc(s).replace(/\[S(\d+)\]/g, (_, n) => cite(n));
const cite = (n) => `<button class="cite" data-act="source" data-num="${n}">S${n}</button>`;
const list = (a) => (a?.length ? `<ul class="plain">${a.map((x) => `<li>${cited(x)}</li>`).join('')}</ul>` : `<p class="soft">${t('none')}</p>`);
const date = (d) => (d ? new Date(d).toLocaleDateString(getLang() === 'en' ? 'en-GB' : 'th-TH', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const L = (o) => o[getLang()];
const BRIEF = ['question', 'objective', 'industry', 'geography', 'consumers', 'materials', 'budget', 'instructor', 'deliverable', 'extra'];
const SCOPE = ['topic', 'consumers', 'area', 'sources', 'years', 'focus', 'hypothesis'];
const KEY_LINK = { gemini: 'https://aistudio.google.com/apikey', tavily: 'https://app.tavily.com', openalex: 'https://openalex.org/settings/api-key', semanticscholar: 'https://www.semanticscholar.org/product/api' };
const NAMES = { gemini: 'Gemini', tavily: 'Tavily', openalex: 'OpenAlex', crossref: 'Crossref', semanticscholar: 'Semantic Scholar', openai_compatible: 'OpenAI-compatible' };

let meta, settings, project, stage, sources = [], view = {}, busy = null, poll = null, models = [];
let draft = {}; // text typed but not saved yet, keyed by page + field, so a re-render never loses it
const val = (k, saved = '') => draft[`${location.hash}|${k}`] ?? saved ?? '';
const setDraft = (k, v) => { draft[`${location.hash}|${k}`] = v; };
const clearDraft = (...ks) => ks.forEach((k) => delete draft[`${location.hash}|${k}`]);

async function api(method, path, body) {
  let r;
  try { r = await fetch(`/api${path}`, { method, headers: { 'content-type': 'application/json', 'x-app': '1' }, body: body ? JSON.stringify(body) : undefined }); } catch { throw { code: 'offline' }; }
  const j = await r.json();
  if (!r.ok) throw j.error;
  return j;
}
const errText = (e) => (has(`e_${e?.code}`) ? t(`e_${e.code}`, { p: NAMES[e.provider] || e.provider || '', r: e.resets ? t(`rs_${e.resets}`) : '' }) : e?.message || 'Error');
let toastTimer;
function toast(msg) { const el = $('#toast'); el.textContent = msg; el.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('on'), Math.min(9000, 1800 + msg.length * 70)); }
const btn = (act, label, { cls = '', dis = false, attrs = '' } = {}) => `<button type="button" class="btn ${cls}" data-act="${act}" ${attrs} ${dis || busy ? 'disabled' : ''}>${busy === act ? '<span class="spin"></span>' : ''}${esc(label)}</button>`;
const area = (k, saved, attrs = '') => `<textarea data-f="${k}" ${attrs}>${esc(val(k, saved))}</textarea>`;
const text = (k, saved, attrs = '') => `<input type="text" data-f="${k}" value="${esc(val(k, saved))}" ${attrs}>`;
const usageOf = (p) => settings.usage.find((u) => u.provider === p);

// ---------- frame ----------
const top = () => `<div class="top">${view.project ? `<button class="menu-btn" data-act="menu">${t('menu')}</button>` : ''}<a class="brand" href="#/">${t('app')}</a><a href="#/settings">${t('settings')}</a><button data-act="lang">${getLang() === 'th' ? 'EN' : 'ไทย'}</button></div>`;
function rail() {
  const cur = (x) => (view.page === x ? 'aria-current="page"' : ''), base = `#/p/${project.id}`;
  return `<nav class="rail" id="rail"><p class="pname">${esc(project.name)}</p>
  <a href="${base}/brief" ${cur('brief')}>${t('brief')}</a><hr>
  ${meta.stages.map((s) => { const st = project.stages[s.n - 1].status; return `<a href="${base}/stage/${s.n}" ${view.page === 'stage' && view.n === s.n ? 'aria-current="page"' : ''}><span class="dot ${st}" title="${t(`st_${st}`)}">${st === 'confirmed' ? '✓' : st === 'needs_review' ? '!' : s.n}</span><span>${esc(L(s.title))}${st === 'needs_review' ? `<span class="hint">${t('st_needs_review')}</span>` : ''}</span></a>`; }).join('')}
  <hr>${['evaluation', 'library', 'decisions', 'export'].map((x) => `<a href="${base}/${x}" ${cur(x)}>${t(x)}</a>`).join('')}</nav>`;
}
function render() {
  const y = scrollY, a = document.activeElement?.dataset?.f, sel = a && document.activeElement.selectionStart, chatOpen = $('.chat')?.classList.contains('open');
  const pages = { home, settings: settingsPage, new: () => briefPage(true), brief: () => briefPage(false), stage: stagePage, library: libraryPage, decisions: decisionsPage, evaluation: evaluationPage, export: exportPage };
  const body = pages[view.page]();
  $('#app').innerHTML = top() + (view.project ? `<div class="frame ${view.page === 'stage' ? 'with-chat' : ''}">${rail()}<main class="main"><div class="stack">${body}</div></main>${view.page === 'stage' ? chatPanel(chatOpen) : ''}</div>` : `<main class="page">${body}</main>`);
  document.title = view.project ? `${project.name} · ${t('app')}` : t('app');
  scrollTo(0, y);
  if (a) { const el = $(`[data-f="${CSS.escape(a)}"]`); el?.focus({ preventScroll: true }); try { el?.setSelectionRange(sel, sel); } catch { /* not a text field */ } }
  const m = $('.msgs'); if (m) m.scrollTop = m.scrollHeight;
}

// ---------- pages ----------
let projects = [];
const home = () => `<div class="stack"><div class="row between"><h1>${t('projects')}</h1><div class="row"><label class="btn">${t('restore')}<input type="file" id="restore" accept=".json,application/json" class="hide"></label><a class="btn primary" href="#/new">${t('new_project')}</a></div></div>${ephNote()}${setupNote()}
${projects.length ? `<div class="projects">${projects.map((p) => `<a class="card proj" href="#/p/${p.id}/${nextPage(p.stages)}"><h2>${esc(p.name)}</h2><p class="soft">${esc((p.question || '').slice(0, 140))}</p><div class="prog" aria-hidden="true">${p.stages.map((s) => `<i class="${s.status}"></i>`).join('')}</div><p class="sm soft">${t('confirmed_of', { n: p.stages.filter((s) => s.status === 'confirmed').length })} · ${t('sources_n', { n: p.sources })} · ${t('updated')} ${date(p.updated_at)}</p></a>`).join('')}</div>` : `<div class="card stack"><h2>${t('no_projects')}</h2><p>${t('no_projects_t')}</p></div>`}</div>`;
const nextPage = (st) => { const s = st.find((x) => x.status !== 'confirmed'); return s ? `stage/${s.n}` : 'evaluation'; };
const ephNote = () => (settings.ephemeral ? `<p class="note warn">${t('eph')}</p>` : '');
function setupNote() {
  const miss = [];
  if (!settings.ai.ready) miss.push(settings.ai.locked ? 'AI (Free Mode)' : NAMES[settings.ai.provider]);
  if (!settings.keys.tavily.set) miss.push('Tavily');
  return miss.length ? `<div class="note warn row between"><span>${t('setup', { l: miss.join(', ') })}</span><a class="btn small" href="#/settings">${t('go_settings')}</a></div>` : '';
}
function briefPage(isNew) {
  const p = isNew ? { name: '', brief: {}, lang: getLang() } : project;
  const long = ['question', 'objective', 'instructor', 'extra'], f = (k) => `<div class="field"><label for="b-${k}">${t(`f_${k}`)}${k === 'industry' ? `<span class="hint">${t('h_industry')}</span>` : ''}</label>${long.includes(k) ? area(`brief.${k}`, p.brief[k], `id="b-${k}"`) : text(`brief.${k}`, p.brief[k], `id="b-${k}"`)}</div>`;
  return `<div class="stack"><div><h1>${isNew ? t('new_project') : t('brief')}</h1><p class="soft">${t('brief_t')}</p></div>
  <form class="card stack" data-submit="${isNew ? 'create' : 'save-brief'}"><div class="field"><label for="b-name">${t('f_name')}</label>${text('name', p.name, 'id="b-name" required maxlength="200"')}</div>
  ${f('question')}${f('objective')}<div class="grid">${['industry', 'geography', 'consumers', 'materials', 'budget', 'deliverable'].map(f).join('')}</div>${f('instructor')}${f('extra')}
  <div class="field" style="max-width:16rem"><label for="b-lang">${t('f_lang')}</label><select id="b-lang" data-f="lang">${['th', 'en'].map((l) => `<option value="${l}" ${val('lang', p.lang) === l ? 'selected' : ''}>${l === 'th' ? 'ไทย' : 'English'}</option>`).join('')}</select></div>
  <div><button class="btn primary" ${busy ? 'disabled' : ''}>${isNew ? t('create') : t('save')}</button></div></form>
  ${isNew ? '' : `<details><summary>${t('del')}</summary><form class="stack" style="margin-top:.8rem;max-width:26rem" data-submit="delete"><label for="del">${t('del_t')}</label>${text('del', '', 'id="del" autocomplete="off"')}<div><button class="btn danger">${t('del')}</button></div></form></details>`}</div>`;
}

const badge = (g) => `<span class="grade ${g || 'none'}" title="${t('grade')}">${g || '–'}</span>`;
const readLevel = (s) => t(`r_${s.read_level}`, { p: s.total_chars ? Math.max(1, Math.round((100 * s.read_chars) / s.total_chars)) : '' });
const srcRow = (s) => `<div class="src">${badge(s.assessment?.grade)}<div><button class="link t" data-act="source" data-num="${s.num}">${esc(s.title)}</button><p class="sm soft"><b class="num">S${s.num}</b> · ${esc([s.authors?.slice(0, 3).join(', ') + (s.authors?.length > 3 ? ' et al.' : ''), s.year || t('unknown_year'), s.venue].filter(Boolean).join(' · '))}</p><p class="sm"><span class="tag">${t(`t_${s.type || 'web'}`)}</span> <span class="tag">${readLevel(s)}</span></p></div></div>`;

function stagePage() {
  const S = meta.stages[view.n - 1], st = stage, r = st.result, g = { ...st.settings }, on = running();
  const open = project.stages.filter((x) => S.deps.includes(x.n) && x.status !== 'confirmed').map((x) => x.n);
  const lv = val('set.level', g.level), geo = val('set.geo', g.geo), types = val('set.types', g.source_types);
  const est = meta.levels[lv].estimate, ai = usageOf(settings.ai.provider), tv = usageOf('tavily');
  const plan = val('plan', st.plan);
  const formOpen = val('open.scope', !r && !plan), planOpen = val('open.plan', !r || plan?.created_at > r.at);
  return `<header class="stack" style="gap:.6rem"><p class="soft">${t('stage', { n: S.n })} · ${t(`st_${st.status}`)}</p><h1>${esc(L(S.title))}</h1><p class="read">${esc(L(S.purpose))}</p><details><summary>${t('why')}</summary><p class="read note" style="margin-top:.5rem">${esc(L(S.why))}</p></details></header>
  ${st.review.length ? reviewBox(st) : ''}${setupNote()}
  ${open.length ? `<p class="note">${t('prev_open', { l: open.map((n) => `${n}. ${L(meta.stages[n - 1].title)}`).join(', ') })}</p>` : ''}
  <section class="card"><details data-open="scope" ${formOpen ? 'open' : ''}><summary><h2 style="display:inline">${t('scope')}</h2></summary><div class="stack" style="margin-top:1rem">
    <div><div class="sec-head"><h3>${t('topics')}</h3>${btn('topics', t('suggest'), { cls: 'small', dis: !settings.ai.ready })}</div>
    <div class="chips">${S.topics.map((x) => `<span class="chip">${esc(L(x))}</span>`).join('')}${st.topics.map((x, i) => `<label class="chip" title="${esc(x.why)}"><input type="checkbox" data-topic="${i}" ${x.on !== false ? 'checked' : ''}>${esc(x.title)}</label>`).join('')}</div>
    <form class="row" data-submit="add-topic" style="margin-top:.6rem"><div style="flex:1;min-width:12rem">${text('newtopic', '', `aria-label="${t('add_topic')}" placeholder="${t('add_topic')}"`)}</div><button class="btn">${t('add')}</button></form></div>
    <p class="soft sm">${t('scope_t')}</p>
    <div class="grid">${SCOPE.map((k) => `<div class="field"><label for="s-${k}">${t(`s_${k}`)}</label>${area(`scope.${k}`, st.scope[k], `id="s-${k}" rows="2" style="min-height:64px"`)}</div>`).join('')}</div>
    <fieldset style="border:0;padding:0;margin:0"><legend style="font-weight:600;margin-bottom:.5rem">${t('level')}</legend><div class="levels">${Object.entries(meta.levels).map(([k, l]) => `<label class="level"><input type="radio" name="level" data-f="set.level" value="${k}" ${lv === k ? 'checked' : ''}><b>${t(`l_${k}`)}</b><span class="sm">${t('l_line', { r: l.rounds, m: l.maxSources })}</span><span class="sm soft">${[t('l_doi', { n: l.doiChecks }), l.fullText ? t('l_full', { n: l.fullText }) : '', l.verify ? t('l_verify') : ''].filter(Boolean).join('<br>')}</span></label>`).join('')}</div></fieldset>
    <div class="grid"><div class="field"><label for="geo">${t('geo')}</label><select id="geo" data-f="set.geo">${meta.geo.map((x) => `<option value="${x}" ${geo === x ? 'selected' : ''}>${t(`g_${x}`)}</option>`).join('')}</select></div>
    ${geo === 'custom' || geo === 'compare' ? `<div class="field"><label for="countries">${t('countries')}</label>${text('set.countries', g.countries, `id="countries" placeholder="${t('h_countries')}"`)}</div>` : ''}
    <div class="field"><label for="from">${t('from')}</label><input type="number" id="from" data-f="set.from" min="1900" max="2100" value="${esc(val('set.from', g.from))}"></div><div class="field"><label for="to">${t('to')}</label><input type="number" id="to" data-f="set.to" min="1900" max="2100" value="${esc(val('set.to', g.to))}"></div>
    <div class="field"><label for="prefer">${t('prefer')}</label>${text('set.prefer', g.prefer, `id="prefer" placeholder="${t('h_prefer')}"`)}</div></div>
    <fieldset style="border:0;padding:0;margin:0"><legend style="font-weight:600;margin-bottom:.5rem">${t('types')}</legend><div class="chips">${meta.source_types.map((x) => `<label class="chip"><input type="checkbox" data-type="${x}" ${types.includes(x) ? 'checked' : ''}>${t(`t_${x}`)}</label>`).join('')}</div></fieldset>
    <div class="row">${btn('plan', plan ? t('replan') : t('make_plan'), { cls: plan ? '' : 'primary', dis: !settings.ai.ready || on })}${btn('save-scope', t('save'))}</div></div></details></section>
  ${plan && !on ? `<section class="card"><details data-open="plan" ${planOpen ? 'open' : ''}><summary><h2 style="display:inline">${t('plan')}</h2></summary><div class="stack" style="margin-top:.8rem"><p class="sm soft">${t('plan_t')}</p><p class="read">${esc(plan.goal)}</p>${plan.questions?.length ? list(plan.questions) : ''}${plan.scope_warning ? `<p class="note warn">${esc(plan.scope_warning)}</p>` : ''}
    <div>${plan.queries.map((q, i) => `<div class="q"><input type="text" aria-label="${t('plan')} ${i + 1}" data-q="${i}" value="${esc(q.q)}"><button type="button" class="btn" data-act="rmq" data-i="${i}">${t('remove')}</button><span class="hint"><span class="tag">${t(`ch_${q.channel}`)}</span> <span class="tag">${q.lang === 'en' ? 'EN' : 'TH'}</span> ${esc(q.why)}</span></div>`).join('')}</div>
    <div class="row">${['web', 'academic'].map((c) => btn('addq', `${t('add_q')}: ${t(`ch_${c}`)}`, { cls: 'small', attrs: `data-ch="${c}"` })).join('')}</div>
    <div class="row between"><p class="sm soft">${t('cost', { a: est.ai, t: est.tavily, o: est.openalex, c: est.crossref })}<br>${t('left', { a: ai.remaining, t: settings.keys.tavily.set ? tv.remaining : 0 })}</p>${btn('run', t('start'), { cls: 'primary', dis: !settings.ai.ready || !plan.queries.length })}</div></div></details></section>` : ''}
  <div id="progress">${progress()}</div>
  ${r ? resultBox(r) : ''}
  ${choiceBox(st, r)}
  ${concludeBox(st, r)}
  ${st.history.length ? `<details><summary>${t('history')} (${st.history.length})</summary><div class="scroll card" style="margin-top:.6rem"><table><tbody>${st.history.map((h) => `<tr><td style="white-space:nowrap">${date(h.created_at)}</td><td>${esc(NAMES[h.provider])}</td><td>${esc(h.query)}</td><td class="num">${h.error ? esc(errText({ code: h.error, provider: h.provider })) : h.results}</td></tr>`).join('')}</tbody></table></div></details>` : ''}`;
}
const running = () => stage?.last_run?.status === 'running';
function logLine(x) {
  if (x.code === 'provider_stopped') return t('lg_provider_stopped', { provider: NAMES[x.provider], why: errText({ code: x.reason, provider: x.provider, resets: x.resets }) });
  if (x.code === 'search' && x.error) return `${NAMES[x.provider]}: "${x.q}" ${errText({ code: x.error, provider: x.provider })}`;
  return t(`lg_${x.code}`, { ...x, provider: NAMES[x.provider] }) + (x.code === 'gap_check' && x.missing?.length ? `: ${x.missing.join(', ')}` : '');
}
function progress() {
  const l = stage?.last_run;
  if (!l || l.status === 'done') return '';
  const log = `<div class="log" role="log">${l.log.map((x) => `<div>${esc(logLine(x))}</div>`).join('')}</div>`;
  if (l.status === 'running') return `<section class="card"><div class="row between"><h2 class="row"><span class="spin"></span>${t('running')}</h2><button class="btn small" data-act="cancel">${t('stop')}</button></div>${log}</section>`;
  return `<section class="card stack"><h2>${t('last_failed')}</h2><p class="note bad">${esc(errText(l.error || { code: l.status }))}</p>${log}${l.saved ? `<div>${btn('resume', t('resume', { n: l.saved }), { dis: !settings.ai.ready })}</div>` : ''}</section>`;
}
function reviewBox(st) {
  const last = st.review.at(-1), im = last?.impact;
  return `<section class="note warn stack"><h2>${t('review')}</h2>${st.review.map((r) => `<div><b>${esc(t('rv_changed', { w: r.from === 0 ? t('brief') : `${t('stage', { n: r.from })} ${L(meta.stages[r.from - 1].title)}` }))}</b> (${t(`rv_${r.how}`)}, ${date(r.at)})<details><summary>${t('before')} / ${t('after')}</summary><blockquote><b>${t('before')}:</b> ${esc(r.before)}</blockquote><blockquote><b>${t('after')}:</b> ${esc(r.after)}</blockquote></details></div>`).join('')}
  ${im ? `<div class="scroll"><table>${im.topics.map((x) => `<tr><td><span class="tag ${x.action}">${t(`i_${x.action}`)}</span></td><td>${esc(x.title)}</td><td>${esc(x.reason)}</td></tr>`).join('')}</table></div><p>${esc(im.advice)}</p>` : `<div>${btn('impact', t('impact'), { dis: !settings.ai.ready })}</div>`}</section>`;
}
function finding(f) {
  return `<div class="finding"><div><span class="tag ${f.kind}">${t(`k_${f.kind}`)}</span></div><p class="read">${cited(f.text.replace(/\s*\[S\d+\]/g, ''))} ${[...new Set(f.evidence.map((e) => e.source))].map(cite).join('')}</p>${f.flags.map((x) => `<p class="flag">${t(`fl_${x}`)}${f.note && x.startsWith('second') ? `: ${esc(f.note)}` : ''}</p>`).join('')}
  ${f.evidence.some((e) => e.quote) ? `<details><summary>${t('evidence')}</summary>${f.evidence.filter((e) => e.quote).map((e) => `<blockquote>“${esc(e.quote)}” ${cite(e.source)}${e.quote_ok ? '' : `<br><span class="flag">${t('quote_bad')}</span>`}</blockquote>`).join('')}</details>` : ''}</div>`;
}
function resultBox(r) {
  const c = r.coverage, used = stage.sources.filter((s) => !s.excluded), out = stage.sources.filter((s) => s.excluded);
  const cov = `<p class="sm soft">${t('cov', { u: c.used, f: c.found, ...c.read })}${c.excluded_type + c.excluded_irrelevant ? `<br>${t('cov_ex', { t: c.excluded_type, i: c.excluded_irrelevant })}` : ''}<br>${date(r.at)} · ${t(`l_${r.level}`)} · ${esc(c.model)}</p>${c.stopped.length ? `<p class="note warn">${t('stopped', { l: c.stopped.map((s) => errText({ code: s.reason, provider: s.provider })).join(' · ') })}</p>` : ''}`;
  const srcs = `${used.length ? `<details><summary>${t('src_used')} (${used.length})</summary>${used.map(srcRow).join('')}</details>` : ''}${out.length ? `<details><summary>${t('src_out')} (${out.length})</summary>${out.map(srcRow).join('')}</details>` : ''}`;
  if (r.insufficient) return `<section class="card stack"><h2>${t('insufficient')}</h2><p class="read">${t('insufficient_t')}</p>${cov}${srcs}</section>`;
  return `<section class="card stack"><h2>${t('result')}</h2><p class="read" style="font-size:1.05rem">${cited(r.summary)}</p>${cov}${r.second_check ? `<p class="sm">${r.second_check.error ? t('second_fail') : t('second_ok', r.second_check)}</p>` : ''}
  ${r.topics.map((x) => `<div><h3>${esc(x.title)}</h3>${x.findings.map(finding).join('') || `<p class="soft">${t('insufficient')}</p>`}${x.missing ? `<p class="sm soft">${t('missing')}: ${esc(x.missing)}</p>` : ''}</div>`).join('')}
  ${r.tables.map((x) => `<div><h3>${esc(x.title)}</h3><div class="scroll"><table class="data"><thead><tr>${x.columns.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${x.rows.map((row) => `<tr>${x.columns.map((_, i) => `<td>${cited(row[i] ?? '–')}</td>`).join('')}</tr>`).join('')}</tbody></table></div></div>`).join('')}
  ${r.conflicts.length ? `<div><h3>${t('conflicts')}</h3>${r.conflicts.map((x) => `<div class="finding"><p class="read"><b>${esc(x.issue)}</b> ${x.sources.map(cite).join('')}</p><p class="read">${cited(x.explanation)}</p></div>`).join('')}</div>` : ''}
  ${r.gaps.length ? `<div><h3>${t('gaps')}</h3>${list(r.gaps)}</div>` : ''}
  ${r.lesson.concept ? `<div class="note"><h3>${t('lesson')}: ${esc(r.lesson.concept)}</h3><p class="read">${esc(r.lesson.explanation)}</p>${r.lesson.check_question ? `<p class="read"><b>${t('check_q')}:</b> ${esc(r.lesson.check_question)}</p>` : ''}</div>` : ''}${srcs}</section>`;
}
function assessment(a) {
  const r = a.result, ev = (l) => (l.length ? `<ul class="plain">${l.map((x) => `<li>${cited(x.text.replace(/\s*\[S\d+\]/g, ''))} ${x.sources.map(cite).join('')}</li>`).join('')}</ul>` : `<p class="soft">${t('none')}</p>`), item = (k, h) => `<div><h3>${t(k)}</h3>${h}</div>`;
  return `<div class="stack read"><p><b>${t('your_choice')}:</b> ${esc(a.proposal)}</p><div class="note ${{ support: 'good', disagree: 'bad' }[r.stance] || 'warn'}"><p><span class="tag ${r.stance}">${t(`sn_${r.stance}`)}</span></p><p><b>${cited(r.advice)}</b></p><p>${cited(r.advice_reason)}</p>${r.had_research ? '' : `<p class="sm">${t('a_noresearch')}</p>`}</div>
  ${item('a_meaning', `<p>${cited(r.meaning)}</p>`)}<div class="grid">${item('pros', list(r.pros))}${item('a_cons', list(r.cons))}${item('a_supporting', ev(r.supporting))}${item('a_contradicting', ev(r.contradicting))}</div>
  ${item('a_brief', `<p><span class="tag ${r.brief_fit.verdict}">${t(`b_${r.brief_fit.verdict}`)}</span> ${cited(r.brief_fit.reason)}</p>`)}<div class="grid">${item('a_more', list(r.more_research))}${item('a_alt', r.alternatives.length ? `<ul class="plain">${r.alternatives.map((x) => `<li><b>${esc(x.name)}</b> ${cited(x.why)}</li>`).join('')}</ul>` : `<p class="soft">${t('none')}</p>`)}</div>${r.lesson ? `<p class="note"><b>${t('lesson')}:</b> ${esc(r.lesson)}</p>` : ''}</div>`;
}
function choiceBox(st, r) {
  const a = st.assessments[0], rec = r?.recommendation;
  return `<section class="card stack">${r?.options?.length ? `<h2>${t('options')}</h2><p class="read"><b>${t('recommended')}: ${esc(rec.option)}</b> (${t('confidence')} ${t(`c_${rec.confidence}`)}) ${cited(rec.reason)}</p><div class="grid">${r.options.map((o, i) => `<div class="option ${o.name === rec.option ? 'pick' : ''}"><h3>${esc(o.name)}</h3><p>${cited(o.description)}</p><div><b>${t('pros')}</b>${list(o.pros)}</div><div><b>${t('cons')}</b>${list(o.cons)}</div><p class="sm"><b>${t('fit')}:</b> ${cited(o.brief_fit)} ${o.sources.map(cite).join('')}</p><div>${btn('use-option', t('use_option'), { cls: 'small', attrs: `data-i="${i}"`, dis: !settings.ai.ready })}</div></div>`).join('')}</div>` : ''}
  <h2>${t('assess')}</h2><p class="soft">${t('assess_t')}</p><label class="field"><span>${t('your_choice')}</span>${area('proposal', '')}</label><div>${btn('assess', t('assess_b'), { cls: 'primary', dis: !settings.ai.ready })}</div>
  ${a ? `${assessment(a)}<form class="stack note" data-submit="decide"><div><h3>${t('decide')}</h3><p class="sm">${t('decide_t')}</p></div><label class="field"><span>${t('d_choice')}</span>${area('d.choice', a.proposal, 'required')}</label><label class="field"><span>${t('d_reason')}</span>${area('d.reason', '', 'required')}</label><div><button class="btn primary">${t('decide')}</button></div></form>` : ''}
  ${st.assessments.length > 1 ? `<details><summary>${t('older')} (${st.assessments.length - 1})</summary><div class="stack">${st.assessments.slice(1).map(assessment).join('<hr>')}</div></details>` : ''}</section>`;
}
function concludeBox(st, r) {
  const c = val('c.text', st.conclusion), same = st.conclusion && c.trim() === st.conclusion && val('c.next', st.next_scope).trim() === st.next_scope;
  return `<section class="card"><form class="stack" data-submit="confirm"><div><h2>${t('conclude')}</h2><p class="soft">${t('conclude_t')}</p></div>
  <div class="field"><div class="row between"><label for="c-text">${t('c_text')}</label>${r?.conclusion_draft ? `<button type="button" class="link" data-act="draft">${t('c_draft')}</button>` : ''}</div>${area('c.text', st.conclusion, 'id="c-text" required rows="5"')}</div>
  <div class="field"><label for="c-next">${t('c_next')}</label>${area('c.next', st.next_scope, 'id="c-next"')}</div><div class="field"><label for="c-reason">${t('c_reason')}</label>${area('c.reason', '', 'id="c-reason"')}</div>
  <div class="row"><button class="btn primary" id="confirm-btn" ${busy ? 'disabled' : ''}>${st.status === 'needs_review' && same ? t('reconfirm') : t('confirm')}</button>${st.status === 'confirmed' ? `<span class="soft sm">${t('confirmed_at')} ${date(st.confirmed_at)}</span><a class="btn" href="#/p/${project.id}/${view.n < 9 ? `stage/${view.n + 1}` : 'evaluation'}">${view.n < 9 ? t('next_stage') : t('go_eval')}</a>` : ''}</div>
  ${view.n === 7 && st.status === 'confirmed' ? `<p class="note"><a href="#/p/${project.id}/stage/6">${t('back_core')}</a></p>` : ''}</form></section>`;
}
const chatPanel = (open) => `<aside class="chat ${open ? 'open' : ''}" aria-label="${t('advisor')}"><header class="row between"><div style="flex:1"><h2>${t('advisor')}</h2><p class="sm soft">${t('advisor_t')}</p></div><button class="btn small close" data-act="chat">${t('close')}</button></header><div class="msgs">${stage.messages.length ? stage.messages.map((m) => `<div class="msg ${m.role}">${cited(m.content)}</div>`).join('') : `<p class="soft">${t('chat_empty')}</p>`}${busy === 'send' ? `<div class="row soft"><span class="spin"></span>${t('thinking')}</div>` : ''}</div><form data-submit="send"><textarea data-f="chat" aria-label="${t('ask')}" placeholder="${t('ask')}">${esc(val('chat'))}</textarea><button class="btn primary" ${busy || !settings.ai.ready ? 'disabled' : ''}>${t('send')}</button></form></aside><button class="btn primary chat-btn" data-act="chat">${t('advisor')}</button>`;

function libraryPage() {
  const g = val('lg', ''), ty = val('lt', ''), q = val('lq', '').toLowerCase();
  const rows = sources.filter((s) => (!g || (s.assessment?.grade || '-') === g) && (!ty || s.type === ty) && (!q || `${s.title} ${s.authors?.join(' ')} ${s.venue}`.toLowerCase().includes(q)));
  const sel = (k, o, label) => `<label class="field"><span>${label}</span><select data-f="${k}" data-live>${o.map(([v, n]) => `<option value="${v}" ${val(k, '') === v ? 'selected' : ''}>${n}</option>`).join('')}</select></label>`;
  return `<div><h1>${t('library')}</h1><p class="soft">${t('lib_t')} (${sources.length})</p></div>${sources.length ? `<div class="grid">${sel('lg', [['', t('all')], ...['A', 'B', 'C', 'D'].map((x) => [x, x]), ['-', t('grade_none')]], t('grade'))}${sel('lt', [['', t('all')], ...meta.source_types.map((x) => [x, t(`t_${x}`)])], t('types'))}<label class="field"><span>${t('search_in')}</span><input type="text" data-f="lq" data-live value="${esc(val('lq', ''))}"></label></div><div class="card">${rows.map(srcRow).join('')}</div>` : `<div class="card">${t('lib_empty')}</div>`}`;
}
const decisionsPage = () => `<h1>${t('decisions')}</h1><div class="card">${project.decisions.length ? project.decisions.map((d) => `<div class="log-item"><p class="sm soft">${date(d.created_at)} · <a href="#/p/${project.id}/stage/${d.n}">${d.n}. ${esc(L(meta.stages[d.n - 1].title))}</a> · ${t(`dk_${d.kind}`)}</p><p class="read">${cited(d.choice)}</p><p class="read"><b>${t('d_reason')}:</b> ${esc(d.reason)}</p>${d.ai_stance ? `<p class="sm">${t('ai_then')}: <span class="tag ${d.ai_stance}">${t(`sn_${d.ai_stance}`)}</span> ${cited(d.ai_advice)}</p>` : ''}</div>`).join('') : t('dec_empty')}</div>`;
function evaluationPage() {
  const e = project.evaluation, nm = (l) => l.join(', ');
  return `<div><h1>${t('evaluation')}</h1><p class="soft">${t('eval_t')}</p></div>${setupNote()}<div>${btn('evaluate', t('eval_b'), { cls: 'primary', dis: !settings.ai.ready || !project.stages.some((s) => s.conclusion) })}</div>
  ${e ? `<section class="card stack"><p class="sm soft">${date(e.at)}</p>${e.items.map((i) => `<div class="finding"><div class="row"><h3>${t(`f_${i.field}`)}</h3><span class="tag ${i.verdict}">${t(`v_${i.verdict}`)}</span></div><p class="read">${esc(i.reason)}</p>${i.fix ? `<p class="read"><b>${t('fix')}:</b> ${esc(i.fix)}</p>` : ''}</div>`).join('')}<div><h3>${t('ev_links')}</h3><p class="read">${esc(e.links)}</p></div><div class="grid"><div><h3>${t('ev_str')}</h3>${list(e.strengths)}</div><div><h3>${t('ev_weak')}</h3>${list(e.weaknesses)}</div></div><div><h3>${t('ev_next')}</h3>${list(e.next_steps)}</div></section>
  <section class="card stack"><h2>${t('ev_checks')}</h2><p>${t('ev_conf', { n: e.checks.confirmed })}${e.checks.needs_review.length ? `<br>${t('ev_rev', { l: nm(e.checks.needs_review) })}` : ''}${e.checks.without_research.length ? `<br>${t('ev_nores', { l: nm(e.checks.without_research) })}` : ''}</p><div class="row">${Object.entries(e.checks.findings).map(([k, v]) => `<span class="tag ${k}">${t(`k_${k}`)} ${v}</span>`).join('')}</div><div class="row">${Object.entries(e.checks.grades).map(([k, v]) => `<span class="row" style="gap:.3rem">${badge(k)} ${v}</span>`).join('')}</div></section>` : ''}`;
}
let refs = [];
const exportPage = () => `<div><h1>${t('export')}</h1><p class="soft">${t('ex_t')}</p></div><div class="row"><a class="btn primary" target="_blank" rel="noopener" href="/api/projects/${project.id}/export/report.html">${t('ex_html')}</a><a class="btn" href="/api/projects/${project.id}/export/report.md">${t('ex_md')}</a><a class="btn" href="/api/projects/${project.id}/export/slides.md">${t('ex_sl')}</a><a class="btn" href="/api/projects/${project.id}/export/backup.json">${t('backup')}</a></div>${ephNote()}
<section class="card refs"><div class="sec-head"><h2>${t('ex_ref')}</h2>${refs.length ? btn('copy-refs', t('copy'), { cls: 'small' }) : ''}</div><p class="sm soft">${t('ex_ref_t')}</p><div id="refs" style="margin-top:.8rem">${refs.map((r) => `<p>${r.html}</p>`).join('') || t('ref_empty')}</div></section>`;

const checkText = (c) => (c.ok ? [t('ck_ok'), c.model && t('ck_model', { m: c.model }), c.limit != null && t('ck_credits', { u: c.used, l: c.limit }), c.paygo && t('ck_paygo')].filter(Boolean).join(' · ') : errText(c.error));
function statusBox() {
  const row = (n) => { const c = settings.checks[n], key = settings.keys[n].set, [cls, label] = !key && n !== 'openalex' ? ['hypothesis', t('key_none')] : !c ? ['', t('ck_none')] : !c.ok ? ['unverified', t('ck_bad')] : !key ? ['hypothesis', t('ck_nokey')] : ['fact', t('ck_ok')];
    return `<tr><td><b>${NAMES[n]}</b></td><td><span class="tag ${cls}">${label}</span></td><td>${c && (key || c.ok) ? `${esc(checkText(c))}<span class="hint">${t('ck_at')} ${new Date(c.at).toLocaleString(getLang() === 'en' ? 'en-GB' : 'th-TH', { dateStyle: 'medium', timeStyle: 'short' })}</span>` : ''}</td></tr>`; };
  return `<section class="card stack"><div><h2>${t('check')}</h2><p class="soft">${t('check_t')}</p></div><div class="scroll"><table id="status"><tbody>${['gemini', 'tavily', 'openalex'].map(row).join('')}</tbody></table></div><div>${btn('test-all', t('check_b'), { cls: 'primary' })}</div></section>`;
}
function settingsPage() {
  const s = settings, conn = (name, optional) => {
    const k = s.keys[name], te = s.checks[name], needs = name !== 'crossref';
    return `<div class="log-item"><div class="row between"><h3>${NAMES[name]}</h3><span class="tag ${k?.set ? 'fact' : optional ? '' : 'hypothesis'}">${k?.set ? t(k.from === 'env' ? 'key_env' : 'key_set') : t(optional ? 'key_opt' : 'key_none')}</span></div><p class="soft sm">${t(`d_${name}`)} ${KEY_LINK[name] ? `<a href="${KEY_LINK[name]}" target="_blank" rel="noopener">${t('get_key')}</a>` : ''}</p>
    <form class="row" data-submit="key" data-name="${name}">${needs && k?.from !== 'env' ? `<div style="flex:1;min-width:14rem"><input type="password" name="key" autocomplete="off" aria-label="${t('paste')} ${NAMES[name]}" placeholder="${t('paste')}"></div><button class="btn">${t('save')}</button>` : ''}${name !== 'semanticscholar' ? btn('test', t('test'), { attrs: `data-name="${name}"`, dis: !optional && !k?.set }) : ''}${k?.from === 'app' ? btn('rmkey', t('rm_key'), { cls: 'danger', attrs: `data-name="${name}"` }) : ''}</form>${te ? `<p class="sm note ${te.ok ? 'good' : 'bad'}">${esc(checkText(te))}</p>` : ''}</div>`;
  };
  const oc = s.ai_provider === 'openai_compatible', opts = [...new Set([s.gemini_model, ...models])];
  return `<div class="stack"><div><h1>${t('settings')}</h1><p class="soft">${t('set_t')}</p></div>
  ${statusBox()}<section class="card"><h2>${t('conn')}</h2>${conn('gemini')}${conn('tavily')}${conn('openalex', true)}${conn('crossref', true)}${conn('semanticscholar', true)}<label class="row" style="font-weight:400"><input type="checkbox" data-set="use_semanticscholar" ${s.use_semanticscholar ? 'checked' : ''}>${t('use_s2')}</label></section>
  <section class="card stack"><h2>${t('ai_model')}</h2><label class="row"><input type="checkbox" data-set="free_mode" ${s.free_mode ? 'checked' : ''}><span>${t('free')} <span class="hint">${t('free_t')}</span></span></label>
  <div class="grid"><label class="field"><span>${t('ai_prov')}</span><select data-set="ai_provider"><option value="gemini" ${oc ? '' : 'selected'}>${t('p_gemini')}</option><option value="openai_compatible" ${oc ? 'selected' : ''}>${t('p_oc')}</option></select></label>
  ${oc ? '' : `<label class="field"><span>${t('ai_model')}</span><select data-set="gemini_model">${opts.map((m) => `<option ${m === s.gemini_model ? 'selected' : ''}>${esc(m)}</option>`).join('')}</select></label>`}</div>
  ${oc ? `<p class="soft">${t('oc_t')}</p>${s.ai.locked ? `<p class="note warn">${t('e_free_mode')}</p>` : ''}<form class="stack" data-submit="oc"><div class="grid"><label class="field"><span>${t('base_url')}</span>${text('oc_base_url', s.oc_base_url, 'placeholder="http://localhost:11434/v1"')}</label><label class="field"><span>${t('ai_model')}</span>${text('oc_model', s.oc_model)}</label><label class="field"><span>API Key ${s.keys.openai_compatible.set ? `(${t('key_set')})` : ''}</span><input type="password" name="key" autocomplete="off"></label></div><div><button class="btn primary">${t('save')}</button></div></form>` : `<div>${btn('test', t('load_models'), { attrs: 'data-name="gemini"', dis: !s.keys.gemini.set })}</div>`}</section>
  <section class="card"><h2>${t('usage')}</h2><p class="soft">${t('usage_t')}</p>${s.usage.filter((u) => u.provider !== 'openai_compatible' || oc).map((u) => { const pc = u.limit ? Math.min(100, (100 * u.used) / u.limit) : 100; return `<div class="log-item"><div class="row between"><h3>${u.label}</h3><span class="num">${t('used', { u: u.used, l: u.limit })}</span></div><div class="bar ${pc >= 90 || u.blocked ? 'hot' : ''}"><i style="width:${pc}%"></i></div><div class="row between"><span class="sm soft">${u.blocked ? `${t('blocked')}. ` : ''}${t(`rs_${u.resets}`)}</span><label class="row sm" style="font-weight:400">${t('limit')}<input type="number" min="0" style="width:7rem;min-height:34px;padding:.2rem .5rem" data-limit="${u.provider}" value="${u.limit}"></label></div></div>`; }).join('')}</section></div>`;
}

// ---------- source drawer ----------
async function openSource(num) {
  let s = stage?.sources?.find((x) => x.num === num) || sources.find((x) => x.num === num);
  if (!s) { sources = await api('GET', `/projects/${project.id}/sources`); s = sources.find((x) => x.num === num); }
  if (!s) return;
  const a = s.assessment || {}, dd = (k, v) => `<div><dt>${t(k)}</dt><dd>${v ? esc(v) : `<span class="soft">${t('m_none')}</span>`}</dd></div>`;
  const why = (c) => { const m = /^(type|year|read):(.*)$/.exec(c.reason); return m ? (m[1] === 'type' ? t(`t_${m[2]}`) : m[1] === 'read' ? readLevel(s) : m[2] === 'unknown' ? t('unknown_year') : m[2]) : has(c.reason) ? t(c.reason) : c.reason; };
  const study = ['research', 'journal'].includes(s.type);
  $('#drawer').innerHTML = `<div class="in"><div class="row between"><span class="row">${badge(a.grade)}<b>S${s.num}</b></span><button class="btn small" data-act="close-drawer">${t('close')}</button></div><h2>${esc(s.title)}</h2>
  <div class="row"><a class="btn primary" href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${t('m_open')}</a>${s.oa_url ? `<a class="btn" href="${esc(s.oa_url)}" target="_blank" rel="noopener noreferrer">${t('m_pdf')}</a>` : ''}</div>
  <p class="note"><b>${t('m_read')}:</b> ${readLevel(s)}</p>
  <dl>${dd('m_authors', s.authors?.join(', '))}${dd('m_year', s.year || t('unknown_year'))}${dd('m_venue', s.venue)}${s.doi ? `<div><dt>DOI</dt><dd>${esc(s.doi)} (${t(`doi_${s.doi_status || 'none'}`)})</dd></div>` : ''}${dd('m_type', t(`t_${s.type || 'web'}`))}${dd('m_use', a.use_reason)}${dd('m_findings', a.findings)}${study || a.study_method ? dd('m_method', a.study_method) : ''}${study || a.study_sample ? dd('m_sample', a.study_sample) : ''}${dd('m_limits', a.limitations)}${study ? dd('m_abstract', s.abstract) : ''}</dl>
  ${a.grade ? `<div><h3>${t('grade_why', { g: a.grade })} (${a.percent}/100)</h3>${a.caps.map((c) => `<p class="sm">${t(`cap_${c}`)}</p>`).join('')}<div class="scroll"><table><thead><tr><th>${t('crit')}</th><th>${t('sc')}</th><th>${t('rs')}</th></tr></thead><tbody>${a.criteria.map((c) => `<tr><td>${t(`cr_${c.key}`)} ×${c.weight}</td><td class="num">${c.na ? '–' : `${c.score}/3`}</td><td>${esc(why(c))}${c.na ? ` (${t('na')})` : ''}</td></tr>`).join('')}</tbody></table></div></div>` : `<p class="soft">${t('grade_none')}</p>`}
  ${s.text_preview ? `<details><summary>${t('m_preview')}</summary><blockquote style="white-space:pre-wrap">${esc(s.text_preview)}</blockquote></details>` : ''}</div>`;
  const d = $('#drawer'); if (!d.open) d.showModal(); d.scrollTop = 0;
}

// ---------- actions ----------
const sp = () => `/projects/${view.project}/stages/${view.n}`;
async function reload() { [project, stage, settings] = await Promise.all([api('GET', `/projects/${view.project}`), view.page === 'stage' ? api('GET', sp()) : null, api('GET', '/settings')]); }
async function work(name, fn) {
  if (busy) return;
  busy = name; const at = location.hash; render();
  try { await fn(); } catch (e) { toast(errText(e)); try { settings = await api('GET', '/settings'); } catch { /* offline */ } }
  busy = null;
  if (location.hash !== at) return route(); // the user moved on while this was running
  render(); watch();
}
function flagged(r) { if (r.flagged?.length) toast(t('flagged_n', { n: r.flagged.length, l: r.flagged.map((f) => f.n).join(', ') })); }
async function saveScope() {
  const g = stage.settings, num = (v) => (v === '' || v === null ? null : Number(v));
  await api('PUT', sp(), { scope: Object.fromEntries(SCOPE.map((k) => [k, val(`scope.${k}`, stage.scope[k])])), settings: { level: val('set.level', g.level), geo: val('set.geo', g.geo), countries: val('set.countries', g.countries), from: num(val('set.from', g.from)), to: num(val('set.to', g.to)), prefer: val('set.prefer', g.prefer), source_types: val('set.types', g.source_types) }, topics: stage.topics });
  clearDraft(...SCOPE.map((k) => `scope.${k}`), 'set.level', 'set.geo', 'set.countries', 'set.from', 'set.to', 'set.prefer', 'set.types');
}
const planDraft = () => structuredClone(val('plan', stage.plan));
const actions = {
  lang() { setLang(getLang() === 'th' ? 'en' : 'th'); render(); },
  menu() { $('#rail').classList.toggle('open'); }, chat() { $('.chat').classList.toggle('open'); },
  source: (el) => openSource(Number(el.dataset.num)).catch((e) => toast(errText(e))), 'close-drawer': () => $('#drawer').close(),
  'save-scope': () => work('save-scope', async () => { await saveScope(); await reload(); toast(t('saved')); }),
  topics: () => work('topics', async () => { await saveScope(); await api('POST', `${sp()}/topics`); await reload(); }),
  plan: () => work('plan', async () => { await saveScope(); await api('POST', `${sp()}/plan`); clearDraft('plan'); await reload(); }),
  rmq(el) { const p = planDraft(); p.queries.splice(Number(el.dataset.i), 1); setDraft('plan', p); render(); },
  addq(el) { const p = planDraft(); p.queries.push({ q: '', channel: el.dataset.ch, lang: 'th', why: '' }); setDraft('plan', p); render(); $(`[data-q="${p.queries.length - 1}"]`)?.focus(); },
  run: () => work('run', async () => { const qs = val('plan', stage.plan).queries.filter((q) => q.q.trim()); await saveScope(); await api('POST', `${sp()}/run`, { queries: qs }); await reload(); }),
  cancel: () => api('POST', `/runs/${stage.last_run.id}/cancel`).catch((e) => toast(errText(e))),
  resume: () => work('resume', async () => { await api('POST', `/runs/${stage.last_run.id}/resume`); await reload(); }),
  impact: () => work('impact', async () => { await api('POST', `${sp()}/impact`); await reload(); }),
  'use-option'(el) { const o = stage.result.options[Number(el.dataset.i)]; setDraft('proposal', `${o.name}: ${o.description.replace(/\s*\[S\d+\]/g, '')}`); actions.assess(); },
  assess: () => work('assess', async () => { const p = val('proposal'); if (!p.trim()) { $('[data-f="proposal"]')?.focus(); return; } await api('POST', `${sp()}/assess`, { proposal: p }); clearDraft('proposal', 'd.choice', 'd.reason'); await reload(); }),
  draft() { setDraft('c.text', stage.result.conclusion_draft); if (!val('c.next', stage.next_scope)) setDraft('c.next', stage.result.next_scope); render(); },
  evaluate: () => work('evaluate', async () => { await api('POST', `/projects/${view.project}/evaluate`); await reload(); }),
  'copy-refs': async () => { try { await navigator.clipboard.writeText($('#refs').innerText); toast(t('copied')); } catch { toast('Ctrl+C'); } },
  test: (el) => work('test', async () => { const r = await api('POST', `/test/${el.dataset.name}`); if (r.models) models = r.models; settings = await api('GET', '/settings'); }),
  'test-all': () => work('test-all', async () => { settings = await api('POST', '/test'); models = settings.checks.gemini?.models || models; }),
  rmkey: (el) => work('rmkey', async () => { settings = await api('PUT', `/keys/${el.dataset.name}`, { value: '' }); }),
};
const submits = {
  create: () => work('create', async () => { const r = await api('POST', '/projects', briefBody({ name: '', brief: {}, lang: getLang() })); draft = {}; location.hash = `#/p/${r.id}/stage/1`; }),
  'save-brief': () => work('save-brief', async () => { const r = await api('PUT', `/projects/${view.project}`, briefBody(project)); await reload(); clearDraft('name', 'lang', ...BRIEF.map((k) => `brief.${k}`)); toast(t('saved')); flagged(r); }),
  delete: () => { if (val('del').trim() !== project.name) return toast(t('del_t')); work('delete', async () => { await api('DELETE', `/projects/${view.project}`); toast(t('deleted')); location.hash = '#/'; }); },
  'add-topic': () => { const v = val('newtopic').trim(); if (!v) return; work('add-topic', async () => { stage.topics.push({ title: v, why: '', on: true }); await api('PUT', sp(), { topics: stage.topics }); clearDraft('newtopic'); }); },
  decide: () => work('decide', async () => { const a = stage.assessments[0]; await api('POST', `${sp()}/decisions`, { choice: val('d.choice', a.proposal), reason: val('d.reason'), assessment_id: a.id }); clearDraft('d.choice', 'd.reason'); await reload(); toast(t('saved')); }),
  confirm: () => work('confirm', async () => { const r = await api('POST', `${sp()}/confirm`, { conclusion: val('c.text', stage.conclusion), next_scope: val('c.next', stage.next_scope), reason: val('c.reason') }); clearDraft('c.text', 'c.next', 'c.reason'); await reload(); toast(t('saved')); flagged(r); }),
  send: () => { const v = val('chat').trim(); if (!v || busy) return; const old = stage.messages; stage.messages = [...old, { role: 'user', content: v }]; clearDraft('chat'); work('send', async () => { try { await api('POST', `${sp()}/chat`, { text: v }); await reload(); } catch (e) { stage.messages = old; setDraft('chat', v); throw e; } }); },
  key: (f) => { const v = f.elements.key?.value.trim(); if (!v) return; work('key', async () => { settings = await api('PUT', `/keys/${f.dataset.name}`, { value: v }); toast(t('saved')); }); },
  oc: (f) => { const k = f.elements.key.value.trim(); work('oc', async () => { settings = await api('PUT', '/settings', { oc_base_url: val('oc_base_url', settings.oc_base_url), oc_model: val('oc_model', settings.oc_model) }); if (k) settings = await api('PUT', '/keys/openai_compatible', { value: k }); toast(t('saved')); }); },
};
const briefBody = (p) => ({ name: val('name', p.name), lang: val('lang', p.lang), brief: Object.fromEntries(BRIEF.map((k) => [k, val(`brief.${k}`, p.brief[k])])) });

document.addEventListener('click', (e) => { const el = e.target.closest('[data-act]'); if (el && !el.disabled) actions[el.dataset.act]?.(el); else if (e.target.id === 'drawer') $('#drawer').close(); });
document.addEventListener('submit', (e) => { e.preventDefault(); submits[e.target.dataset.submit]?.(e.target); });
document.addEventListener('click', (e) => { const d = e.target.closest('summary')?.parentElement; if (d?.dataset.open) setDraft(`open.${d.dataset.open}`, !d.open); });
document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && e.target.dataset?.f === 'chat') submits.send(); });
document.addEventListener('input', (e) => {
  const el = e.target;
  if (el.dataset.f) { setDraft(el.dataset.f, el.value); if (['set.level', 'set.geo'].includes(el.dataset.f) || 'live' in el.dataset) render(); }
  if (el.dataset.q) { const p = planDraft(); p.queries[Number(el.dataset.q)].q = el.value; setDraft('plan', p); }
  if (el.dataset.type) { const s = new Set(val('set.types', stage.settings.source_types)); el.checked ? s.add(el.dataset.type) : s.delete(el.dataset.type); setDraft('set.types', [...s]); }
});
document.addEventListener('change', (e) => {
  const el = e.target;
  if (el.dataset.topic) { stage.topics[Number(el.dataset.topic)].on = el.checked; api('PUT', sp(), { topics: stage.topics }).catch((x) => toast(errText(x))); }
  if (el.dataset.set) { const k = el.dataset.set, v = el.type === 'checkbox' ? el.checked : el.value; if (k === 'free_mode' && !v && !confirm(t('free_off'))) { el.checked = true; return; } work('set', async () => { settings = await api('PUT', '/settings', { [k]: v }); }); }
  if (el.id === 'restore' && el.files[0]) { const f = el.files[0]; work('restore', async () => { let data; try { data = JSON.parse(await f.text()); } catch { throw { code: 'bad_backup' }; } const r = await api('POST', '/import', data); toast(t('restored')); location.hash = `#/p/${r.id}/brief`; }); }
  if (el.dataset.limit) work('set', async () => { settings = await api('PUT', '/settings', { limits: { [el.dataset.limit]: el.value } }); });
});

function watch() {
  clearTimeout(poll);
  if (view.page !== 'stage' || !running()) return;
  const at = location.hash;
  poll = setTimeout(async () => {
    try {
      const r = await api('GET', `/runs/${stage.last_run.id}`);
      if (location.hash !== at) return;
      if (r.status === 'running') { Object.assign(stage.last_run, r); $('#progress').innerHTML = progress(); const l = $('.log'); if (l) l.scrollTop = l.scrollHeight; } else { await reload(); if (location.hash === at && !busy) render(); }
    } catch (e) { toast(errText(e)); }
    if (location.hash === at) watch();
  }, 1500);
}
async function route() {
  clearTimeout(poll);
  const p = location.hash.slice(2).split('/'), next = p[0] === 'p' ? { page: p[2] || 'brief', project: Number(p[1]), n: Number(p[3]) || 1 } : { page: ['settings', 'new'].includes(p[0]) ? p[0] : 'home' };
  try {
    meta ||= await api('GET', '/meta');
    if (next.project) {
      if (next.project !== view.project) sources = [];
      view = next; await reload();
      if (next.page === 'library') sources = await api('GET', `/projects/${next.project}/sources`);
      if (next.page === 'export') refs = await api('GET', `/projects/${next.project}/references`);
    } else { settings = await api('GET', '/settings'); if (next.page === 'home') projects = await api('GET', '/projects'); view = next; }
    render(); scrollTo(0, 0); watch();
  } catch (e) { if (e?.code === 'not_found') { location.hash = '#/'; return; } if (e instanceof Error) console.error(e); $('#app').innerHTML = `<main class="page"><p class="note bad">${esc(errText(e))}</p></main>`; }
}
addEventListener('hashchange', route);
route();
