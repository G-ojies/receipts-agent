// Small provider adapter. Messages use the OpenAI chat shape internally.
// groq (default): OpenAI-compatible API. anthropic: Messages API, set
// LLM_PROVIDER=anthropic, ANTHROPIC_API_KEY and ANTHROPIC_MODEL.
import { sleep } from './util.js';

const provider = () => (process.env.LLM_PROVIDER || 'groq').toLowerCase();

export function modelFor(role) {
  if (provider() === 'anthropic') return process.env.ANTHROPIC_MODEL;
  if (role === 'planner') return process.env.GROQ_PLANNER_MODEL || 'qwen/qwen3.8-27b';
  return process.env.GROQ_WRITER_MODEL || 'openai/gpt-oss-120b';
}

export const llmConfigured = () =>
  provider() === 'anthropic' ? Boolean(process.env.ANTHROPIC_API_KEY && process.env.ANTHROPIC_MODEL) : Boolean(process.env.GROQ_API_KEY);

function parseReset(h) {
  if (!h) return null;
  const m = String(h).match(/(?:(\d+)m)?(?:([\d.]+)s)?/);
  if (!m) return null;
  const s = Number(m[1] || 0) * 60 + Number(m[2] || 0);
  return s > 0 ? s * 1000 : Number(h) * 1000 || null;
}

async function postJson(url, headers, body, onWait) {
  for (let attempt = 0; attempt < 4; attempt++) {
    let res;
    try {
      res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(45000) });
    } catch (e) {
      if (attempt < 3) { onWait?.(2000, 'network'); await sleep(2000); continue; }
      throw e;
    }
    const text = await res.text();
    if (res.ok) return JSON.parse(text);
    if ((res.status === 429 || res.status >= 500) && attempt < 3) {
      const wait = Math.min(30000, (parseReset(res.headers.get('retry-after')) || parseReset(res.headers.get('x-ratelimit-reset-tokens')) || 4000) + 500);
      onWait?.(wait, res.status);
      await sleep(wait);
      continue;
    }
    throw new Error(`LLM ${res.status}: ${text.slice(0, 300)}`);
  }
  throw new Error('LLM retries exhausted');
}

// Returns { content, tool_calls: [{id, name, arguments}], model }.
export async function chat({ role, messages, tools, json, maxTokens = 1500, onWait }) {
  const model = modelFor(role);
  if (provider() === 'anthropic') return anthropicChat({ model, messages, tools, maxTokens, onWait });
  const body = { model, messages, max_completion_tokens: maxTokens, temperature: 0.2 };
  if (model.startsWith('openai/gpt-oss')) body.reasoning_effort = 'low';
  if (tools?.length) {
    body.tools = tools.map((t) => ({ type: 'function', function: t }));
    body.tool_choice = 'auto';
    body.parallel_tool_calls = true;
  }
  if (json) body.response_format = { type: 'json_object' };
  const out = await postJson('https://api.groq.com/openai/v1/chat/completions', { authorization: `Bearer ${process.env.GROQ_API_KEY}` }, body, onWait);
  const msg = out.choices[0].message;
  return {
    model,
    content: msg.content || '',
    tool_calls: (msg.tool_calls || []).map((c) => ({ id: c.id, name: c.function.name, arguments: safeJson(c.function.arguments) })),
    usage: out.usage,
  };
}

const safeJson = (s) => { try { return JSON.parse(s || '{}'); } catch { return {}; } };

async function anthropicChat({ model, messages, tools, maxTokens, onWait }) {
  const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
  const conv = [];
  for (const m of messages) {
    if (m.role === 'system') continue;
    if (m.role === 'tool') {
      const block = { type: 'tool_result', tool_use_id: m.tool_call_id, content: m.content };
      const prev = conv[conv.length - 1];
      if (prev && prev.role === 'user' && Array.isArray(prev.content) && prev.content[0]?.type === 'tool_result') prev.content.push(block);
      else conv.push({ role: 'user', content: [block] });
    } else if (m.role === 'assistant' && m.tool_calls?.length) {
      const content = [];
      if (m.content) content.push({ type: 'text', text: m.content });
      for (const c of m.tool_calls) content.push({ type: 'tool_use', id: c.id, name: c.function.name, input: safeJson(c.function.arguments) });
      conv.push({ role: 'assistant', content });
    } else conv.push({ role: m.role, content: m.content });
  }
  const body = { model, max_tokens: maxTokens, system, messages: conv };
  if (tools?.length) body.tools = tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters }));
  const out = await postJson('https://api.anthropic.com/v1/messages', {
    'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01',
  }, body, onWait);
  return {
    model,
    content: out.content.filter((b) => b.type === 'text').map((b) => b.text).join(''),
    tool_calls: out.content.filter((b) => b.type === 'tool_use').map((b) => ({ id: b.id, name: b.name, arguments: b.input })),
    usage: out.usage,
  };
}
