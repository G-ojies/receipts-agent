// Canonical JSON: object keys sorted, no whitespace. Shared by the server (to hash)
// and the browser (to re-hash and verify). Keep this file dependency-free.
export function canonical(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map((v) => canonical(v === undefined ? null : v)).join(',') + ']';
  const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}';
}

// The part of a bundle that gets hashed and anchored on chain. Raw responses are
// covered through their own sha256, so the bundle can be re-checked piece by piece.
export function anchorPayload(bundle) {
  return {
    v: 1,
    kind: bundle.kind,
    query: bundle.query,
    created_at: bundle.created_at,
    memo: bundle.memo,
    validation: bundle.validation,
    receipts: bundle.receipts.map((r) => ({
      id: r.id,
      tool: r.tool,
      source: r.source,
      request: r.request,
      fetched_at: r.fetched_at,
      status: r.status,
      response_sha256: r.response_sha256,
    })),
  };
}

// The part of a watch brief that is hashed: each item's memo hash is covered.
export const briefPayload = (b) => ({ v: 1, kind: 'brief', created_at: b.created_at, items: b.items.map((i) => ({ query: i.query, hash: i.hash, verdict: i.verdict })) });
