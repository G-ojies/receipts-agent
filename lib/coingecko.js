// One small CoinGecko client. With COINGECKO_API_KEY set it uses the pro API
// (pro-api.coingecko.com, onchain data under /onchain). Without a key it falls back
// to the keyless public endpoints: api.coingecko.com for coins and
// api.geckoterminal.com (same CoinGecko onchain data) for pools and tokens.
// Responses are cached in memory for a short time to respect rate limits.
import { sleep } from './util.js';

const PRO = 'https://pro-api.coingecko.com/api/v3';
const PUBLIC = 'https://api.coingecko.com/api/v3';
const GT = 'https://api.geckoterminal.com/api/v2';

const cache = new Map();
const TTL_MS = 10 * 60 * 1000;

export const hasProKey = () => Boolean(process.env.COINGECKO_API_KEY);
export const plan = () => (hasProKey() ? 'pro' : 'public');

function buildUrl(kind, path, params = {}) {
  const pro = hasProKey();
  let base;
  if (kind === 'onchain') base = pro ? `${PRO}/onchain` : GT;
  else base = pro ? PRO : PUBLIC;
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== null)).toString();
  return base + path + (qs ? `?${qs}` : '');
}

async function request(url) {
  const headers = { accept: 'application/json' };
  if (hasProKey()) headers['x-cg-pro-api-key'] = process.env.COINGECKO_API_KEY;
  const waits = hasProKey() ? [1000, 3000] : [3000, 8000, 15000];
  let last;
  for (let attempt = 0; attempt <= waits.length; attempt++) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 15000);
    try {
      const res = await fetch(url, { headers, signal: ctrl.signal });
      const text = await res.text();
      let json;
      try { json = JSON.parse(text); } catch { json = { raw: text.slice(0, 500) }; }
      last = { status: res.status, json };
      if (res.status !== 429 && res.status < 500) return last;
    } catch (e) {
      last = { status: 0, json: { error: String(e.message || e) } };
    } finally {
      clearTimeout(t);
    }
    if (attempt < waits.length) await sleep(waits[attempt]);
  }
  return last;
}

// Returns { url, status, json, fetched_at, cached }. The url never contains the key
// (the key travels in a header), so it is safe to show as a receipt.
export async function cgGet(kind, path, params) {
  const url = buildUrl(kind, path, params);
  const hit = cache.get(url);
  if (hit && Date.now() - hit.t < TTL_MS) return { ...hit.v, cached: true };
  const r = await request(url);
  const v = { url, status: r.status, json: r.json, fetched_at: new Date().toISOString() };
  if (r.status === 200) cache.set(url, { t: Date.now(), v });
  return { ...v, cached: false };
}

export const coins = (path, params) => cgGet('coins', path, params);
export const onchain = (path, params) => cgGet('onchain', path, params);
