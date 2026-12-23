// Local usage guard. Every external call goes through reserve(); when a limit is reached the call is refused.
// There is no fallback to another provider, so a paid service can never start by itself.
import { AsyncLocalStorage } from 'node:async_hooks';
import { get, now, run, getSetting, setSetting } from './db.js';
import { getKey } from './secrets.js';
import { AppError } from './errors.js';

const geminiModel = () => getSetting('gemini_model', 'gemini-3.5-flash-lite');
/** Lets a long job tell the user that it is waiting: waitNote.run(fn, job). */
export const waitNote = new AsyncLocalStorage();
export const sayWaiting = (provider, seconds) => waitNote.getStore()?.(provider, Math.ceil(seconds));
const dayIn = (tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date());
const PERIOD = {
  pacific: () => dayIn('America/Los_Angeles'),
  utc: () => dayIn('UTC'),
  month: () => dayIn('UTC').slice(0, 7),
};
// rpm = calls allowed in any 60 seconds.
export const PROVIDERS = {
  // Google counts each Gemini model separately, so this app does too. The larger Flash models have a much smaller free quota.
  gemini: { label: 'Gemini API', period: 'pacific', limit: () => (/lite/.test(geminiModel()) ? 200 : 20), rpm: 8, unit: 'requests' },
  openai_compatible: { label: 'OpenAI-compatible API', period: 'utc', limit: 50, rpm: 20, unit: 'requests' },
  tavily: { label: 'Tavily', period: 'month', limit: 1000, max: 1000, rpm: 60, unit: 'credits' },
  openalex: { label: 'OpenAlex', period: 'utc', limit: () => (getKey('openalex') ? 900 : 90), rpm: 120, unit: 'searches' },
  crossref: { label: 'Crossref', period: 'utc', limit: 1000, rpm: 60, unit: 'requests' },
  semanticscholar: { label: 'Semantic Scholar', period: 'utc', limit: 300, rpm: 40, unit: 'requests' },
};

export function limitOf(p) {
  const d = PROVIDERS[p];
  const base = typeof d.limit === 'function' ? d.limit() : d.limit;
  const custom = getSetting('limits', {})[p];
  const v = Number.isFinite(custom) ? custom : base;
  return d.max && getSetting('free_mode', true) ? Math.min(v, d.max) : v;
}
const periodOf = (p) => PERIOD[PROVIDERS[p].period]() + (p === 'gemini' ? `|${geminiModel()}` : '');
const row = (p) => get('SELECT used, blocked FROM usage WHERE provider=? AND period=?', p, periodOf(p)) || { used: 0, blocked: null };

export function usage(p) {
  const r = row(p), limit = limitOf(p);
  return { provider: p, label: PROVIDERS[p].label, unit: PROVIDERS[p].unit, resets: PROVIDERS[p].period, used: r.used, limit, blocked: r.blocked, reported: getSetting('reported', {})[p] || null, remaining: r.blocked ? 0 : Math.max(0, limit - r.used) };
}
const add = (p, n) => run('INSERT INTO usage(provider,period,used) VALUES(?,?,?) ON CONFLICT(provider,period) DO UPDATE SET used=MAX(0,used+excluded.used)', p, periodOf(p), n);
export function block(p, why) {
  run('INSERT INTO usage(provider,period,used,blocked) VALUES(?,?,0,?) ON CONFLICT(provider,period) DO UPDATE SET blocked=excluded.blocked', p, periodOf(p), why);
}
export const unblock = (p) => run('UPDATE usage SET blocked=NULL WHERE provider=? AND period=?', p, periodOf(p));
export function syncUsed(p, used) { const r = row(p); if (used > r.used) add(p, used - r.used); }

/** Numbers that the provider itself reported, kept apart from the local counter. */
export const setReported = (p, data) => setSetting('reported', { ...getSetting('reported', {}), [p]: { ...data, at: now() } });
export const quotaError = (p) => new AppError('quota', `${PROVIDERS[p].label}: quota reached`, { provider: p, resets: PROVIDERS[p].period });

const recent = {};
const PACED = process.env.DISABLE_PACING !== '1'; // only the automated tests turn this off
async function pace(p) {
  if (!PACED) return;
  const { rpm } = PROVIDERS[p], q = (recent[p] ||= []);
  for (;;) {
    const t = Date.now();
    while (q.length && t - q[0] > 60_000) q.shift();
    if (q.length < rpm) { q.push(t); return; }
    const ms = 60_050 - (t - q[0]);
    if (ms > 2000) sayWaiting(p, ms / 1000);
    await new Promise((r) => setTimeout(r, ms));
  }
}
/** Runs fn after charging the local counter. The charge is returned only if the request never got a response. */
export async function metered(p, units, fn) {
  if (usage(p).remaining < units) throw quotaError(p);
  add(p, units);
  try { await pace(p); return await fn(); } catch (e) { if (e.code === 'network') add(p, -units); throw e; }
}
