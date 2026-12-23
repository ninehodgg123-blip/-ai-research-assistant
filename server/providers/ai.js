// AI model providers. Each one implements call({system, messages}) -> text (a JSON string).
// Add a provider by adding an entry to PROVIDERS_AI; nothing else in the app talks to a model API.
import { URLS } from '../config.js';
import { getSetting } from '../db.js';
import { AppError, fail } from '../errors.js';
import { request, sleep } from '../http.js';
import { block, metered, quotaError, sayWaiting } from '../quota.js';
import { getKey } from '../secrets.js';

const pause = (ms) => { sayWaiting('gemini', ms / 1000); return sleep(process.env.DISABLE_PACING === '1' ? 5 : ms); };
export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const isLocalUrl = (u) => { try { return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(u).hostname); } catch { return false; } };

const gemini = {
  id: 'gemini',
  model: () => getSetting('gemini_model', DEFAULT_GEMINI_MODEL),
  ready: () => !!getKey('gemini'),
  paid: () => false,
  async call({ system, messages, signal }) {
    const url = `${URLS.gemini}/v1beta/models/${encodeURIComponent(this.model())}:generateContent`;
    const body = {
      systemInstruction: { parts: [{ text: system }] },
      contents: messages.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
      generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 32768 },
    };
    for (let attempt = 0; ; attempt++) {
      const r = await metered('gemini', 1, () => request(url, { method: 'POST', headers: { 'x-goog-api-key': getKey('gemini') }, body, timeout: 180_000, signal }));
      if (r.ok) {
        const c = r.json?.candidates?.[0];
        const text = (c?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || '').join('');
        if (c?.finishReason === 'MAX_TOKENS') fail('ai_truncated', 'The model reply was cut off');
        if (!text) fail('ai_empty', `The model returned no text (${c?.finishReason || r.json?.promptFeedback?.blockReason || 'unknown'})`);
        return text;
      }
      const err = r.json?.error || {};
      if (r.status === 429) {
        const details = JSON.stringify(err.details || '') + (err.message || '');
        if (/PerDay|per day|limit: 0\b/i.test(details)) { block('gemini', 'provider'); throw quotaError('gemini'); }
        const wait = Number(/"retryDelay":"([\d.]+)s"/.exec(details)?.[1] || 30);
        if (attempt < 1 && wait <= 65) { await pause(wait * 1000 + 500); continue; }
        throw new AppError('rate_limited', 'Gemini: too many requests per minute');
      }
      if (r.status >= 500) { // the free tier is often overloaded for a short while
        if (attempt < 2) { await pause([4000, 15000][attempt]); continue; }
        fail('ai_busy', `Gemini HTTP ${r.status}`, { provider: 'gemini' });
      }
      if (r.status === 404) fail('ai_model', `Model not available: ${this.model()}`);
      if (r.status === 401 || r.status === 403 || /API key/i.test(err.message || '')) fail('bad_key', 'Gemini rejected the API key', { provider: 'gemini' });
      fail('ai_error', `Gemini HTTP ${r.status}: ${(err.message || '').slice(0, 200)}`);
    }
  },
  async listModels() {
    const r = await request(`${URLS.gemini}/v1beta/models?pageSize=200`, { headers: { 'x-goog-api-key': getKey('gemini') } });
    if (!r.ok) fail(r.status === 400 || r.status === 401 || r.status === 403 ? 'bad_key' : 'ai_error', `Gemini HTTP ${r.status}`, { provider: 'gemini' });
    return (r.json.models || []).filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
      .map((m) => m.name.replace('models/', '')).filter((m) => /flash/.test(m) && !/image|tts|audio|live|vision/.test(m));
  },
};

// Works with any service that offers the OpenAI chat-completions format (OpenAI, Claude's compatibility endpoint, Ollama on this computer...).
const openaiCompatible = {
  id: 'openai_compatible',
  model: () => getSetting('oc_model', ''),
  base: () => getSetting('oc_base_url', ''),
  ready() { return !!this.base() && !!this.model() && (isLocalUrl(this.base()) || !!getKey('openai_compatible')); },
  paid() { return !isLocalUrl(this.base()); },
  async call({ system, messages, signal }) {
    const key = getKey('openai_compatible');
    const r = await metered('openai_compatible', 1, () => request(`${this.base().replace(/\/$/, '')}/chat/completions`, {
      method: 'POST', timeout: 180_000, signal, headers: key ? { authorization: `Bearer ${key}` } : {},
      body: { model: this.model(), messages: [{ role: 'system', content: system }, ...messages] },
    }));
    if (r.status === 429) throw new AppError('rate_limited', 'AI provider: rate limit or quota reached');
    if (r.status === 401 || r.status === 403) fail('bad_key', 'The AI provider rejected the API key', { provider: 'openai_compatible' });
    if (!r.ok) fail('ai_error', `AI provider HTTP ${r.status}`);
    if (r.json?.choices?.[0]?.finish_reason === 'length') fail('ai_truncated', 'The model reply was cut off');
    return r.json?.choices?.[0]?.message?.content || fail('ai_empty', 'The model returned no text');
  },
  async listModels() { return []; },
};

export const PROVIDERS_AI = { gemini, openai_compatible: openaiCompatible };
export const activeAI = () => PROVIDERS_AI[getSetting('ai_provider', 'gemini')] || gemini;

export function aiStatus() {
  const p = activeAI();
  const locked = p.paid() && getSetting('free_mode', true);
  return { provider: p.id, model: p.model(), ready: p.ready() && !locked, locked, paid: p.paid() };
}
export function requireAI() {
  const s = aiStatus();
  if (s.locked) fail('free_mode', 'Free Mode is on, so this paid provider is blocked');
  if (!s.ready) fail('no_key', 'AI key missing', { provider: s.provider });
}

export function parseJSON(text) {
  const t = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try { return JSON.parse(t); } catch { /* try the outermost object */ }
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a >= 0 && b > a) { try { return JSON.parse(t.slice(a, b + 1)); } catch { /* fall through */ } }
  return null;
}
/** Asks the active model for a JSON object. Retries once if the reply is not valid JSON. */
export async function askJSON({ system, messages, prompt, signal }) {
  requireAI();
  const msgs = messages || [{ role: 'user', content: prompt }];
  for (let i = 0; i < 2; i++) {
    let text;
    try { text = await activeAI().call({ system: i ? `${system}\n- Your previous reply was too long or not valid JSON. Be much more concise and return valid JSON.` : system, messages: msgs, signal }); } catch (e) { if (e.code === 'ai_truncated' && !i) continue; throw e; }
    const data = parseJSON(text);
    if (data && typeof data === 'object' && !Array.isArray(data)) return data;
  }
  fail('ai_format', 'The model did not return valid JSON twice');
}
