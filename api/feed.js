// GET -> recent memos and watch briefs anchored by the payer on devnet, read from chain.
import { recentMemos, loadPayer } from '../lib/solana.js';
import { json } from '../lib/http.js';

export default async function handler(req, res) {
  const payer = loadPayer();
  if (!payer) return json(res, 200, { payer: null, items: [] });
  try {
    const memos = await recentMemos(payer.publicKey, 40);
    const items = memos.map((m) => {
      const p = m.memo.match(/^receipts\/v1 (\S+) sha256:([0-9a-f]{64})\s*(.*)$/);
      return p ? { ...m, kind: p[1], hash: p[2], summary: p[3] } : null;
    }).filter(Boolean);
    json(res, 200, { payer: payer.publicKey, cluster: 'devnet', items }, { 'cache-control': 's-maxage=30, stale-while-revalidate=60' });
  } catch (e) {
    json(res, 502, { error: String(e.message || e) });
  }
}
