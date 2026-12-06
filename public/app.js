const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const explorer = (sig) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`;

let receipts = new Map();
let bundle = null;
let lastChecks = null;

// ---------- run log ----------
function logEvent(e) {
  const log = $('#log');
  if (log.querySelector('.empty')) log.innerHTML = '';
  const t = `<span class="t">${(e.t / 1000).toFixed(1)}s</span>`;
  let body = '';
  if (e.type === 'step') body = esc(e.text);
  else if (e.type === 'tool_call') body = `<span class="call">call <b>${esc(e.name)}</b> ${esc(JSON.stringify(e.args))}${e.coverage ? ' <i>(coverage check)</i>' : ''}</span>`;
  else if (e.type === 'tool_error') body = `<span class="err">${esc(e.name)} error: ${esc(e.error)}</span>`;
  else if (e.type === 'receipt') {
    const r = e.receipt;
    const cls = r.status === 'ok' ? 'status-ok' : r.status === 'unavailable' ? 'status-na' : 'status-bad';
    const what = r.request?.url ? r.request.url.replace(/^https?:\/\//, '') : r.request?.op || '';
    body = `<span class="rc" data-r="${esc(r.id)}" role="button" tabindex="0"><span class="tag">${esc(r.id)}</span>${esc(r.tool)} <span class="${cls}">${esc(r.status)}</span>${r.cached ? ' (cached)' : ''}<span class="u">${esc(what)}</span></span>`;
  }
  else if (e.type === 'anchor') body = `anchored on devnet: <a href="${explorer(e.anchor.signature)}" target="_blank" rel="noopener">${esc(e.anchor.signature.slice(0, 20))}...</a>`;
  else if (e.type === 'checks') body = `rule checks: ${e.checks.length} run, rule verdict <b>${esc(e.verdict)}</b>`;
  else return;
  log.insertAdjacentHTML('beforeend', `<div class="ev">${t}<div>${body}</div></div>`);
  log.scrollTop = log.scrollHeight;
}

// ---------- memo ----------
const vClass = (v) => (v === 'high risk' ? 'v-high' : v === 'caution' ? 'v-caution' : 'v-ok');

function renderSegments(segs) {
  return segs.map((s) => {
    if (s.t === 'text') return esc(s.v);
    if (s.t === 'fig') return `<button class="fig" data-r="${esc(s.receipt)}" data-p="${esc(s.path)}" title="${esc(s.label)}: ${esc(s.source_value)} (from ${esc(s.receipt)})">${esc(s.v)}</button>`;
    if (s.t === 'removed') return `<span class="removed" title="Removed by the validator: ${esc(s.reason)}">figure removed</span>`;
    if (s.t === 'cite') return s.ids.map((id) => `<span class="cite" data-r="${esc(id)}" role="button" tabindex="0">${esc(id)}</span>`).join('');
    return '';
  }).join('');
}

function renderMemo(memo, validation, agent) {
  const f = memo.findings.map((x) => `<li class="${x.flagged ? 'flagged' : ''}">${renderSegments(x.segments)}</li>`).join('');
  $('#memo').className = '';
  $('#memo').innerHTML = `
    <span class="verdict ${vClass(memo.verdict)}">${esc(memo.verdict)}</span>
    <div class="headline">${renderSegments(memo.headline.segments)}</div>
    <ol class="findings">${f}</ol>
    <div class="stats">
      <span><b>${validation.verified}</b> figures verified</span>
      <span class="${validation.removed ? 'bad' : ''}"><b>${validation.removed}</b> removed</span>
      <a href="https://www.coingecko.com/en/api" target="_blank" rel="noopener">Data by CoinGecko API</a>
      ${agent ? `<span>planner <b>${esc(agent.planner)}</b></span><span>writer <b>${esc(agent.writer)}</b></span><span>CoinGecko <b>${esc(agent.coingecko_plan)}</b></span>` : ''}
    </div>
    ${validation.removed_list?.length ? `<p class="note">Removed: ${validation.removed_list.map((r) => `"${esc(r.text)}" (${esc(r.reason)})`).join('; ')}</p>` : ''}
    ${memo.dropped?.length ? `<p class="note">Sentences dropped because a figure failed: ${memo.dropped.map((d) => `"${esc(d.text)}"`).join('; ')}</p>` : ''}
    <div id="checksBox"></div><div id="anchorBox"></div>`;
}

function renderChecks(checks) {
  if (!checks?.length || !$('#checksBox')) return;
  $('#checksBox').innerHTML = `<h2 style="margin-top:16px">Rule checks (code, not the model)</h2><ul class="checks">${checks.map((c) => `<li><span class="lvl l${c.level}">${['OK', 'WATCH', 'RISK'][c.level]}</span><span>${esc(c.text)} <span class="cite" data-r="${esc(c.receipt)}" role="button" tabindex="0">${esc(c.receipt)}</span></span></li>`).join('')}</ul>`;
}

function renderAnchor(b) {
  if (!$('#anchorBox')) return;
  const a = b.anchor;
  $('#anchorBox').innerHTML = `<div class="anchor">
    <div class="row">Memo hash (sha256): <code>${esc(b.hash)}</code></div>
    ${a ? `<div class="row">Anchored on Solana devnet: <a class="mono" href="${explorer(a.signature)}" target="_blank" rel="noopener">${esc(a.signature)}</a></div>` : '<div class="row">Not anchored (no devnet payer configured).</div>'}
    <div class="actions">
      ${a ? `<a class="btn" href="/verify?sig=${encodeURIComponent(a.signature)}">Verify this memo</a>` : ''}
      ${b.bundle_url ? `<a class="btn" href="/?m=${b.hash}">Permalink</a>` : ''}
      <button class="btn" id="dl">Download bundle (JSON)</button>
    </div></div>`;
  $('#dl').onclick = () => {
    const blob = new Blob([JSON.stringify(b, null, 1)], { type: 'application/json' });
    const u = URL.createObjectURL(blob);
    Object.assign(document.createElement('a'), { href: u, download: `receipts-${b.hash.slice(0, 12)}.json` }).click();
    setTimeout(() => URL.revokeObjectURL(u), 1000);
  };
}

function showBundle(b) {
  bundle = b;
  receipts = new Map(b.receipts.map((r) => [r.id, r]));
  renderMemo(b.memo, b.validation, b.agent);
  renderChecks(b.checks);
  renderAnchor(b);
}

// ---------- receipt drawer ----------
function openReceipt(id, path) {
  const r = receipts.get(id);
  if (!r) return;
  const hitRow = (e) => (path && e.path === path ? 'hit' : '');
  const matched = path ? r.excerpt.find((e) => e.path === path) : null;
  const req = r.request || {};
  const raw = r.response === undefined ? '(full response arrives when the run finishes)' : JSON.stringify(r.response, null, 1);
  $('#dTitle').textContent = `${r.id} ${r.tool}`;
  $('#dBody').innerHTML = `
    ${matched ? `<div class="match"><div class="path">${esc(matched.label)} at ${esc(matched.path)}</div><div class="val">${esc(matched.value)}</div></div>` : ''}
    <dl>
      <dt>Source</dt><dd>${esc(r.source)}</dd>
      <dt>Request</dt><dd>${esc(req.method || '')} ${req.url ? `<a href="${esc(req.url)}" target="_blank" rel="noopener">${esc(req.url)}</a>` : esc(req.op || '')}${req.rpc ? '<br>' + req.rpc.map(esc).join('<br>') : ''}${req.inputs ? '<br>inputs: ' + req.inputs.map(esc).join(', ') : ''}</dd>
      <dt>Status</dt><dd>${esc(r.status)}${r.cached ? ' (served from cache)' : ''}</dd>
      <dt>Fetched</dt><dd>${esc(r.fetched_at)}</dd>
      <dt>Response sha256</dt><dd>${esc(r.response_sha256)}</dd>
      ${r.note ? `<dt>Note</dt><dd>${esc(r.note)}</dd>` : ''}
    </dl>
    ${r.excerpt.length ? `<h2>Fields read from the response</h2><table class="ex">${r.excerpt.map((e) => `<tr class="${hitRow(e)}"><td>${esc(e.label)}<br><span class="note">${esc(e.path)}</span></td><td>${esc(e.value)}</td></tr>`).join('')}</table>` : ''}
    <h2>Raw response${raw.length > 20000 ? ' (first 20,000 characters)' : ''}</h2>
    <pre class="raw">${esc(raw.slice(0, 20000))}</pre>
    ${req.url && req.url.includes('pro-api') ? '<p class="note">Pro API requests need a key in the x-cg-pro-api-key header, so the link above will not open without one.</p>' : ''}`;
  $('#drawer').classList.add('open');
  $('#drawer').setAttribute('aria-hidden', 'false');
  $('#dClose').focus();
}
$('#dClose').onclick = () => { $('#drawer').classList.remove('open'); $('#drawer').setAttribute('aria-hidden', 'true'); };
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') $('#dClose').click(); });
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-r]');
  if (el) openReceipt(el.dataset.r, el.dataset.p);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.matches('[data-r][role=button]')) openReceipt(e.target.dataset.r, e.target.dataset.p);
});

// ---------- run ----------
async function run(query, mode, inject) {
  $('#go').disabled = true;
  $('#go').innerHTML = '<span class="spinner"></span> Working';
  $('#log').innerHTML = '';
  $('#memo').className = 'empty';
  $('#memo').innerHTML = '<span class="spinner"></span> The agent is planning and fetching data. This takes 20 to 60 seconds.';
  receipts = new Map();
  lastChecks = null;
  history.replaceState(null, '', '/');
  try {
    const res = await fetch('/api/run', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query, mode, inject }) });
    if (!res.ok && res.headers.get('content-type')?.includes('json')) throw new Error((await res.json()).error);
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        if (!line.trim()) continue;
        const e = JSON.parse(line);
        if (e.type === 'receipt') receipts.set(e.receipt.id, e.receipt);
        if (e.type === 'checks') lastChecks = e.checks;
        if (e.type === 'memo') { renderMemo(e.memo, e.validation, e.agent); renderChecks(lastChecks); }
        if (e.type === 'bundle') { showBundle(e.bundle); if (e.bundle.bundle_url) history.replaceState(null, '', `/?m=${e.bundle.hash}`); loadFeed(); }
        if (e.type === 'error') throw new Error(e.error);
        logEvent(e);
      }
    }
  } catch (err) {
    $('#memo').className = '';
    $('#memo').innerHTML = `<p class="err" style="color:var(--bad)">${esc(err.message)}</p>`;
  } finally {
    $('#go').disabled = false;
    $('#go').textContent = 'Run check';
  }
}

$('#ask').addEventListener('submit', (e) => { e.preventDefault(); run($('#q').value.trim(), $('#mode').value, $('#inject').checked); });
document.querySelectorAll('.chip[data-q]').forEach((c) => c.addEventListener('click', () => {
  $('#q').value = c.dataset.q;
  if (c.dataset.mode) $('#mode').value = c.dataset.mode;
  $('#ask').requestSubmit();
}));

// ---------- feed ----------
async function loadFeed() {
  try {
    const r = await fetch('/api/feed').then((x) => x.json());
    if (!r.items?.length) { $('#feedList').innerHTML = '<li class="empty">Nothing anchored yet.</li>'; return; }
    $('#feedList').innerHTML = r.items.slice(0, 15).map((i) => `<li>
      <span class="kind">${esc(i.kind)}</span>
      <span>${esc(i.summary)} <span class="note">${i.block_time ? new Date(i.block_time * 1000).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : ''}</span><br><span class="mono note">sha256 ${esc(i.hash.slice(0, 16))}...</span></span>
      <span class="actions" style="margin:0">${i.kind === 'memo' || i.kind === 'watch' ? `<a class="btn" href="/?m=${esc(i.hash)}">Open</a>` : ''}<a class="btn" href="/verify?sig=${encodeURIComponent(i.signature)}">Verify</a></span>
    </li>`).join('') + `<li class="note" style="display:block">Payer <a class="mono" href="https://explorer.solana.com/address/${esc(r.payer)}?cluster=devnet" target="_blank" rel="noopener">${esc(r.payer)}</a> on devnet</li>`;
  } catch {
    $('#feedList').innerHTML = '<li class="empty">Could not read the feed.</li>';
  }
}

// ---------- permalink ----------
const m = new URLSearchParams(location.search).get('m');
if (m && /^[0-9a-f]{64}$/.test(m)) {
  $('#memo').innerHTML = '<span class="spinner"></span> Loading memo...';
  fetch(`/api/bundle?h=${m}`).then((r) => (r.ok ? r.json() : Promise.reject(new Error('Memo not found')))).then((b) => {
    $('#q').value = b.query;
    showBundle(b);
    $('#log').innerHTML = '';
    b.log.forEach((e) => logEvent(e.type === 'receipt' ? { ...e, receipt: receipts.get(e.id) } : e));
  }).catch((e) => { $('#memo').innerHTML = esc(e.message); });
}
loadFeed();
