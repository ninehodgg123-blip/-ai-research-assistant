import { AppError } from './errors.js';

/** fetch with timeout. Returns {status, json, text, headers}; throws AppError('network') when no response arrived. */
export async function request(url, opts = {}) {
  try { return await once(url, opts); } catch (e) {
    if (e.code !== 'network') throw e;
    await sleep(process.env.DISABLE_PACING === '1' ? 5 : 1500); // a dropped connection often works the second time
    return once(url, opts);
  }
}
async function once(url, { method = 'GET', headers = {}, body, timeout = 30_000, signal } = {}) {
  const signals = [AbortSignal.timeout(timeout)];
  if (signal) signals.push(signal);
  let res, text;
  try {
    res = await fetch(url, {
      method, signal: AbortSignal.any(signals),
      headers: { accept: 'application/json', 'user-agent': 'research-product-assistant/0.1', ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    text = await res.text();
  } catch (e) {
    if (signal?.aborted) throw new AppError('cancelled', 'cancelled');
    if (e.name === 'TimeoutError') throw new AppError('timeout', `timeout: ${new URL(url).host}`);
    throw new AppError('network', `cannot reach ${new URL(url).host}`);
  }
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, ok: res.ok, json, text, headers: res.headers };
}
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
