// A receipt is one recorded tool call: what was asked, when, the raw response, its
// sha256, and an excerpt (path -> value) read straight out of that raw response.
// The memo may only cite numbers that exist in a receipt.
import { getPath, hashJson } from './util.js';

export class Recorder {
  constructor(onEvent = () => {}) {
    this.receipts = [];
    this.onEvent = onEvent;
  }

  get(id) {
    return this.receipts.find((r) => r.id === id);
  }

  // fields: array of [path, label]. Values are read from the raw response here, so
  // the excerpt can never contain a value that is not in the response.
  add({ tool, source, request, status, fetched_at, cached, response, fields = [], note }) {
    const id = `R${this.receipts.length + 1}`;
    const excerpt = [];
    for (const [path, label] of fields) {
      const value = getPath(response, path);
      if (value === undefined || value === null || typeof value === 'object') continue;
      excerpt.push({ path, label, value });
    }
    const r = {
      id,
      tool,
      source,
      request,
      status,
      fetched_at: fetched_at || new Date().toISOString(),
      cached: Boolean(cached),
      response: response === undefined ? null : response,
      response_sha256: hashJson(response === undefined ? null : response),
      excerpt,
      note: note || null,
    };
    this.receipts.push(r);
    this.onEvent({ type: 'receipt', receipt: publicView(r) });
    return r;
  }
}

// What the UI gets live: no full response (that ships later in the bundle).
export function publicView(r) {
  return {
    id: r.id, tool: r.tool, source: r.source, request: r.request, status: r.status,
    fetched_at: r.fetched_at, cached: r.cached, response_sha256: r.response_sha256,
    excerpt: r.excerpt, note: r.note,
  };
}

// Text the writer model sees for each receipt.
export function receiptForPrompt(r) {
  const head = `${r.id} ${r.tool} [${r.status}]${r.note ? ' note: ' + r.note : ''}`;
  const lines = r.excerpt.map((e) => `  ${e.label} = ${e.value}`);
  return [head, ...lines].join('\n');
}
