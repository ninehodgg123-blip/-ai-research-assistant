import { getLang, has, setLang, t } from './i18n.js';
import { STEPS, TERMS } from './guide.js';
import { hero as heroPicture, intro, reveal } from './motion.js';

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const cited = (s) => esc(s).replace(/\[S(\d+)\]/g, (_, n) => cite(n));
const cite = (n) => `<button class="cite" data-act="source" data-num="${n}">S${n}</button>`;
const list = (a) => (a?.length ? `<ul class="plain">${a.map((x) => `<li>${cited(x)}</li>`).join('')}</ul>` : `<p class="soft">${t('none')}</p>`);
const date = (d) => (d ? new Date(d).toLocaleDateString(getLang() === 'en' ? 'en-GB' : 'th-TH', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const L = (o) => o[getLang()];
const BRIEF = ['question', 'objective', 'industry', 'geography', 'consumers', 'materials', 'budget', 'instructor', 'deliverable', 'extra'];
const KEY_LINK = { gemini: 'https://aistudio.google.com/apikey', tavily: 'https://app.tavily.com', openalex: 'https://openalex.org/settings/api-key', semanticscholar: 'https://www.semanticscholar.org/product/api' };
const NAMES = { gemini: 'Gemini', tavily: 'Tavily', openalex: 'OpenAlex', crossref: 'Crossref', semanticscholar: 'Semantic Scholar', openai_compatible: 'OpenAI-compatible' };

// ---------- icons and small parts ----------
const MARK = '<svg class="mark" viewBox="0 0 48 48" aria-hidden="true"><path d="M12 35 21 14l16 9" stroke="currentColor" stroke-width="2.6" fill="none" opacity=".55"/><circle cx="12" cy="35" r="5.5" fill="currentColor"/><circle cx="37" cy="23" r="4.5" fill="currentColor"/><circle cx="21" cy="13" r="7" class="hot"/></svg>';
const svg = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
const I = { right: svg('M5 12h14M13 6l6 6-6 6'), up: svg('M7 17 17 7M8 7h9v9'), menu: svg('M4 6h16M4 12h16M4 18h16'), x: svg('M4 4l16 16M20 4 4 20'), check: svg('M5 12.5 10 17.5 19.5 7') };
const pill = (href, label, { cls = 'dark', icon = 'right', attrs = '' } = {}) => `<a class="pill ${cls}" href="${href}" ${attrs}><span>${esc(label)}</span><i class="badge-i ${icon}">${I[icon]}</i></a>`;
const eyebrow = (s, cls = '') => `<p class="eyebrow ${cls}">${esc(s)}</p>`;
const help = (k) => `<button type="button" class="qm" data-act="help" data-k="${k}" aria-label="${esc(t('help'))}: ${esc(tr(TERMS[k][0]))}">?</button>`;
const tr = (pair) => pair[getLang() === 'en' ? 1 : 0];

let meta, settings, project, stage, sources = [], view = {}, busy = null, poll = null, models = [], fault = null, review = null, runFrom = 0, autoGo = 0;
// Text typed but not saved yet, keyed by page + field. Kept in this browser, so a refresh or a crash does not lose it.
let draft = {}; try { draft = JSON.parse(localStorage.getItem('drafts')) || {}; } catch { /* damaged copy */ }
let draftTimer;
const keepDrafts = () => { clearTimeout(draftTimer); draftTimer = setTimeout(() => { try { localStorage.setItem('drafts', JSON.stringify(Object.fromEntries(Object.entries(draft).filter(([k]) => !/\|(open\.|del$|l[gtq]$|kf$)/.test(k))))); } catch { /* storage full */ } }, 400); };
const val = (k, saved = '') => draft[`${location.hash}|${k}`] ?? saved ?? '';
const setDraft = (k, v) => { draft[`${location.hash}|${k}`] = v; keepDrafts(); };
const clearDraft = (...ks) => { ks.forEach((k) => delete draft[`${location.hash}|${k}`]); keepDrafts(); };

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
/** Errors stay on screen until closed: what happened, what it means and what to do. */
const GO_SET = ['no_key', 'bad_key', 'quota', 'ai_busy', 'ai_model', 'free_mode'];
const errBody = (e) => `<b>${esc(errText(e))}</b><p>${t(has(`do_${e?.code}`) ? `do_${e.code}` : 'do_any')}</p>`;
function showFault(e) {
  if (e instanceof Error) console.error(e);
  fault = e; $('#fault').innerHTML = `<div class="between row"><span class="soft sm">${t('err_h')}</span><button class="link" data-act="close-fault">${t('close')}</button></div>${errBody(e)}${GO_SET.includes(e?.code) && view.page !== 'settings' ? `<a class="btn small" href="#/settings">${t('go_settings')}</a>` : ''}`;
  $('#fault').classList.add('on');
}
const clearFault = () => { fault = null; $('#fault').classList.remove('on'); $('#fault').innerHTML = ''; };
const btn = (act, label, { cls = '', dis = false, attrs = '' } = {}) => `<button type="button" class="btn ${cls}" data-act="${act}" ${attrs} ${dis || busy ? 'disabled' : ''}>${busy === act ? '<span class="spin"></span>' : ''}${esc(label)}</button>`;
/** One line that says what the app is doing while the user waits. */
const wait = (act) => (busy === act ? `<p class="working" role="status"><span class="spin"></span>${t(`w_${act}`)}</p>` : '');
const area = (k, saved, attrs = '') => `<textarea data-f="${k}" ${attrs}>${esc(val(k, saved))}</textarea>`;
const text = (k, saved, attrs = '') => `<input type="text" data-f="${k}" value="${esc(val(k, saved))}" ${attrs}>`;
const usageOf = (p) => settings.usage.find((u) => u.provider === p);

// ---------- frame ----------
const quotaChip = () => { const a = usageOf(settings.ai.provider), v = usageOf('tavily'); return `<a class="chip-top num" href="#/settings">${t('quota_chip', { a: settings.ai.ready ? a.remaining : 0, t: settings.keys.tavily.set ? v.remaining : 0 })}</a>`; };
const top = () => `<a class="skip" href="#main" data-act="skip">${t('skip')}</a><header class="top"><div class="shell"><a class="brand" href="#/">${MARK}<span>${t('app')}</span></a>
  <nav class="topnav" aria-label="${t('menu')}">${[['#/', 'projects', 'home'], ['#/guide', 'guide', 'guide'], ['#/settings', 'settings', 'settings']].map(([h, k, p]) => `<a href="${h}" ${view.page === p ? 'aria-current="page"' : ''}>${t(k)}</a>`).join('')}</nav>
  ${quotaChip()}<button class="ctl" data-act="lang" aria-label="${getLang() === 'th' ? 'Switch to English' : 'เปลี่ยนเป็นภาษาไทย'}">${getLang() === 'th' ? 'EN' : 'ไทย'}</button><button class="ctl" data-act="menu" aria-haspopup="dialog">${I.menu}<span>${t('menu')}</span></button></div></header>`;
const EXTRA = ['evaluation', 'library', 'decisions', 'export'];
const dot = (s) => `<span class="dot ${s.status}" title="${t(`st_${s.status}`)}">${s.status === 'confirmed' ? I.check : s.status === 'needs_review' ? '!' : s.n}</span>`;
function rail() {
  const cur = (x) => (view.page === x ? 'aria-current="page"' : ''), base = `#/p/${project.id}`;
  return `<nav class="rail" aria-label="${t('overview')}"><a class="pname" href="${base}" ${cur('overview')}><span class="hint">${t('overview')}</span>${esc(project.name)}</a>
  <a href="${base}/brief" ${cur('brief')}>${t('brief')}</a><hr>
  ${meta.stages.map((s) => { const st = project.stages[s.n - 1]; return `<a href="${base}/stage/${s.n}" ${view.page === 'stage' && view.n === s.n ? 'aria-current="page"' : ''}>${dot(st)}<span>${esc(L(s.title))}${st.status === 'needs_review' ? `<span class="hint">${t('st_needs_review')}</span>` : ''}</span></a>`; }).join('')}
  <hr>${EXTRA.map((x) => `<a href="${base}/${x}" ${cur(x)}>${t(x)}</a>`).join('')}</nav>`;
}
function navMenu() {
  const base = project && view.project ? `#/p/${project.id}` : null, item = (h, label, n = '') => `<a href="${h}" class="nav-i"><small>${n}</small><span>${esc(label)}</span></a>`;
  $('#nav').innerHTML = `<div class="shell nav-top"><span class="brand">${MARK}<span>${t('app')}</span></span><button class="ctl" data-act="close-nav">${I.x}<span>${t('close')}</span></button></div>
  <div class="shell nav-body">${base ? `<div>${item(base, t('overview'))}${item(`${base}/brief`, t('brief'))}${EXTRA.map((x) => item(`${base}/${x}`, t(x))).join('')}</div><div>${meta.stages.map((s) => item(`${base}/stage/${s.n}`, L(s.title), `0${s.n}`)).join('')}</div>` : `<div class="big">${item('#/', t('projects'))}${item('#/new', t('new_project'))}${item('#/guide', t('guide'))}${item('#/settings', t('settings'))}</div>`}</div>
  <div class="shell nav-foot">${base ? `<a href="#/">${t('projects')}</a><a href="#/guide">${t('guide')}</a><a href="#/settings">${t('settings')}</a>` : ''}${quotaChip()}</div>`;
  $('#nav').showModal();
}
const footer = () => `<footer class="foot"><div class="shell"><div class="foot-cta"><h2>${t('foot_h')}</h2>${pill('#/new', t('new_project'), { cls: 'light', icon: 'up' })}</div>
  <div class="foot-cols"><div><p class="brand">${MARK}<span>${t('app')}</span></p><p>${t('foot_t')}</p></div><div><h3>${t('foot_app')}</h3><a href="#/guide">${t('guide')}</a><a href="#/settings">${t('settings')}</a><a href="/api/backup.json" download>${t('backup_all')}</a></div><div><h3>${t('foot_src')}</h3><a href="https://openalex.org" target="_blank" rel="noopener">OpenAlex</a><a href="https://www.crossref.org" target="_blank" rel="noopener">Crossref</a><a href="https://tavily.com" target="_blank" rel="noopener">Tavily</a></div></div>
  <p class="foot-l"><span>${t('foot_ver', { v: settings.version })}</span><span>${t('hero_l')}</span></p></div></footer>`;
function render(first) {
  const y = scrollY, a = document.activeElement?.dataset?.f, sel = a && document.activeElement.selectionStart;
  const pages = { home, guide: guidePage, settings: settingsPage, new: () => briefPage(true), overview: overviewPage, brief: () => briefPage(false), stage: stagePage, library: libraryPage, decisions: decisionsPage, evaluation: evaluationPage, export: exportPage };
  const body = pages[view.page]();
  $('#app').innerHTML = top() + (view.project ? `<div class="frame">${rail()}<main class="main" id="main" tabindex="-1"><div class="stack">${body}</div></main></div>` : view.page === 'home' ? `<main id="main" tabindex="-1">${body}</main>${footer()}` : `<main class="page" id="main" tabindex="-1">${body}</main>`);
  document.title = view.project ? `${project.name} · ${t('app')}` : t('app');
  scrollTo(0, y); reveal(first !== true); heroPicture($('.h-art'));
  if (a) { const el = $(`[data-f="${CSS.escape(a)}"]`); el?.focus({ preventScroll: true }); try { el?.setSelectionRange(sel, sel); } catch { /* not a text field */ } }
}

// ---------- home ----------
let projects = [], card = 0;
const nextStage = (st) => st.find((s) => s.status === 'needs_review') || st.find((s) => s.status !== 'confirmed');
const nextLabel = (st) => { const s = nextStage(st); return !s ? t('cont_done') : t(s.status === 'needs_review' ? 'ov_rev' : s.status === 'not_started' ? 'ov_start' : 'ov_cont', { n: s.n }); };
const nextHref = (id, st) => { const s = nextStage(st); return `#/p/${id}/${s ? `stage/${s.n}` : 'evaluation'}`; };
function heroCard() {
  const items = projects.length ? projects.slice(0, 3).map((p) => ({ c: `${t('cont')} · ${p.stages.filter((s) => s.status === 'confirmed').length}/9`, h: p.name, s: nextLabel(p.stages), href: nextHref(p.id, p.stages) })) : [1, 2, 3].map((n) => ({ c: t(`c${n}`), h: t(`c${n}_t`), href: '#/new' }));
  const i = ((card % items.length) + items.length) % items.length, x = items[i];
  return `<a class="hc-main" href="${x.href}"><span class="hc-tile">${MARK}</span><span class="hc-txt"><small>${esc(x.c)}</small><b>${esc(x.h)}</b>${x.s ? `<span>${esc(x.s)}</span>` : ''}</span></a>${items.length > 1 ? `<div class="hc-nav"><span class="dashes" aria-hidden="true">${items.map((_, k) => `<i class="${k === i ? 'on' : ''}"></i>`).join('')}</span><button data-act="card" data-d="-1" aria-label="${t('prev')}" class="flip">${I.right}</button><button data-act="card" data-d="1" aria-label="${t('next')}">${I.right}</button></div>` : ''}`;
}
const services = () => [['gemini', settings.keys.gemini.set], ['tavily', settings.keys.tavily.set], ['openalex', true], ['crossref', true]];
const projCard = (p) => { const done = p.stages.filter((s) => s.status === 'confirmed').length; return `<li class="rv"><a class="work" href="#/p/${p.id}"><span class="work-top"><span>${t('confirmed_of', { n: done })}</span><i class="badge-i up">${I.up}</i></span><span class="work-art" aria-hidden="true">${p.stages.map((s) => `<i class="${s.status}"></i>`).join('')}</span><span class="work-b"><b>${esc(p.name)}</b><span class="q2">${esc((p.question || '').slice(0, 150))}</span><span class="tags"><span>${t('sources_n', { n: p.sources })}</span><span>${t('updated')} ${date(p.updated_at)}</span></span></span></a></li>`; };
const home = () => `<section class="hero"><div class="h-art" aria-hidden="true"><canvas class="h-base"></canvas><canvas class="h-top"></canvas></div><div class="h-veil" aria-hidden="true"></div>
  <div class="shell h-grid"><div class="h-left">${eyebrow(t('hero_eye'), 'rv')}<h1 class="rv lines"><span><i>${t('hero1')}</i></span><span><i>${t('hero2')}</i></span><span><i>${t('hero3')}</i></span></h1><p class="h-t rv">${t('hero_t')}</p><div class="row rv">${pill('#/new', t('new_project'))}${projects.length ? `<button class="pill outline" data-act="goto" data-to="projects"><span>${t('see_projects')}</span></button>` : `<a class="pill outline" href="#/guide"><span>${t('guide')}</span></a>`}</div></div>
  <div class="h-right"><div class="hc rv" id="hc">${heroCard()}</div><div class="svc rv"><p>${t('src_status')}</p><ul>${services().map(([k, on]) => `<li><i class="${on ? 'on' : ''}"></i>${NAMES[k]} <small>${t(on ? 'sv_ready' : 'sv_off')}</small></li>`).join('')}</ul></div></div></div>
  <p class="shell h-foot"><span>${t('hero_l')}</span><span>${t('hero_r')} ↓</span></p></section>
<div class="shell sec">${ephNote()}${setupNote()}
  <section id="projects" class="stack"><div class="row between"><h2 class="big">${t('projects')}</h2><div class="row"><label class="btn">${t('restore')}<input type="file" id="restore" accept=".json,application/json" class="hide"></label>${projects.length ? `<a class="btn" href="/api/backup.json" download>${t('backup_all')}</a>` : ''}<a class="btn primary" href="#/new">${t('new_project')}</a></div></div>
  ${projects.length ? `<ul class="works">${projects.map(projCard).join('')}</ul>` : `<div class="empty"><h3>${t('no_projects')}</h3><p>${t('no_projects_t')}</p></div>`}</section></div>
<section class="shell sec" aria-label="${t('how')}"><ul class="band">${['light', 'accent', 'ink', 'ghost'].map((c, i) => `<li class="rv ${c}" style="--d:${i * 110}ms">${t(`how${i + 1}`)}</li>`).join('')}</ul></section>
<section class="shell sec"><h2 class="big">${t('nine')}</h2><p class="lead">${t('nine_t')}</p><ol class="rows">${meta.stages.map((s) => `<li class="rv"><span class="n">0${s.n}</span><h3>${esc(L(s.title))}</h3><p>${esc(L(s.purpose))}</p></li>`).join('')}</ol></section>`;
const ephNote = () => (settings.ephemeral ? `<p class="note warn">${t('eph')}</p>` : '');
function setupNote() {
  const miss = [];
  if (!settings.ai.ready) miss.push(settings.ai.locked ? 'AI (Free Mode)' : NAMES[settings.ai.provider]);
  if (!settings.keys.tavily.set) miss.push('Tavily');
  return miss.length ? `<div class="note warn row between"><span>${t('setup', { l: miss.join(', ') })}</span><a class="btn small" href="#/settings">${t('go_settings')}</a></div>` : '';
}

// ---------- project overview and brief ----------
function overviewPage() {
  const st = project.stages, next = nextStage(st), conf = st.filter((s) => s.status === 'confirmed').length, sum = (k) => st.reduce((a, s) => a + (s.research?.[k] || 0), 0);
  return `<header class="stack tight">${eyebrow(`${t('overview')} · ${t('confirmed_of', { n: conf })}`)}<h1 class="big">${esc(project.name)}</h1>${project.brief.question ? `<p class="lead">${esc(project.brief.question)}</p>` : `<p class="note warn">${t('ov_noq')}</p>`}
  <div class="row">${pill(nextHref(project.id, st), nextLabel(st))}<a class="btn" href="#/p/${project.id}/brief">${t('edit_brief')}</a></div></header>${ephNote()}${setupNote()}
  ${project.running ? `<p class="note row"><span class="spin"></span><a href="#/p/${project.id}/stage/${project.running.n}">${t('ov_running', { n: project.running.n })}</a></p>` : ''}
  <ol class="rows go">${meta.stages.map((s, i) => { const x = st[i], r = x.research; return `<li><a href="#/p/${project.id}/stage/${s.n}" ${next?.n === s.n ? 'class="now"' : ''}>${dot(x)}<span class="rt"><b>${esc(L(s.title))}</b><span class="soft sm">${x.conclusion ? esc(x.conclusion.replace(/\s*\[S\d+\]/g, '').slice(0, 130)) : esc(L(s.purpose))}</span></span><span class="rs sm"><span class="tag ${x.status}">${t(`st_${x.status}`)}</span><span class="soft">${r ? (r.insufficient ? t('insufficient') : t('ov_res', { u: r.used, f: r.facts, o: r.open })) : t('ov_nores')}</span></span><i class="badge-i right">${I.right}</i></a></li>`; }).join('')}</ol>
  <section class="stats"><h2>${t('ov_num')}</h2><p>${t('ov_num_t')}</p><dl>${[[`${conf}/9`, 'n_conf'], [project.source_count, 'n_src'], [sum('facts'), 'n_fact'], [sum('open'), 'n_open']].map(([v, k]) => `<div><dd class="num">${v}</dd><dt>${t(k)}</dt></div>`).join('')}</dl></section>`;
}
const LONG = ['question', 'objective', 'instructor', 'extra'];
/** One box for the task and every limit. Fields filled in with an older version stay editable. */
function briefPage(isNew) {
  const p = isNew ? { name: '', brief: {}, lang: getLang() } : project, old = isNew ? [] : BRIEF.filter((k) => k !== 'question' && p.brief[k]?.trim());
  const f = (k) => `<div class="field"><label for="b-${k}">${t(`f_${k}`)}</label>${LONG.includes(k) ? area(`brief.${k}`, p.brief[k], `id="b-${k}"`) : text(`brief.${k}`, p.brief[k], `id="b-${k}"`)}</div>`;
  const ready = settings.ai.ready && settings.keys.tavily.set;
  return `<div class="stack ${isNew ? 'narrow' : ''}"><div><h1 class="big">${isNew ? t('new_project') : t('brief')} ${help('brief')}</h1><p class="lead">${t(isNew ? 'new_t' : 'brief_t')}</p></div>${isNew ? setupNote() : reviewCard()}
  <form class="card stack" data-submit="${isNew ? 'create' : 'save-brief'}"><div class="field"><label for="b-question">${t('q_label')}<span class="hint">${t('q_hint')}</span></label>${area('brief.question', p.brief.question, `id="b-question" rows="7" ${isNew ? 'required' : ''} placeholder="${esc(t('q_ph'))}"`)}</div>
  <div class="field"><label for="b-name">${t(isNew ? 'f_name_opt' : 'f_name')}</label>${text('name', p.name, `id="b-name" maxlength="200" ${isNew ? '' : 'required'}`)}</div>
  ${old.length ? `<details data-open="more" ${val('open.more', false) ? 'open' : ''}><summary>${t('old_fields')} (${old.length})</summary><div class="stack" style="margin-top:1rem">${old.map(f).join('')}</div></details>` : ''}
  ${isNew ? '' : `<div class="field" style="max-width:16rem"><label for="b-lang">${t('f_lang')}</label><select id="b-lang" data-f="lang">${['th', 'en'].map((l) => `<option value="${l}" ${val('lang', p.lang) === l ? 'selected' : ''}>${l === 'th' ? 'ไทย' : 'English'}</option>`).join('')}</select></div>`}
  <div class="row"><button class="btn primary" ${busy ? 'disabled' : ''}>${t(!isNew ? 'save' : ready ? 'create_go' : 'create')}</button>${isNew ? '' : btn('review', t('review_b'), { dis: !settings.ai.ready })}</div>${isNew && ready ? `<p class="sm soft">${costLine()}</p>` : ''}${wait('review')}</form>
  ${isNew ? '' : `<details><summary>${t('del')}</summary><form class="stack" style="margin-top:.8rem;max-width:26rem" data-submit="delete"><label for="del">${t('del_t')}</label>${text('del', '', 'id="del" autocomplete="off"')}<div><button class="btn danger">${t('del')}</button></div></form></details>`}</div>`;
}
const costLine = () => { const e = meta.levels[settings.research_level].estimate; return t('cost2', { a: e.ai + 1, t: e.tavily }); };
const reviewCard = () => (review?.pid !== project.id ? '' : `<section class="card stack"><div class="row"><h2>${t(review.verdict === 'ready' ? 'review_ok' : 'review_im')}</h2></div><p class="read">${esc(review.summary)}</p>${review.issues.length ? `<ul class="plain read">${review.issues.map((x) => `<li><b>${t(`f_${x.field}`)}:</b> ${esc(x.problem)} ${esc(x.suggestion)}</li>`).join('')}</ul>` : ''}${review.sharper_question ? `<div class="note"><b>${t('review_sharp')}</b><p class="read">${esc(review.sharper_question)}</p><p>${btn('use-question', t('use_this'), { cls: 'small' })}</p></div>` : ''}</section>`);

// ---------- one stage ----------
const badge = (g) => `<span class="grade ${g || 'none'}" title="${t('grade')}">${g || '–'}</span>`;
const readLevel = (s) => t(`r_${s.read_level}`, { p: s.total_chars ? Math.max(1, Math.round((100 * s.read_chars) / s.total_chars)) : '' });
const srcRow = (s) => `<div class="src">${badge(s.assessment?.grade)}<div><button class="link t" data-act="source" data-num="${s.num}">${esc(s.title)}</button><p class="sm soft"><b class="num">S${s.num}</b> · ${esc([s.authors?.slice(0, 3).join(', ') + (s.authors?.length > 3 ? ' et al.' : ''), s.year || t('unknown_year'), s.venue].filter(Boolean).join(' · '))}</p><p class="sm"><span class="tag">${t(`t_${s.type || 'web'}`)}</span> <span class="tag">${readLevel(s)}</span></p>${s.assessment?.limitations ? `<p class="sm soft">${t('limits_of')}: ${esc(s.assessment.limitations)}</p>` : ''}</div></div>`;
const running = () => stage?.last_run?.status === 'running';
function contextBox() {
  const rows = project.stages.filter((s) => s.n < view.n && s.conclusion);
  return `<details class="ctx" data-open="ctx" ${val('open.ctx', false) ? 'open' : ''}><summary>${t('ctx')} (${rows.length + 1})</summary><p class="sm soft">${t('ctx_t')}</p><dl><div><dt><a href="#/p/${project.id}/brief">${t('brief')}</a></dt><dd>${esc(project.brief.question || project.brief.objective || t('ov_noq'))}</dd></div>${rows.map((s) => `<div><dt><a href="#/p/${project.id}/stage/${s.n}">${s.n}. ${esc(L(meta.stages[s.n - 1].title))}</a>${s.status === 'needs_review' ? ` <span class="tag needs_review">${t('st_needs_review')}</span>` : ''}</dt><dd>${esc(s.conclusion.slice(0, 260))}${s.conclusion.length > 260 ? '…' : ''}</dd></div>`).join('') || `<p class="sm soft">${t('ctx_none')}</p>`}</dl></details>`;
}
function startBox(st) {
  if (st.result || running()) return '';
  const q = project.brief.question || project.brief.objective;
  return `<section class="card stack" id="start"><div><h2>${t('start_h')}</h2><p class="soft">${t('start_t')}</p></div>${q ? `<p class="read"><b>${t('brief')}:</b> ${esc(q.slice(0, 400))}</p>` : `<p class="note warn">${t('ov_noq')}</p>`}<div class="row">${btn('go', t('go'), { cls: 'primary', dis: !settings.ai.ready })}<a class="btn ghost" href="#/p/${project.id}/brief">${t('edit_brief')}</a></div><p class="sm soft">${costLine()}</p></section>`;
}
/** Entries from versions that asked for a scope and a choice in every stage. Kept readable, no longer asked for. */
function oldEntries(st) {
  const rows = [...Object.values(st.scope).filter((x) => x?.trim()), ...st.topics.map((x) => x.title)];
  return rows.length + st.assessments.length ? `<details><summary>${t('old_h')}</summary><div class="stack" style="margin-top:.8rem">${rows.length ? `<div><p class="sm soft">${t('old_t')}</p><ul class="plain">${rows.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}${st.assessments.map(assessment).join('<hr>')}</div></details>` : '';
}
function stagePage() {
  const S = meta.stages[view.n - 1], st = stage, r = st.result, on = running();
  const open = project.stages.filter((x) => S.deps.includes(x.n) && !x.conclusion).map((x) => x.n);
  return `<header class="stack tight">${eyebrow(`${t('stage', { n: S.n })} · ${t(`st_${st.status}`)}`)}<h1 class="big">${esc(L(S.title))}</h1><p class="lead">${esc(L(S.purpose))}</p><details><summary>${t('why')}</summary><p class="read note" style="margin-top:.5rem">${esc(L(S.why))}</p></details></header>
  ${st.review.length ? reviewBox(st) : ''}${setupNote()}
  ${open.length ? `<p class="note">${t('prev_open', { l: open.map((n) => `${n}. ${L(meta.stages[n - 1].title)}`).join(', ') })}</p>` : ''}
  <div id="progress">${progress()}</div>${startBox(st)}
  ${r ? resultBox(r) : ''}${st.working && !on ? talkBox(st) + nextBox(st) : ''}
  ${contextBox()}${oldEntries(st)}
  ${st.history.length ? `<details><summary>${t('history')} (${st.history.length})</summary><div class="scroll card" style="margin-top:.6rem"><table><tbody>${st.history.map((h) => `<tr><td style="white-space:nowrap">${date(h.created_at)}</td><td>${esc(NAMES[h.provider])}</td><td>${esc(h.query)}</td><td class="num">${h.error ? esc(errText({ code: h.error, provider: h.provider })) : h.results}</td></tr>`).join('')}</tbody></table></div></details>` : ''}
  ${st.working && !on ? `<div class="bar2"><button class="btn" data-act="goto" data-to="talk">${t('talk_b')}</button>${nextBtn()}</div>` : ''}`;
}
function logLine(x) {
  if (x.code === 'provider_stopped') return t('lg_provider_stopped', { provider: NAMES[x.provider], why: errText({ code: x.reason, provider: x.provider, resets: x.resets }) });
  if (x.code === 'search' && x.error) return `${NAMES[x.provider]}: "${x.q}" ${errText({ code: x.error, provider: x.provider })}`;
  return t(`lg_${x.code}`, { ...x, provider: NAMES[x.provider] }) + (x.cached ? ` (${t('from_cache')})` : '') + (x.code === 'gap_check' && x.missing?.length ? `: ${x.missing.join(', ')}` : '');
}
const PHASES = ['plan', 'search', 'check', 'assess', 'analyse', 'verify'];
const PHASE_OF = { plan: 0, round: 1, search: 1, gap_check: 1, full_text: 2, doi_check: 2, assess_reused: 3, assess: 3, analyse: 4, second_check: 5 };
/** Phase and rough percentage, worked out from the log that the server writes. */
function where(log, level) {
  const L0 = meta.levels[level], last = [...log].reverse().find((x) => x.code in PHASE_OF), ph = last ? PHASE_OF[last.code] : 0;
  let p = [3, 10, 48, 55, 78, 93][ph];
  if (ph === 1) { const rd = [...log].reverse().find((x) => x.code === 'round') || { round: 1, of: 1 }, q = log.filter((x) => x.code === 'search' && x.round === rd.round).length; p += Math.round((36 * (rd.round - 1 + Math.min(1, q / (L0.web + L0.academic)))) / rd.of); }
  if (last?.code === 'assess') p += Math.round((21 * (last.from - 1)) / last.total);
  return { ph, p };
}
function progress() {
  const l = stage?.last_run;
  if (!l || l.status === 'done') return '';
  const log = `<details data-open="log" ${val('open.log', false) ? 'open' : ''}><summary>${t('steps_log')}</summary><div class="log" role="log">${l.log.map((x) => `<div>${esc(logLine(x))}</div>`).join('')}</div></details>`;
  if (l.status === 'running') {
    const { ph, p } = where(l.log, l.level), list6 = PHASES.filter((k) => k !== 'verify' || meta.levels[l.level].verify), last = l.log.at(-1), s = Math.max(0, Math.round((Date.now() - (runFrom || new Date(l.created_at))) / 1000));
    return `<section class="card run stack"><div class="row between"><h2>${t('running')}</h2><button class="btn small" data-act="cancel">${t('stop')}</button></div>
    <div class="track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${p}"><i style="width:${p}%"></i></div><div class="row between sm num"><span>${t('about', { p })}</span><span>${t('elapsed', { m: `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` })}</span></div>
    <ol class="phases">${list6.map((k, i) => `<li class="${i < ph ? 'done' : i === ph ? 'on' : ''}">${i < ph ? I.check : i === ph ? '<span class="spin"></span>' : '<i></i>'}<span>${t(`ph_${k}`)}</span></li>`).join('')}</ol>
    <p>${t(`px_${PHASES[ph]}`)}</p>${last?.code === 'wait' ? `<p class="hold">${esc(logLine(last))}</p>` : ''}<p class="sm dim">${t('leave_ok')}</p>${log}</section>`;
  }
  return `<section class="card stack"><h2>${t('last_failed')}</h2><div class="note bad">${errBody(l.error || { code: l.status })}</div>${l.saved ? `<div>${btn('resume', t('resume', { n: l.saved }), { cls: 'primary', dis: !settings.ai.ready })}</div>` : ''}${log}</section>`;
}
function reviewBox(st) {
  return `<section class="note warn stack"><h2>${t('review')}</h2>${st.review.map((r) => `<div><b>${esc(t('rv_changed', { w: r.from === 0 ? t('brief') : `${t('stage', { n: r.from })} ${L(meta.stages[r.from - 1].title)}` }))}</b> (${t(`rv_${r.how}`)}, ${date(r.at)})<details><summary>${t('before')} / ${t('after')}</summary><blockquote><b>${t('before')}:</b> ${esc(r.before)}</blockquote><blockquote><b>${t('after')}:</b> ${esc(r.after)}</blockquote></details></div>`).join('')}
  <p>${t('review_do')}</p>${st.result ? `<div>${btn('go', t('go_again'), { dis: !settings.ai.ready || running() })}</div>` : ''}</section>`;
}
const evidenceRow = (e) => { const s = stage.sources.find((x) => x.num === e.source); return `<blockquote>${e.quote ? `“${esc(e.quote)}”${e.quote_ok ? '' : `<br><span class="flag">${t('quote_bad')}</span>`}` : ''}${s ? `<footer>${badge(s.assessment?.grade)}<span><button class="link" data-act="source" data-num="${s.num}">${esc(s.title)}</button><br>${s.year || t('unknown_year')} · ${t(`t_${s.type || 'web'}`)} · ${readLevel(s)}${s.assessment?.limitations ? `<br>${t('limits_of')}: ${esc(s.assessment.limitations)}` : ''}</span></footer>` : cite(e.source)}</blockquote>`; };
function finding(f) {
  return `<div class="finding"><div><span class="tag ${f.kind}">${t(`k_${f.kind}`)}</span></div><p class="read">${cited(f.text.replace(/\s*\[S\d+\]/g, ''))} ${[...new Set(f.evidence.map((e) => e.source))].map(cite).join('')}</p>${f.flags.map((x) => `<p class="flag">${t(`fl_${x}`)}${f.note && x.startsWith('second') ? `: ${esc(f.note)}` : ''}</p>`).join('')}
  ${f.evidence.length ? `<details><summary>${t('evidence')}</summary>${f.evidence.map(evidenceRow).join('')}</details>` : ''}</div>`;
}
const more = (mode, focus, label) => `<button type="button" class="btn small ghost" data-act="dig" data-mode="${mode}" data-focus="${esc(focus)}" ${busy || running() || !settings.ai.ready ? 'disabled' : ''}>${esc(label)}</button>`;
const versionPick = () => (stage.versions.length < 2 ? '' : `<label class="ver sm">${t('ver')}<select data-act2="version">${stage.versions.map((v, i) => `<option value="${v.id}" ${v.id === stage.result.run_id ? 'selected' : ''}>${stage.versions.length - i}. ${v.mode === 'new' ? t('v_new') : `${t(`m_${v.mode}`)}: ${esc(v.focus.slice(0, 40))}`} · ${date(v.finished_at)}</option>`).join('')}</select></label>`);
function resultBox(r) {
  const c = r.coverage, used = stage.sources.filter((s) => !s.excluded), out = stage.sources.filter((s) => s.excluded), kf = val('kf', '');
  const cov = `<p class="sm soft">${t('cov', { u: c.used, f: c.found, ...c.read })}${c.excluded_type + c.excluded_irrelevant ? `<br>${t('cov_ex', { t: c.excluded_type, i: c.excluded_irrelevant })}` : ''}<br>${date(r.at)} · ${t(`l_${r.level}`)} · ${esc(c.model)}</p>${c.stopped.length ? `<p class="note warn">${t('stopped', { l: c.stopped.map((s) => errText({ code: s.reason, provider: s.provider })).join(' · ') })}</p>` : ''}`;
  const srcs = `${used.length ? `<details data-open="src" ${val('open.src', false) ? 'open' : ''}><summary>${t('src_used')} (${used.length})</summary>${used.map(srcRow).join('')}</details>` : ''}${out.length ? `<details><summary>${t('src_out')} (${out.length})</summary>${out.map(srcRow).join('')}</details>` : ''}`;
  if (r.insufficient) { const g = stage.settings; return `<section class="card stack" id="result"><div class="row between"><h2>${t('insufficient')}</h2>${versionPick()}</div><p class="read">${t('insufficient_t')}</p><div class="note"><b>${t('ins_h')}</b><ul class="plain">${[(g.from || g.to) && 'ins_years', g.source_types.length < meta.source_types.length && 'ins_types', g.geo === 'thailand' && 'ins_geo', r.level !== 'deep' && 'ins_level', 'ins_primary'].filter(Boolean).map((k) => `<li>${t(k)}</li>`).join('')}</ul></div>${cov}${srcs}</section>`; }
  const all = r.topics.flatMap((x) => x.findings), n = (k) => all.filter((f) => f.kind === k).length;
  return `<section class="card stack" id="result"><div class="row between"><h2>${t('result')}</h2>${versionPick()}</div>
  ${r.focus ? `<div class="note"><h3>${t('fa_h')}</h3><p class="sm soft">${t(`m_${r.focus.mode}`)}: ${esc(r.focus.text)}</p><p class="read">${cited(r.focus.answer)}</p>${r.focus.enough ? '' : `<p class="flag">${t('fa_no')}</p>`}</div>` : ''}
  <p class="read sumup">${cited(r.summary)}</p>${cov}${r.second_check ? `<p class="sm">${r.second_check.error ? t('second_fail') : t('second_ok', r.second_check)}</p>` : ''}
  <div class="filter" role="group" aria-label="${t('show')}"><button data-act="kind" data-k="" aria-pressed="${!kf}">${t('all')} ${all.length}</button>${['fact', 'inference', 'hypothesis', 'unverified'].filter(n).map((k) => `<button data-act="kind" data-k="${k}" aria-pressed="${kf === k}"><i class="${k}"></i>${t(`k_${k}`)} ${n(k)}</button>`).join('')}${help('kinds')}</div>
  ${r.topics.map((x) => { const l = x.findings.filter((f) => !kf || f.kind === kf); return kf && !l.length ? '' : `<div class="topic"><div class="row between"><h3>${esc(x.title)}</h3>${more('deep', x.title, t('m_deep'))}</div>${l.map(finding).join('') || `<p class="soft">${t('insufficient')}</p>`}${x.missing ? `<p class="sm soft">${t('missing')}: ${esc(x.missing)}</p>` : ''}</div>`; }).join('')}
  ${r.tables.map((x) => `<div><h3>${esc(x.title)}</h3><div class="scroll"><table class="data"><thead><tr>${x.columns.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${x.rows.map((row) => `<tr>${x.columns.map((_, i) => `<td>${cited(row[i] ?? '–')}</td>`).join('')}</tr>`).join('')}</tbody></table></div></div>`).join('')}
  ${r.conflicts.length ? `<div><h3>${t('conflicts')}</h3>${r.conflicts.map((x) => `<div class="finding"><p class="read"><b>${esc(x.issue)}</b> ${x.sources.map(cite).join('')}</p><p class="read">${cited(x.explanation)}</p></div>`).join('')}</div>` : ''}
  ${r.gaps.length ? `<div><h3>${t('gaps')}</h3><ul class="gaps">${r.gaps.map((g) => `<li><span class="read">${cited(g)}</span>${more('more', g, t('find_more'))}</li>`).join('')}</ul></div>` : ''}
  ${r.options?.length ? `<details data-open="options" ${val('open.options', true) ? 'open' : ''}><summary>${t('options')} (${r.options.length})</summary><p class="read" style="margin:.7rem 0"><b>${t('recommended')}: ${esc(r.recommendation.option)}</b> (${t('confidence')} ${t(`c_${r.recommendation.confidence}`)}) ${cited(r.recommendation.reason)}</p><div class="grid">${r.options.map((o) => `<div class="option ${o.name === r.recommendation.option ? 'pick' : ''}"><h3>${esc(o.name)}</h3><p>${cited(o.description)}</p><div><b>${t('pros')}</b>${list(o.pros)}</div><div><b>${t('cons')}</b>${list(o.cons)}</div><p class="sm"><b>${t('fit')}:</b> ${cited(o.brief_fit)} ${o.sources.map(cite).join('')}</p></div>`).join('')}</div></details>` : ''}
  ${r.lesson.concept ? `<div class="note"><h3>${t('lesson')}: ${esc(r.lesson.concept)}</h3><p class="read">${esc(r.lesson.explanation)}</p>${r.lesson.check_question ? `<p class="read"><b>${t('check_q')}:</b> ${esc(r.lesson.check_question)}</p>` : ''}</div>` : ''}${srcs}</section>`;
}
function assessment(a) {
  const r = a.result, ev = (l) => (l.length ? `<ul class="plain">${l.map((x) => `<li>${cited(x.text.replace(/\s*\[S\d+\]/g, ''))} ${x.sources.map(cite).join('')}</li>`).join('')}</ul>` : `<p class="soft">${t('none')}</p>`), item = (k, h) => `<div><h3>${t(k)}</h3>${h}</div>`;
  return `<div class="stack read"><p><b>${t('your_choice')}:</b> ${esc(a.proposal)}</p><div class="note ${{ support: 'good', disagree: 'bad' }[r.stance] || 'warn'}"><p><span class="tag ${r.stance}">${t(`sn_${r.stance}`)}</span> ${help('advisor')}</p><p class="say">${cited(r.advice)}</p><p>${cited(r.advice_reason)}</p>${r.had_research ? '' : `<p class="sm">${t('a_noresearch')}</p>`}</div>
  <div class="grid">${item('a_brief', `<p><span class="tag ${r.brief_fit.verdict}">${t(`b_${r.brief_fit.verdict}`)}</span> ${cited(r.brief_fit.reason)}</p>`)}${r.feasibility ? item('a_feas', `<p><span class="tag f_${r.feasibility.level}">${t(`fe_${r.feasibility.level}`)}</span> ${cited(r.feasibility.reason)}</p>`) : ''}${item('pros', list(r.pros))}${item('a_cons', list(r.cons))}${item('a_supporting', ev(r.supporting))}${item('a_contradicting', ev(r.contradicting))}</div>
  ${r.risks?.length ? item('a_risks', `<ul class="plain">${r.risks.map((x) => `<li><b>${cited(x.risk)}</b> ${cited(x.response)}</li>`).join('')}</ul>`) : ''}<div class="grid">${item('a_alt', r.alternatives.length ? `<ul class="plain">${r.alternatives.map((x) => `<li><b>${esc(x.name)}</b> ${cited(x.why)}</li>`).join('')}</ul>` : `<p class="soft">${t('none')}</p>`)}${item('a_more', r.more_research.length ? `<ul class="gaps">${r.more_research.map((g) => `<li><span>${cited(g)}</span></li>`).join('')}</ul>` : `<p class="soft">${t('none')}</p>`)}</div>${item('a_meaning', `<p>${cited(r.meaning)}</p>`)}${r.lesson ? `<p class="note"><b>${t('lesson')}:</b> ${esc(r.lesson)}</p>` : ''}</div>`;
}
/** The one place to object or ask. The AI answers on evidence, may offer a search and may rewrite the conclusion. */
function talkBox(st) {
  const tag = { agree: 'support', partly: 'conditional', disagree: 'disagree' };
  const msg = (m, i) => { const x = m.meta || {}, last = i === st.messages.length - 1; return `<div class="msg ${m.role}">${tag[x.stance] ? `<p><span class="tag ${tag[x.stance]}">${t(`sn_${tag[x.stance]}`)}</span></p>` : ''}<div>${cited(m.content)}</div>${x.conclusion ? `<p class="note good sm">${t('talk_changed')}</p>` : ''}${x.search && last ? `<div class="note sm"><p>${t('talk_search')} <b>${esc(x.search.focus)}</b></p>${more(x.search.mode, x.search.focus, t('talk_search_b'))}</div>` : ''}</div>`; };
  return `<section class="card stack talk" id="talk"><div><h2>${t('talk_h')} ${help('advisor')}</h2><p class="soft">${t('talk_t')}</p></div>
  ${st.messages.length ? `<div class="msgs" role="log">${st.messages.map(msg).join('')}</div>` : ''}${busy === 'send' ? `<p class="working" role="status"><span class="spin"></span>${t('w_send')}</p>` : ''}
  <form class="stack" data-submit="send"><textarea data-f="chat" rows="3" aria-label="${t('talk_h')}" placeholder="${esc(t('talk_ph'))}">${esc(val('chat'))}</textarea><div><button class="btn" ${busy || !settings.ai.ready ? 'disabled' : ''}>${t('send')}</button></div></form></section>`;
}
const nextBtn = () => btn('next', view.n < 9 ? t('next_stage') : t('go_eval'), { cls: 'primary' });
function nextBox(st) {
  const after = project.stages[view.n], fresh = after && !after.research && settings.ai.ready && settings.keys.tavily.set;
  return `<section class="card stack" id="conclude"><div><h2>${t('c_text')} ${help('conclusion')}</h2><p class="soft">${t('conclude_t')}</p></div><p class="read say pre">${cited(st.working.text)}</p>
  ${view.n === 7 && st.status === 'confirmed' ? `<p class="note"><a href="#/p/${project.id}/stage/6">${t('back_core')}</a></p>` : ''}<div class="row">${nextBtn()}${fresh ? `<span class="sm soft">${t('next_auto')} ${costLine()}</span>` : ''}</div></section>`;
}

function libraryPage() {
  const g = val('lg', ''), ty = val('lt', ''), q = val('lq', '').toLowerCase();
  const rows = sources.filter((s) => (!g || (s.assessment?.grade || '-') === g) && (!ty || s.type === ty) && (!q || `${s.title} ${s.authors?.join(' ')} ${s.venue}`.toLowerCase().includes(q)));
  const sel = (k, o, label) => `<label class="field"><span>${label}</span><select data-f="${k}" data-live>${o.map(([v, n]) => `<option value="${v}" ${val(k, '') === v ? 'selected' : ''}>${n}</option>`).join('')}</select></label>`;
  return `<div><h1 class="big">${t('library')}</h1><p class="soft">${t('lib_t')} (${sources.length})</p></div>${sources.length ? `<div class="grid">${sel('lg', [['', t('all')], ...['A', 'B', 'C', 'D'].map((x) => [x, x]), ['-', t('grade_none')]], t('grade'))}${sel('lt', [['', t('all')], ...meta.source_types.map((x) => [x, t(`t_${x}`)])], t('types'))}<label class="field"><span>${t('search_in')}</span><input type="text" data-f="lq" data-live value="${esc(val('lq', ''))}"></label></div><div class="card">${rows.map(srcRow).join('')}</div>` : `<div class="card">${t('lib_empty')}</div>`}`;
}
const decisionsPage = () => `<h1 class="big">${t('decisions')}</h1><div class="card">${project.decisions.length ? project.decisions.map((d) => `<div class="log-item"><p class="sm soft">${date(d.created_at)} · <a href="#/p/${project.id}/stage/${d.n}">${d.n}. ${esc(L(meta.stages[d.n - 1].title))}</a> · ${t(`dk_${d.kind}`)}</p><p class="read">${cited(d.choice)}</p><p class="read"><b>${t('d_reason')}:</b> ${esc(d.reason)}</p>${d.ai_stance ? `<p class="sm">${t('ai_then')}: <span class="tag ${d.ai_stance}">${t(`sn_${d.ai_stance}`)}</span> ${cited(d.ai_advice)}</p>` : ''}</div>`).join('') : t('dec_empty')}</div>`;
function evaluationPage() {
  const e = project.evaluation, nm = (l) => l.join(', ');
  return `<div><h1 class="big">${t('evaluation')}</h1><p class="soft">${t('eval_t')}</p></div>${setupNote()}<div>${btn('evaluate', t('eval_b'), { cls: 'primary', dis: !settings.ai.ready || !project.stages.some((s) => s.conclusion) })}</div>${wait('evaluate')}
  ${e ? `<section class="card stack"><p class="sm soft">${date(e.at)}</p>${e.items.map((i) => `<div class="finding"><div class="row"><h3>${t(`f_${i.field}`)}</h3><span class="tag ${i.verdict}">${t(`v_${i.verdict}`)}</span></div><p class="read">${esc(i.reason)}</p>${i.fix ? `<p class="read"><b>${t('fix')}:</b> ${esc(i.fix)}</p>` : ''}</div>`).join('')}<div><h3>${t('ev_links')}</h3><p class="read">${esc(e.links)}</p></div><div class="grid"><div><h3>${t('ev_str')}</h3>${list(e.strengths)}</div><div><h3>${t('ev_weak')}</h3>${list(e.weaknesses)}</div></div><div><h3>${t('ev_next')}</h3>${list(e.next_steps)}</div></section>
  <section class="card stack"><h2>${t('ev_checks')}</h2><p>${t('ev_conf', { n: e.checks.confirmed })}${e.checks.needs_review.length ? `<br>${t('ev_rev', { l: nm(e.checks.needs_review) })}` : ''}${e.checks.without_research.length ? `<br>${t('ev_nores', { l: nm(e.checks.without_research) })}` : ''}</p><div class="row">${Object.entries(e.checks.findings).map(([k, v]) => `<span class="tag ${k}">${t(`k_${k}`)} ${v}</span>`).join('')}</div><div class="row">${Object.entries(e.checks.grades).map(([k, v]) => `<span class="row" style="gap:.3rem">${badge(k)} ${v}</span>`).join('')}</div></section>` : ''}`;
}
let refs = [], visit = 0;
function exportPage() {
  const base = `/api/projects/${project.id}/export`, bad = project.stages.filter((s) => s.status !== 'confirmed').map((s) => s.n), item = (f, k, d, { open = false } = {}) => `<li><a href="${base}/${f}" ${open ? 'target="_blank" rel="noopener"' : 'download'}><span class="rt"><b>${t(k)}</b><span class="soft sm">${t(d)}</span></span><i class="badge-i up">${I.up}</i></a></li>`;
  return `<div><h1 class="big">${t('export')}</h1><p class="lead">${t('ex_t')}</p></div>${bad.length ? `<p class="note">${t('ex_warn', { l: bad.join(', ') })}</p>` : ''}${ephNote()}
  <ul class="rows go">${item('report.docx', 'ex_docx', 'ex_docx_t')}${item('slides.pptx', 'ex_pptx', 'ex_pptx_t')}${item('report.html', 'ex_html', 'ex_pdf_t', { open: true })}${item('backup.json', 'backup', 'ex_bk_t')}</ul>
  <p class="row"><span class="soft">${t('ex_other')}:</span><a href="${base}/report.md" download>${t('ex_md')}</a><a href="${base}/slides.md" download>${t('ex_sl')}</a></p>
  <section class="card refs"><div class="sec-head"><h2>${t('ex_ref')}</h2>${refs.length ? btn('copy-refs', t('copy'), { cls: 'small' }) : ''}</div><p class="sm soft">${t('ex_ref_t')}</p><div id="refs" style="margin-top:.8rem">${refs.map((r) => `<p>${r.html}</p>`).join('') || t('ref_empty')}</div></section>`;
}
const guidePage = () => `<div class="stack narrow"><div>${eyebrow(t('guide'))}<h1 class="big">${t('how')}</h1></div><ol class="rows">${STEPS.map(([h, d], i) => `<li><span class="n">0${i + 1}</span><h3>${esc(tr(h))}</h3><p>${esc(tr(d))}</p></li>`).join('')}</ol>${Object.values(TERMS).map(([h, d]) => `<section class="term"><h2>${esc(tr(h))}</h2><p class="read pre">${esc(tr(d))}</p></section>`).join('')}</div>`;

const checkText = (c) => (c.ok ? [t('ck_ok'), c.model && t('ck_model', { m: c.model }), c.limit != null && t('ck_credits', { u: c.used, l: c.limit }), c.paygo && t('ck_paygo')].filter(Boolean).join(' · ') : errText(c.error));
function statusBox() {
  const row = (n) => { const c = settings.checks[n], key = settings.keys[n].set, [cls, label] = !key && n !== 'openalex' ? ['hypothesis', t('key_none')] : !c ? ['', t('ck_none')] : !c.ok ? ['unverified', t('ck_bad')] : !key ? ['hypothesis', t('ck_nokey')] : ['fact', t('ck_ok')];
    return `<tr><td><b>${NAMES[n]}</b></td><td><span class="tag ${cls}">${label}</span></td><td>${c && (key || c.ok) ? `${esc(checkText(c))}<span class="hint">${t('ck_at')} ${new Date(c.at).toLocaleString(getLang() === 'en' ? 'en-GB' : 'th-TH', { dateStyle: 'medium', timeStyle: 'short' })}</span>` : ''}</td></tr>`; };
  return `<section class="card stack"><div><h2>${t('check')}</h2><p class="soft">${t('check_t')}</p></div><div class="scroll"><table id="status"><tbody>${['gemini', 'tavily', 'openalex'].map(row).join('')}</tbody></table></div><div>${btn('test-all', t('check_b'), { cls: 'primary' })}</div>${wait('test-all')}</section>`;
}
/** What the provider itself says, kept apart from this app's own counter. */
function reported(u) {
  const r = u.reported, at = r ? ` (${t('rep_at', { d: new Date(r.at).toLocaleString(getLang() === 'en' ? 'en-GB' : 'th-TH', { dateStyle: 'medium', timeStyle: 'short' }) })})` : '';
  if (u.provider === 'gemini') return `<br>${t('per_model', { m: esc(settings.gemini_model) })}<br>${t('rep_gemini')}`;
  if (u.provider === 'tavily' && r?.limit != null) return `<br>${t('rep_tavily', { u: r.used, l: r.limit })}${at}`;
  return u.provider === 'openalex' && r?.limit_usd != null ? `<br>${t('rep_openalex', { a: r.left_usd.toFixed(3), l: r.limit_usd })}${at}` : '';
}
function settingsPage() {
  const s = settings, conn = (name, optional) => {
    const k = s.keys[name], te = s.checks[name], needs = name !== 'crossref';
    return `<div class="log-item"><div class="row between"><h3>${NAMES[name]}</h3><span class="tag ${k?.set ? 'fact' : optional ? '' : 'hypothesis'}">${k?.set ? t(k.from === 'env' ? 'key_env' : 'key_set') : t(optional ? 'key_opt' : 'key_none')}</span></div><p class="soft sm">${t(`d_${name}`)} ${KEY_LINK[name] ? `<a href="${KEY_LINK[name]}" target="_blank" rel="noopener">${t('get_key')}</a>` : ''}</p>
    <form class="row" data-submit="key" data-name="${name}">${needs && k?.from !== 'env' ? `<div style="flex:1;min-width:14rem"><input type="password" name="key" autocomplete="off" aria-label="${t('paste')} ${NAMES[name]}" placeholder="${t('paste')}"></div><button class="btn">${t('save')}</button>` : ''}${name !== 'semanticscholar' ? btn('test', t('test'), { attrs: `data-name="${name}"`, dis: !optional && !k?.set }) : ''}${k?.from === 'app' ? btn('rmkey', t('rm_key'), { cls: 'danger', attrs: `data-name="${name}"` }) : ''}</form>${te ? `<p class="sm note ${te.ok ? 'good' : 'bad'}">${esc(checkText(te))}</p>` : ''}</div>`;
  };
  const oc = s.ai_provider === 'openai_compatible', opts = [...new Set([s.gemini_model, ...models])];
  return `<div class="stack narrow"><div><h1 class="big">${t('settings')}</h1><p class="lead">${t('set_t')}</p></div>
  ${statusBox()}<section class="card"><h2>${t('conn')}</h2>${conn('gemini')}${conn('tavily')}${conn('openalex', true)}${conn('crossref', true)}${conn('semanticscholar', true)}<label class="row" style="font-weight:400"><input type="checkbox" data-set="use_semanticscholar" ${s.use_semanticscholar ? 'checked' : ''}>${t('use_s2')}</label></section>
  <section class="card stack"><h2>${t('ai_model')}</h2><label class="row"><input type="checkbox" data-set="free_mode" ${s.free_mode ? 'checked' : ''}><span>${t('free')} <span class="hint">${t('free_t')}</span></span></label>
  <div class="grid"><label class="field"><span>${t('ai_prov')}</span><select data-set="ai_provider"><option value="gemini" ${oc ? '' : 'selected'}>${t('p_gemini')}</option><option value="openai_compatible" ${oc ? 'selected' : ''}>${t('p_oc')}</option></select></label>
  ${oc ? '' : `<label class="field"><span>${t('ai_model')}</span><select data-set="gemini_model">${opts.map((m) => `<option ${m === s.gemini_model ? 'selected' : ''}>${esc(m)}</option>`).join('')}</select></label>`}</div>
  ${oc ? `<p class="soft">${t('oc_t')}</p>${s.ai.locked ? `<p class="note warn">${t('e_free_mode')}</p>` : ''}<form class="stack" data-submit="oc"><div class="grid"><label class="field"><span>${t('base_url')}</span>${text('oc_base_url', s.oc_base_url, 'placeholder="http://localhost:11434/v1"')}</label><label class="field"><span>${t('ai_model')}</span>${text('oc_model', s.oc_model)}</label><label class="field"><span>API Key ${s.keys.openai_compatible.set ? `(${t('key_set')})` : ''}</span><input type="password" name="key" autocomplete="off"></label></div><div><button class="btn primary">${t('save')}</button></div></form>` : `<div>${btn('test', t('load_models'), { attrs: 'data-name="gemini"', dis: !s.keys.gemini.set })}</div>`}</section>
  <section class="card"><fieldset><legend><h2>${t('level')} ${help('level')}</h2></legend><p class="soft" style="margin-bottom:.8rem">${t('level_t')}</p><div class="levels">${Object.entries(meta.levels).map(([k, l]) => `<label class="level"><input type="radio" name="level" data-set="research_level" value="${k}" ${s.research_level === k ? 'checked' : ''}><b>${t(`l_${k}`)}</b><span class="sm">${t('l_line', { r: l.rounds, m: l.maxSources })}</span><span class="sm soft">${[l.fullText ? t('l_full', { n: l.fullText }) : '', l.verify ? t('l_verify') : '', t('cost2', { a: l.estimate.ai + 1, t: l.estimate.tavily })].filter(Boolean).join('<br>')}</span></label>`).join('')}</div></fieldset></section>
  <section class="card"><h2>${t('usage')} ${help('quota')}</h2><p class="soft">${t('usage_t')}</p>${s.usage.filter((u) => u.provider !== 'openai_compatible' || oc).map((u) => { const pc = u.limit ? Math.min(100, (100 * u.used) / u.limit) : 100; return `<div class="log-item"><div class="row between"><h3>${u.label}</h3><span class="num">${t('used', { u: u.used, l: u.limit })}</span></div><div class="bar ${pc >= 90 || u.blocked ? 'hot' : ''}"><i style="width:${pc}%"></i></div><div class="row between"><span class="sm soft">${u.blocked ? `${t('blocked')}. ` : ''}${t(`rs_${u.resets}`)}${reported(u)}</span><label class="row sm" style="font-weight:400">${t('limit')}<input type="number" min="0" style="width:7rem;min-height:34px;padding:.2rem .5rem" data-limit="${u.provider}" value="${u.limit}"></label></div></div>`; }).join('')}</section></div>`;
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
const goTo = (id) => { const el = document.getElementById(id); if (!el) return; el.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' }); };
/** Reads the open page's data again. An answer that arrives after the user moved to another page is dropped. */
async function reload() {
  const v = view, got = await Promise.all([api('GET', `/projects/${v.project}`), v.page === 'stage' ? api('GET', sp()) : null, api('GET', '/settings')]);
  if (v === view) [project, stage, settings] = got;
}
async function work(name, fn) {
  if (busy) return;
  clearFault(); busy = name; const at = location.hash; render();
  let ok = true;
  try { await fn(); } catch (e) { ok = false; showFault(e); try { settings = await api('GET', '/settings'); } catch { /* offline */ } }
  busy = null;
  if (location.hash !== at) return route(); // the user moved on while this was running
  render(); watch();
  return ok;
}
async function begin(body) {
  if (await work('go', async () => { await api('POST', `${sp()}/run`, body); runFrom = Date.now(); await reload(); })) goTo('progress');
}
function flagged(r) { if (r.flagged?.length) toast(t('flagged_n', { n: r.flagged.length, l: r.flagged.map((f) => f.n).join(', ') })); }
const actions = {
  lang() { setLang(getLang() === 'th' ? 'en' : 'th'); render(); },
  menu: navMenu, 'close-nav': () => $('#nav').close(), 'close-fault': clearFault, skip: (el, e) => { e.preventDefault(); $('#main').focus(); }, goto: (el) => goTo(el.dataset.to),
  card(el) { card += Number(el.dataset.d); $('#hc').innerHTML = heroCard(); $(`#hc [data-d="${el.dataset.d}"]`)?.focus(); },
  help(el) { const [h, d] = TERMS[el.dataset.k]; $('#drawer').innerHTML = `<div class="in"><div class="row between"><span class="soft">${t('help')}</span><button class="btn small" data-act="close-drawer">${t('close')}</button></div><h2>${esc(tr(h))}</h2><p class="read pre">${esc(tr(d))}</p><p><a href="#/guide">${t('more_guide')}</a></p></div>`; $('#drawer').showModal(); },
  review: () => work('review', async () => { review = null; await saveBrief(); review = { pid: project.id, ...(await api('POST', `/projects/${view.project}/brief-review`)) }; }).then((ok) => ok && scrollTo({ top: 0, behavior: 'smooth' })),
  'use-question'() { setDraft('brief.question', review.sharper_question); render(); $('#b-question')?.focus(); toast(t('review_unsaved')); },
  kind(el) { setDraft('kf', el.dataset.k); render(); },
  go: () => begin({ mode: 'new' }), dig: (el) => begin({ mode: el.dataset.mode, focus: el.dataset.focus }),
  next: () => work('next', async () => { flagged(await api('POST', `${sp()}/accept`)); autoGo = view.n < 9 ? view.n + 1 : 0; location.hash = `#/p/${view.project}/${view.n < 9 ? `stage/${view.n + 1}` : 'evaluation'}`; }),
  source: (el) => openSource(Number(el.dataset.num)).catch(showFault), 'close-drawer': () => $('#drawer').close(),
  cancel: () => api('POST', `/runs/${stage.last_run.id}/cancel`).catch(showFault),
  resume: () => work('resume', async () => { runFrom = Date.now(); await api('POST', `/runs/${stage.last_run.id}/resume`); await reload(); }),
  evaluate: () => work('evaluate', async () => { if ((await api('POST', `/projects/${view.project}/evaluate`)).reused) toast(t('reused')); await reload(); }),
  'copy-refs': async () => { try { await navigator.clipboard.writeText($('#refs').innerText); toast(t('copied')); } catch { toast('Ctrl+C'); } },
  test: (el) => work('test', async () => { const r = await api('POST', `/test/${el.dataset.name}`); if (r.models) models = r.models; settings = await api('GET', '/settings'); }),
  'test-all': () => work('test-all', async () => { settings = await api('POST', '/test'); models = settings.checks.gemini?.models || models; }),
  rmkey: (el) => work('rmkey', async () => { settings = await api('PUT', `/keys/${el.dataset.name}`, { value: '' }); }),
};
const submits = {
  create: () => work('create', async () => { const b = briefBody({ name: '', brief: {}, lang: getLang() }); b.name = b.name.trim() || shortName(b.brief.question); const r = await api('POST', '/projects', b); clearDraft('name', 'lang', ...BRIEF.map((k) => `brief.${k}`)); autoGo = 1; location.hash = `#/p/${r.id}/stage/1`; }),
  'save-brief': () => work('save-brief', async () => { const r = await saveBrief(); toast(t('saved')); flagged(r); }),
  delete: () => { if (val('del').trim() !== project.name) return toast(t('del_t')); work('delete', async () => { await api('DELETE', `/projects/${view.project}`); for (const k of Object.keys(draft)) if (k.startsWith(`#/p/${view.project}/`)) delete draft[k]; keepDrafts(); toast(t('deleted')); location.hash = '#/'; }); },
  send: () => { const v = val('chat').trim(); if (!v || busy) return; const old = stage.messages; stage.messages = [...old, { role: 'user', content: v }]; clearDraft('chat'); work('send', async () => { try { await api('POST', `${sp()}/chat`, { text: v }); await reload(); } catch (e) { stage.messages = old; setDraft('chat', v); throw e; } }).then((ok) => ok && $('.msg.user:nth-last-child(2)')?.scrollIntoView({ block: 'center' })); $('.talk .working')?.scrollIntoView({ block: 'center' }); },
  key: (f) => { const v = f.elements.key?.value.trim(); if (!v) return; work('key', async () => { settings = await api('PUT', `/keys/${f.dataset.name}`, { value: v }); toast(t('saved')); }); },
  oc: (f) => { const k = f.elements.key.value.trim(); work('oc', async () => { settings = await api('PUT', '/settings', { oc_base_url: val('oc_base_url', settings.oc_base_url), oc_model: val('oc_model', settings.oc_model) }); if (k) settings = await api('PUT', '/keys/openai_compatible', { value: k }); toast(t('saved')); }); },
};
const shortName = (q) => { const l = q.trim().split('\n')[0]; return l.length > 60 ? `${l.slice(0, 60)}…` : l; };
const briefBody = (p) => ({ name: val('name', p.name), lang: val('lang', p.lang), brief: Object.fromEntries(BRIEF.map((k) => [k, val(`brief.${k}`, p.brief[k])])) });
async function saveBrief() { const r = await api('PUT', `/projects/${view.project}`, briefBody(project)); await reload(); clearDraft('name', 'lang', ...BRIEF.map((k) => `brief.${k}`)); return r; }

document.addEventListener('click', (e) => { const el = e.target.closest('[data-act]'); if (el && !el.disabled) { if (el.closest('summary')) e.preventDefault(); actions[el.dataset.act]?.(el, e); } else if (e.target.id === 'drawer') $('#drawer').close(); if (e.target.closest('dialog a[href^="#/"]')) e.target.closest('dialog').close(); });
document.addEventListener('submit', (e) => { e.preventDefault(); submits[e.target.dataset.submit]?.(e.target); });
document.addEventListener('click', (e) => { const d = e.target.closest('summary')?.parentElement; if (d?.dataset.open && !e.target.closest('[data-act]')) setDraft(`open.${d.dataset.open}`, !d.open); });
document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && e.target.dataset?.f === 'chat') submits.send(); });
document.addEventListener('input', (e) => {
  const el = e.target;
  if (el.dataset.f) { setDraft(el.dataset.f, el.value); if ('live' in el.dataset) render(); }
});
document.addEventListener('change', (e) => {
  const el = e.target;
  if (el.dataset.set) { const k = el.dataset.set, v = el.type === 'checkbox' ? el.checked : el.value; if (k === 'free_mode' && !v && !confirm(t('free_off'))) { el.checked = true; return; } work('set', async () => { settings = await api('PUT', '/settings', { [k]: v }); }); }
  if (el.dataset.act2 === 'version') work('version', async () => { await api('POST', `${sp()}/use-run`, { run: Number(el.value) }); await reload(); });
  if (el.id === 'restore' && el.files[0]) { const f = el.files[0]; work('restore', async () => { let data; try { data = JSON.parse(await f.text()); } catch { throw { code: 'bad_backup' }; } const r = await api('POST', '/import', data); toast(t('restored_n', { n: r.ids.length })); if (r.ids.length === 1) location.hash = `#/p/${r.ids[0]}`; else projects = await api('GET', '/projects'); }); }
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
      if (r.status === 'running') { Object.assign(stage.last_run, r); $('#progress').innerHTML = progress(); const l = $('.log'); if (l) l.scrollTop = l.scrollHeight; } else { runFrom = 0; await reload(); if (location.hash === at && !busy) { render(); goTo(r.status === 'done' ? 'result' : 'progress'); } }
    } catch (e) { showFault(e); }
    if (location.hash === at) watch();
  }, 1500);
}
/** After "create" or "next stage" the search starts by itself, unless that stage already has a result or a key is missing. */
function autoStart() {
  const n = autoGo; autoGo = 0;
  if (n && view.page === 'stage' && view.n === n && !stage.result && !running() && !project.running && settings.ai.ready && settings.keys.tavily.set) actions.go();
}
async function route() {
  clearTimeout(poll);
  const p = location.hash.slice(2).split('/'), next = p[0] === 'p' ? { page: ['brief', 'stage', ...EXTRA].includes(p[2]) ? p[2] : 'overview', project: Number(p[1]), n: Number(p[3]) || 1 } : { page: ['settings', 'new', 'guide'].includes(p[0]) ? p[0] : 'home' };
  clearFault(); const mine = ++visit;
  try {
    meta ||= await api('GET', '/meta');
    if (mine !== visit) return;
    if (next.project) {
      if (next.project !== view.project) sources = [];
      view = next; await reload();
      if (next.page === 'library') sources = await api('GET', `/projects/${next.project}/sources`);
      if (next.page === 'export') refs = await api('GET', `/projects/${next.project}/references`);
    } else { settings = await api('GET', '/settings'); if (next.page === 'home') projects = await api('GET', '/projects'); if (mine === visit) view = next; }
    if (mine !== visit) return;
    if (view.page === 'home') intro(MARK, t('app'), t('load_t'), t('loading'));
    render(true); scrollTo(0, 0); watch(); autoStart();
  } catch (e) { if (mine !== visit) return; if (e?.code === 'not_found') { location.hash = '#/'; return; } if (e instanceof Error) console.error(e); $('#app').innerHTML = `<main class="page"><div class="note bad">${errBody(e)}</div></main>`; }
}
addEventListener('hashchange', route);
route();
