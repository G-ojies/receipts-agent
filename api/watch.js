// Daily Vercel cron. Vercel sends "Authorization: Bearer $CRON_SECRET".
import { runWatch } from '../lib/watch.js';
import { json } from '../lib/http.js';


export default async function handler(req, res) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.authorization !== `Bearer ${secret}`) return json(res, 401, { error: 'unauthorized' });
  try {
    const brief = await runWatch();
    json(res, 200, { ok: true, hash: brief.hash, anchor: brief.anchor || null, items: brief.items.length });
  } catch (e) {
    json(res, 500, { error: String(e.message || e) });
  }
}
