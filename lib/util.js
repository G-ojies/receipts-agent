import { createHash } from 'node:crypto';
import { canonical } from '../public/lib/canonical.js';

export const sha256 = (s) => createHash('sha256').update(s).digest('hex');
export const hashJson = (v) => sha256(canonical(v));

// Read a value at a path like "data.attributes.ohlcv_list[3][2]".
export function getPath(obj, path) {
  if (!path) return obj;
  const parts = path.match(/[^.[\]]+/g) || [];
  let cur = obj;
  for (const p of parts) {
    if (cur == null) return undefined;
    cur = cur[p];
  }
  return cur;
}

export function toNum(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && /^-?\d+(\.\d+)?(e[-+]?\d+)?$/i.test(v.trim())) return Number(v);
  return null;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const isSolAddress = (s) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s || '');
