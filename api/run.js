// POST {query, mode?: 'auto'|'token'|'wallet', inject?: boolean}
// Streams newline-delimited JSON events while the agent works; the last event is
// {type:'bundle'} with the full, hashed, anchored bundle.
import { runAgent } from '../lib/agent.js';
import { json, readBody, rateLimited } from '../lib/http.js';


export default async function handler(req, res) {
  if (req.method !== 'POST') return json(res, 405, { error: 'POST only' });
  if (rateLimited(req)) return json(res, 429, { error: 'Too many runs from this address. Try again in a minute.' });
  let body;
  try { body = await readBody(req); } catch { return json(res, 400, { error: 'bad JSON' }); }
  const query = String(body.query || '').slice(0, 200).trim();
  if (!query) return json(res, 400, { error: 'query is required' });
  const mode = ['auto', 'token', 'wallet'].includes(body.mode) ? body.mode : 'auto';

  res.statusCode = 200;
  res.setHeader('content-type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.setHeader('x-accel-buffering', 'no');
  const send = (e) => res.write(JSON.stringify(e) + '\n');
  try {
    const bundle = await runAgent({ query, mode, inject: Boolean(body.inject), onEvent: send });
    send({ type: 'bundle', bundle });
  } catch (e) {
    send({ type: 'error', error: String(e.message || e) });
  }
  res.end();
}
