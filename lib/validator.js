// Grounding validator. Every figure in the memo must be followed by a citation tag
// like [R3] (or [R3, R5]) in the same sentence, and the figure must match a value
// recorded in a cited receipt (values are re-read from the raw response by path).
// Figures that fail are removed from the text and reported. Pure function: no I/O.
import { getPath, toNum } from './util.js';

const SCALE = { k: 1e3, K: 1e3, thousand: 1e3, m: 1e6, M: 1e6, million: 1e6, b: 1e9, B: 1e9, billion: 1e9, t: 1e12, T: 1e12, trillion: 1e12 };

// Labels that look numeric but are not figures: time windows and holder buckets.
const NOT_FIGURES = /\b(?:(?:last|past|over|in|within)\s+(?:the\s+)?(?:last\s+|past\s+)?\d{1,3}\s?(?:h|hrs?|hours?|d|days?|weeks?|months?)\b|top[ -]?\d{1,3}|(?:1|5|15|30)m|(?:1|4|6|12|24)\s?h|(?:1|7|14|30|60|90|200)d|1y|\d{1,3}-(?:hour|day|minute|week|month|year)|(?:11-20|21-40|11-30|31-50))\b|\bToken-2022\b|\b(?:out of|0 to|0-)\s?100\b/gi;

const TOKEN = new RegExp([
  String.raw`(?<cite>\[(?:R\d+)(?:\s*[,;]\s*R\d+)*\])`,
  String.raw`(?<date>\b\d{4}-\d{2}-\d{2}\b)`,
  String.raw`(?<![\w.$])(?<sign>[-−+])?(?<cur>\$)?(?<num>\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)(?:\s?(?<suf>%|thousand\b|million\b|billion\b|trillion\b|[kKmMbBT](?![A-Za-z])|x(?![A-Za-z])))?(?![\w])`,
  String.raw`(?<stop>[.!?;](?=\s|$))`,
].join('|'), 'g');

export function parseFigure(m) {
  const g = m.groups;
  const raw = g.num.replace(/,/g, '');
  const decimals = raw.includes('.') ? raw.split('.')[1].length : 0;
  const suf = g.suf || '';
  const scale = SCALE[suf] || 1;
  const neg = g.sign === '-' || g.sign === '−';
  const value = Number(raw) * scale * (neg ? -1 : 1);
  return { value, pct: suf === '%', usd: Boolean(g.cur), mult: suf === 'x', half: 0.5 * 10 ** -decimals * scale };
}

function close(fig, c) {
  const v = Math.abs(fig.value);
  const a = Math.abs(c);
  if (Math.abs(v - a) <= fig.half * 1.0001 + 1e-12) return true;
  return a !== 0 && Math.abs(v - a) / a <= 0.005;
}

// Candidate values from a receipt: its excerpt entries, re-read from the raw
// response by path (so a tampered excerpt cannot help).
function candidates(receipt) {
  if (!receipt || !receipt.response) return [];
  return receipt.excerpt.map((e) => ({ path: e.path, label: e.label, value: getPath(receipt.response, e.path) }));
}

function matchFigure(fig, kind, receipts) {
  for (const r of receipts) {
    for (const c of candidates(r)) {
      if (kind === 'date') {
        if (typeof c.value === 'string' && c.value.startsWith(fig.text)) return { receipt: r.id, path: c.path, label: c.label, source_value: c.value };
        continue;
      }
      // Unit check: a percent field needs a % figure; a $ figure needs a USD field.
      const label = String(c.label || '');
      if (kind !== 'date' && label.includes('%') && !fig.pct) continue;
      if (fig.usd && !/USD/.test(label)) continue;
      const n = toNum(c.value);
      if (n === null) {
        // A figure quoted verbatim from text in the response (e.g. an insight title).
        if (typeof c.value === 'string' && fig.text && new RegExp(`(^|[^\\d.])${fig.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\d])`).test(c.value)) {
          return { receipt: r.id, path: c.path, label: c.label, source_value: c.value, quoted: true };
        }
        continue;
      }
      if (close(fig, n) || (fig.pct && !String(c.label).includes('%') && Math.abs(n) <= 1.5 && close(fig, n * 100))) {
        return { receipt: r.id, path: c.path, label: c.label, source_value: c.value };
      }
    }
  }
  return null;
}

function maskedRanges(text) {
  const out = [];
  for (const m of text.matchAll(NOT_FIGURES)) out.push([m.index, m.index + m[0].length]);
  return out;
}

// Validate one piece of text. Returns { segments, figures } where segments are
// {t:'text'|'fig'|'removed'|'cite'} in order, ready for rendering and hashing.
export function validateText(rawText, byId) {
  // Unicode hyphens and minus signs count as '-' (so "24\u2011hour" is a window and "\u201313.5%" is negative).
  const text = String(rawText).replace(/[\u2010\u2011\u2012\u2013\u2212]/g, '-');
  const masks = maskedRanges(text);
  const inMask = (i) => masks.some(([a, b]) => i >= a && i < b);
  let tokens = [];
  for (const m of text.matchAll(TOKEN)) {
    if (inMask(m.index)) continue;
    const g = m.groups;
    if (g.cite) tokens.push({ kind: 'cite', start: m.index, end: m.index + m[0].length, ids: g.cite.match(/R\d+/g) });
    else if (g.date) tokens.push({ kind: 'date', start: m.index, end: m.index + m[0].length, text: m[0] });
    else if (g.num) tokens.push({ kind: 'num', start: m.index, end: m.index + m[0].length, text: m[0], ...parseFigure(m) });
    else tokens.push({ kind: 'stop', start: m.index, end: m.index + m[0].length });
  }

  // Adjacent tags like "[R3][R8]" or "[R3] [R8]" act as one citation.
  tokens = tokens.reduce((acc, t) => {
    const prev = acc[acc.length - 1];
    if (t.kind === 'cite' && prev?.kind === 'cite' && /^\s*$/.test(text.slice(prev.end, t.start))) {
      prev.ids = [...prev.ids, ...t.ids]; prev.end = t.end; return acc;
    }
    acc.push(t); return acc;
  }, []);

  // Bind each figure to the next citation in the same sentence; if none follows,
  // to the closest citation before it in the same sentence.
  let pending = [];
  let lastCite = null;
  for (const t of tokens) {
    if (t.kind === 'num' || t.kind === 'date') { pending.push(t); continue; }
    if (t.kind === 'cite') { pending.forEach((f) => { f.ids = t.ids; }); pending = []; lastCite = t; continue; }
    if (t.kind === 'stop') { pending.forEach((f) => { f.ids = lastCite ? lastCite.ids : null; }); pending = []; lastCite = null; }
  }
  pending.forEach((f) => { f.ids = lastCite ? lastCite.ids : null; });

  const figures = [];
  const segments = [];
  let pos = 0;
  const pushText = (s) => { if (s) segments.push({ t: 'text', v: s }); };
  for (const t of tokens) {
    if (t.kind === 'stop') continue;
    pushText(text.slice(pos, t.start));
    pos = t.end;
    if (t.kind === 'cite') { segments.push({ t: 'cite', ids: t.ids, v: text.slice(t.start, t.end) }); continue; }
    let reason = null;
    let match = null;
    if (!t.ids) reason = 'no citation';
    else {
      const rs = t.ids.map((id) => byId(id));
      const missing = t.ids.filter((_, i) => !rs[i]);
      if (missing.length) reason = `cites ${missing.join(', ')}, which was never fetched`;
      else {
        match = matchFigure(t, t.kind, rs);
        if (!match) reason = `not found in ${t.ids.join(', ')}`;
      }
    }
    const fig = { text: t.text, kind: t.kind, value: t.kind === 'num' ? t.value : t.text, cited: t.ids || [], status: match ? 'verified' : 'removed', reason, ...(match || {}) };
    figures.push(fig);
    if (match) segments.push({ t: 'fig', v: t.text, receipt: match.receipt, path: match.path, label: match.label, source_value: match.source_value });
    else segments.push({ t: 'removed', v: t.text, reason });
  }
  pushText(text.slice(pos));
  return { segments, figures };
}

export const renderSegments = (segs) => segs.map((s) => (s.t === 'removed' ? '[unsupported figure removed]' : s.v)).join('');

// A sentence with a removed figure is dropped whole, so the memo never reads
// "which is only [figure removed] of market cap". The dropped sentence (with the
// failed figure and why) is kept on the side, so nothing is hidden.
const BOUNDARY = /[.!?](?=\s|$)/g;
export function dropFailedSentences(segments) {
  const sentences = [[]];
  for (const s of segments) {
    if (s.t !== 'text') { sentences[sentences.length - 1].push(s); continue; }
    let pos = 0;
    for (const m of s.v.matchAll(BOUNDARY)) {
      const end = m.index + 1 + s.v.slice(m.index + 1).match(/^\s*/)[0].length;
      sentences[sentences.length - 1].push({ t: 'text', v: s.v.slice(pos, end) });
      sentences.push([]);
      pos = end;
    }
    if (pos < s.v.length) sentences[sentences.length - 1].push({ t: 'text', v: s.v.slice(pos) });
  }
  const kept = [];
  const dropped = [];
  for (const sent of sentences) {
    if (!sent.length) continue;
    if (sent.some((x) => x.t === 'removed')) {
      dropped.push({
        text: sent.map((x) => x.v).join('').trim(),
        removed: sent.filter((x) => x.t === 'removed').map((x) => ({ text: x.v, reason: x.reason })),
      });
    } else kept.push(...sent);
  }
  // Tidy the edges of what is left.
  if (kept[0]?.t === 'text') kept[0] = { ...kept[0], v: kept[0].v.trimStart() };
  const li = kept.length - 1;
  if (kept[li]?.t === 'text') kept[li] = { ...kept[li], v: kept[li].v.trimEnd() };
  const segs = kept.filter((x) => x.t !== 'text' || x.v);
  // Only punctuation and spaces left (for example a lone "[R3]." tail) counts as empty.
  const hasWords = segs.some((x) => x.t === 'fig' || (x.t === 'text' && /[A-Za-z]/.test(x.v)));
  return { segments: hasWords ? segs : [], dropped };
}

// Validate a whole memo { verdict, headline, findings: [string] }. Findings whose
// every sentence was dropped are left out; each kept finding records its index
// in the draft (i) so a repair pass can map back.
export function validateMemo(memo, receipts) {
  const map = new Map(receipts.map((r) => [r.id, r]));
  const byId = (id) => map.get(id);
  const one = (raw) => {
    const v = validateText(String(raw), byId);
    const d = dropFailedSentences(v.segments);
    return { original: String(raw), segments: d.segments, text: renderSegments(d.segments), figures: v.figures, dropped: d.dropped, flagged: d.dropped.length > 0 };
  };
  const head = one(memo.headline || '');
  const all = (memo.findings || []).map((f, i) => ({ i, ...one(f) }));
  const findings = all.filter((f) => f.segments.length);
  const figs = [...head.figures, ...all.flatMap((f) => f.figures)];
  return {
    memo: {
      verdict: memo.verdict,
      headline: head,
      findings,
      dropped: [...head.dropped, ...all.flatMap((f) => f.dropped)],
    },
    all_findings: all,
    stats: {
      figures: figs.length,
      verified: figs.filter((x) => x.status === 'verified').length,
      removed: figs.filter((x) => x.status === 'removed').length,
      removed_list: figs.filter((x) => x.status === 'removed').map((x) => ({ text: x.text, reason: x.reason })),
      dropped_sentences: head.dropped.length + all.reduce((n, f) => n + f.dropped.length, 0),
    },
  };
}
