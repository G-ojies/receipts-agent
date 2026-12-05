// Watch mode: re-check a short watchlist, store each validated memo, then post one
// brief on Solana devnet whose hash covers every memo hash in it.
import { runAgent } from './agent.js';
import { hashJson } from './util.js';
import { sendMemo, loadPayer } from './solana.js';
import { putJson } from './store.js';

export const watchlist = () => (process.env.WATCHLIST || 'JUP,BONK').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 3);

// The part of a brief that is hashed. The browser verifier rebuilds exactly this.
export const briefPayload = (b) => ({ v: 1, kind: 'brief', created_at: b.created_at, items: b.items.map((i) => ({ query: i.query, hash: i.hash, verdict: i.verdict })) });

export async function runWatch({ onEvent = () => {} } = {}) {
  const items = [];
  for (const query of watchlist()) {
    onEvent({ type: 'step', text: `Watch: checking ${query}` });
    try {
      const b = await runAgent({ query, kind: 'watch', anchor: false, onEvent: () => {} });
      items.push({ query, hash: b.hash, verdict: b.memo.verdict, headline: b.memo.headline.text, validation: b.validation, bundle_url: b.bundle_url || null });
    } catch (e) {
      onEvent({ type: 'step', text: `Watch: ${query} failed: ${e.message}` });
    }
  }
  const brief = { v: 1, kind: 'brief', created_at: new Date().toISOString(), items };
  brief.hash = hashJson(briefPayload(brief));
  if (loadPayer() && items.length) {
    const tags = items.map((i) => `${i.query}:${i.verdict.replace(/ /g, '-')}`).join(' ');
    const text = `receipts/v1 brief sha256:${brief.hash} ${tags}`.slice(0, 540);
    const r = await sendMemo(text);
    brief.anchor = { cluster: 'devnet', signature: r.signature, slot: r.slot, payer: loadPayer().publicKey, memo: text };
  }
  brief.url = await putJson(`briefs/${brief.hash}.json`, brief);
  if (process.env.WATCH_WEBHOOK_URL) {
    // Optional: post the brief to a Discord-compatible webhook.
    const lines = items.map((i) => `${i.query}: ${i.verdict}. ${i.headline}`).join('\n');
    await fetch(process.env.WATCH_WEBHOOK_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ content: `Receipts watch brief\n${lines}\nDevnet tx: ${brief.anchor?.signature || 'n/a'}` }) }).catch(() => {});
  }
  return brief;
}
