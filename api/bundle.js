// GET ?h=<sha256> -> the stored bundle (from Vercel Blob), for permalinks and verify.
import { getBundleUrl } from '../lib/store.js';
import { json } from '../lib/http.js';

export default async function handler(req, res) {
  const h = String(new URL(req.url, 'http://x').searchParams.get('h') || '');
  const kind = new URL(req.url, 'http://x').searchParams.get('kind') === 'brief' ? 'briefs' : 'memos';
  if (!/^[0-9a-f]{64}$/.test(h)) return json(res, 400, { error: 'h must be a sha256 hex' });
  const url = await getBundleUrl(h, kind);
  if (!url) return json(res, 404, { error: 'bundle not found' });
  const r = await fetch(url);
  if (!r.ok) return json(res, 502, { error: 'blob fetch failed' });
  res.statusCode = 200;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'public, max-age=31536000, immutable');
  res.end(await r.text());
}
