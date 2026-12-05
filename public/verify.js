import { canonical, anchorPayload, briefPayload } from '/lib/canonical.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const RPC = 'https://api.devnet.solana.com';
const MEMO = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
let fileBundle = null;

async function sha256(text) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function step(ok, html) {
  const li = document.createElement('li');
  li.innerHTML = `<span class="${ok === null ? '' : ok ? 'pass' : 'fail'}">${ok === null ? '-' : ok ? 'OK' : 'NO'}</span><span>${html}</span>`;
  $('#steps').appendChild(li);
  return ok;
}

async function verify(sig) {
  $('#steps').innerHTML = '';
  $('#vgo').disabled = true;
  try {
    const res = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getTransaction', params: [sig, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 0, commitment: 'confirmed' }] }) }).then((r) => r.json());
    const tx = res.result;
    if (!step(Boolean(tx), tx ? `Transaction found on devnet in slot ${tx.slot}, ${new Date(tx.blockTime * 1000).toISOString()}. <a href="https://explorer.solana.com/tx/${esc(sig)}?cluster=devnet" target="_blank" rel="noopener">Explorer</a>` : 'Transaction not found on devnet.')) return;
    const ix = tx.transaction.message.instructions.find((i) => i.programId === MEMO);
    const payer = tx.transaction.message.accountKeys.find((k) => k.signer)?.pubkey;
    const memo = ix && typeof ix.parsed === 'string' ? ix.parsed : null;
    if (!step(Boolean(memo), memo ? `Memo text: <code class="mono">${esc(memo)}</code><br><span class="note">Signed by ${esc(payer)}</span>` : 'No Memo-program instruction in this transaction.')) return;
    const m = memo.match(/^receipts\/v1 (\S+) sha256:([0-9a-f]{64})/);
    if (!step(Boolean(m), m ? `Anchored ${esc(m[1])} hash <code class="mono">${m[2]}</code>` : 'Memo is not in the receipts/v1 format.')) return;
    const [, kind, hash] = m;
    let b = fileBundle;
    if (!b) {
      const r = await fetch(`/api/bundle?h=${hash}${kind === 'brief' ? '&kind=brief' : ''}`);
      b = r.ok ? await r.json() : null;
    }
    if (!step(Boolean(b), b ? (fileBundle ? 'Using the bundle file you loaded.' : 'Loaded the stored bundle for this hash.') : 'No stored bundle for this hash. Load the bundle file you downloaded.')) return;
    if (kind === 'brief') {
      const h = await sha256(canonical(briefPayload(b)));
      if (!step(h === hash, `Re-hashed the brief in your browser: <code class="mono">${h}</code> ${h === hash ? 'matches' : 'does not match'} the chain.`)) return;
      for (const it of b.items) {
        const r = await fetch(`/api/bundle?h=${it.hash}`);
        const ib = r.ok ? await r.json() : null;
        const ih = ib ? await sha256(canonical(anchorPayload(ib))) : null;
        step(ih === it.hash, `${esc(it.query)}: ${esc(it.verdict)}. Memo bundle ${ih === it.hash ? 're-hashes to' : 'does not match'} <code class="mono">${it.hash.slice(0, 16)}...</code> <a href="/?m=${it.hash}">open</a>`);
      }
      return;
    }
    const h = await sha256(canonical(anchorPayload(b)));
    if (!step(h === hash, `Re-hashed the memo, validation result and receipt list in your browser: <code class="mono">${h}</code> ${h === hash ? 'matches' : 'does not match'} the chain.`)) return;
    let good = 0;
    for (const r of b.receipts) if ((await sha256(canonical(r.response))) === r.response_sha256) good++;
    step(good === b.receipts.length, `${good} of ${b.receipts.length} raw responses match their recorded sha256.`);
    step(null, `Memo: <b>${esc(b.memo.verdict)}</b>. ${esc(b.memo.headline.text)} <a href="/?m=${hash}">Open the memo</a>`);
  } catch (e) {
    step(false, esc(e.message));
  } finally {
    $('#vgo').disabled = false;
  }
}

$('#vf').addEventListener('submit', (e) => { e.preventDefault(); verify($('#sig').value.trim()); });
$('#file').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  fileBundle = JSON.parse(await f.text());
  if (fileBundle.anchor?.signature) { $('#sig').value = fileBundle.anchor.signature; verify(fileBundle.anchor.signature); }
});
const q = new URLSearchParams(location.search).get('sig');
if (q) { $('#sig').value = q; verify(q); }
