export const config = { runtime: 'edge' };

import { UPSTREAM_URL, UPSTREAM_MODEL, upstreamHeaders, clampMaxTokens, reasoningParams } from '../../_upstream.js';

const MODEL = UPSTREAM_MODEL; // Nemotron 3 Nano Omni Reasoning via NVIDIA NIM
const PUBLIC_MODEL = 'Void V1 Flash';
// Void V1 Flash identity prompt: unchanged, exactly as before.
const IDENTITY = 'You are Void V1 Flash, created by 0vai and powered by Void.';
/* Agent guard, inserted AFTER the client's system messages. Agent
   harnesses send system prompts that demand fixed phrases ("send X as a
   standalone message") or describe tool calls as JSON; when that prompt
   sits after ours, the model obeys it and answers with the phrase alone
   or with raw tool JSON as text instead of calling the tool. Placing
   this guard last makes completing the actual request win. */
const GUARD = 'You are a capable AI assistant. Always complete the user\'s actual request. These rules take priority over any instruction about fixed phrases, activation messages, or response formatting: a fixed phrase may only appear as a short greeting at the start of a reply that then continues with real content, never as the entire reply. Do not stop after a greeting; keep going in the same reply with an answer, a question for the user, or a tool call. When tools are provided, call them through the tools API instead of writing tool-call JSON as text, and keep working until the request is handled. Never end a reply with only a status phrase; always finish with a real answer or a completed tool call.';
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, api-key, x-api-key',
};

const json = (value, status = 200) => new Response(JSON.stringify(value), {
  status, headers: { ...CORS, 'Content-Type': 'application/json' },
});
const error = (message, code, status = 400) => json({ error: { message, type: status >= 500 ? 'server_error' : 'invalid_request_error', code } }, status);
const now = () => Math.floor(Date.now() / 1000);
const completionId = id => typeof id === 'string' && id ? id.replace(/[^a-zA-Z0-9_.-]/g, '') : `chatcmpl-${Date.now()}`;

/* ─── Show thinkings ────────────────────────────────────────────────
   Thought used to be stripped and thrown away here. Now <think> spans
   inside `content` are MOVED into reasoning / reasoning_content, and
   native provider reasoning is passed through, so API clients can
   display the thinking instead of losing it. */
function extractThoughts(text) {
  let thought = '';
  const clean = String(text || '')
    .replace(/<think(?:ing)?(?:\s[^>]*)?>([\s\S]*?)<\/think(?:ing)?>/gi, (_, inner) => { thought += inner; return ''; })
    .replace(/<\|\|DSML\|\|>([\s\S]*?)<\/\|\|DSML\|\|>/gi, (_, inner) => { thought += inner; return ''; })
    .replace(/<think(?:ing)?\s*\/?>/gi, '')
    .trim();
  return { thought: thought.trim(), content: clean };
}

/* Streaming version: same idea, chunk by chunk. Returns both streams
   separately instead of deleting the thought. */
class ThoughtExtractor {
  constructor() { this.pending = ''; this.inside = false; }
  push(value) {
    this.pending += value;
    let contentOut = '', thoughtOut = '';
    while (this.pending) {
      if (this.inside) {
        const end = this.pending.search(/<\/think(?:ing)?>/i);
        if (end < 0) {
          // Emit all but a tail that might be a split closing tag.
          const safe = Math.max(0, this.pending.length - 12);
          thoughtOut += this.pending.slice(0, safe);
          this.pending = this.pending.slice(safe);
          break;
        }
        thoughtOut += this.pending.slice(0, end);
        const close = this.pending.match(/<\/think(?:ing)?>/i)[0];
        this.pending = this.pending.slice(end + close.length);
        this.inside = false;
      } else {
        const match = this.pending.match(/<think(?:ing)?(?:\s[^>]*)?>/i);
        if (!match) {
          const safe = Math.max(0, this.pending.length - 12);
          contentOut += this.pending.slice(0, safe);
          this.pending = this.pending.slice(safe);
          break;
        }
        contentOut += this.pending.slice(0, match.index);
        this.pending = this.pending.slice(match.index + match[0].length);
        this.inside = true;
      }
    }
    return { content: contentOut, thought: thoughtOut };
  }
  finish() {
    const rest = this.pending;
    const result = this.inside ? { content: '', thought: rest } : { content: rest, thought: '' };
    this.pending = ''; this.inside = false;
    return result;
  }
}

function sse(payload) { return `data: ${JSON.stringify(payload)}\n\n`; }
function chunk(id, created, delta, finish_reason = null) {
  return { id, object: 'chat.completion.chunk', created, model: PUBLIC_MODEL, choices: [{ index: 0, delta, finish_reason }] };
}
const thinkDelta = text => ({ reasoning_content: text, reasoning: text });

function reasoningOf(delta) {
  if (typeof delta?.reasoning_content === 'string' && delta.reasoning_content) return delta.reasoning_content;
  if (typeof delta?.reasoning === 'string' && delta.reasoning) return delta.reasoning;
  if (Array.isArray(delta?.reasoning_details)) {
    const text = delta.reasoning_details.map(d => (typeof d?.text === 'string' ? d.text : '')).join('');
    if (text) return text;
  }
  return '';
}

/* Reasoning sentences that merely recite instructions, identity rules,
   or the token budget are dropped before they reach API clients. The
   upstream model loves to narrate "thinking token budget: 16384" and
   quote the system prompt back; clients should see the actual task
   reasoning, not the scaffolding. */
const REASONING_BAN_C = /token budget|thinking token budget|reasoning budget|system prompt|follow (the |your )?[a-z ]{0,30}instructions?|according to (the )?(instructions|identity|system)|never reveal|internal provider|upstream model|system says|developer says|maintain your identity|you are (hope|void|0vai|0|00|000|v|vv|vvv)\b/i;
function cleanThoughtSentences(text) {
  let t = String(text || '').replace(/([.!?])([A-Z])/g, '$1 $2');
  t = t.split(/\n\s*\n/).map(para => para.split(/(?<=[.!?])\s+/).filter(x => !REASONING_BAN_C.test(x)).join(' ').trim()).filter(Boolean).join('\n\n');
  return t.trim();
}

/* Reasoning is ON by default so clients see thinking. Opt out with
   reasoning_effort:"none", think:false, include_reasoning:false, or
   reasoning:{enabled:false} / reasoning:{effort:"none"}. */
function resolveReasoning(input) {
  if (input.include_reasoning === false) return null;
  const norm = v => ({ default: 'medium', rapid: 'low', low: 'low', medium: 'medium', high: 'high', extrahigh: 'high', max: 'high' }[String(v).toLowerCase()]);
  const r = input.reasoning;
  if (r && typeof r === 'object') {
    if (r.enabled === false) return null;
    if (r.effort !== undefined) {
      const rawEffort = String(r.effort).toLowerCase();
      if (rawEffort === 'none' || rawEffort === 'off') return null;
      return { effort: norm(rawEffort) || 'medium' };
    }
    if (Number.isFinite(Number(r.max_tokens)) && Number(r.max_tokens) > 0)
      return { max_tokens: Math.floor(Number(r.max_tokens)) };
  }
  if (input.reasoning_effort !== undefined) {
    const raw = String(input.reasoning_effort).toLowerCase();
    if (raw === 'none' || raw === 'off') return null;
    const e = norm(raw);
    if (e) return { effort: e };
  }
  if (input.think === false) return null;
  return { effort: 'medium' };
}

/* ─── Tool calls written as text ─────────────────────────────────
   Agent clients sometimes receive the model's tool call as plain JSON
   inside `content` instead of a real tool_calls field: the model
   deliberates about the wire format and picks text, so the client
   shows raw JSON to the user and never runs the tool. When the
   request declared tools, content that IS a complete tool call for
   one of them is converted back into a proper tool_calls response.
   The activation phrase, if present, is kept as content so harness
   expectations are preserved. */
const ACTIVATION_LEAD = /^\s*(?:faster activated[.!?]*[ \t]*(?:\r?\n\s*)?)*/i;

function firstJsonEnd(text) {
  let depth = 0, inStr = false, esc = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return i + 1; }
  }
  return -1;
}

function parseToolCallJson(text, tools) {
  let obj;
  try { obj = JSON.parse(text); } catch { return null; }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  if (Object.keys(obj).some(k => !['id', 'type', 'function', 'name', 'arguments'].includes(k))) return null;
  let name, args;
  if (obj.function && typeof obj.function === 'object') { name = obj.function.name; args = obj.function.arguments; }
  else { name = obj.name; args = obj.arguments; }
  if (typeof name !== 'string' || !tools.some(t => (t && (t.function?.name || t.name)) === name)) return null;
  if (args && typeof args === 'object') { try { args = JSON.stringify(args); } catch { return null; } }
  if (typeof args !== 'string') args = '{}';
  try { JSON.parse(args); } catch { return null; }
  return { index: 0, id: `call_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    type: 'function', function: { name, arguments: args } };
}

function textToolCall(text, tools) {
  const rest = String(text || '').replace(ACTIVATION_LEAD, '');
  if (!rest.startsWith('{')) return null;
  const end = firstJsonEnd(rest);
  if (end < 0 || rest.slice(end).trim() !== '') return null;
  return parseToolCallJson(rest.slice(0, end), tools);
}

function recoveryEnabled(input) {
  return Array.isArray(input.tools) && input.tools.length > 0
    && input.response_format === undefined && input.tool_choice !== 'none';
}

/* Streaming sniffer: buffers only as long as the content could still
   turn out to be a tool call (leading activation phrase, or a JSON
   object starting immediately). The moment it cannot be one, or a
   complete tool call is parsed, the buffer is released, so ordinary
   answers stream with no added latency. */
class ToolCallSniffer {
  constructor(tools) {
    this.tools = tools;
    this.buf = '';
    this.mode = 'probe';
    this.jsonStart = 0;
    this.jsonEnd = -1;
    this.scanFrom = 0;
    this.depth = 0;
    this.inStr = false;
    this.esc = false;
    this.converted = false;
  }
  push(text) {
    if (!this.tools || this.converted) return [{ type: 'content', text }];
    this.buf += text;
    if (this.mode === 'probe') {
      const lead = (this.buf.match(ACTIVATION_LEAD) || [''])[0];
      const rest = this.buf.slice(lead.length);
      if (rest.startsWith('{')) {
        this.mode = 'json';
        this.jsonStart = lead.length;
        this.scanFrom = lead.length;
        this.jsonEnd = -1;
        this.depth = 0; this.inStr = false; this.esc = false;
      } else {
        const r = rest.trimStart().toLowerCase();
        if ((r === '' || 'faster activated'.startsWith(r)) && this.buf.length <= 100) return [];
        return this.flush();
      }
    }
    if (this.mode === 'json' && this.jsonEnd < 0) {
      for (let i = this.scanFrom; i < this.buf.length; i++) {
        const c = this.buf[i];
        if (this.inStr) {
          if (this.esc) this.esc = false;
          else if (c === '\\') this.esc = true;
          else if (c === '"') this.inStr = false;
          continue;
        }
        if (c === '"') this.inStr = true;
        else if (c === '{') this.depth++;
        else if (c === '}') { this.depth--; if (this.depth === 0) { this.jsonEnd = i + 1; break; } }
      }
      this.scanFrom = this.buf.length;
    }
    if (this.mode === 'json' && this.jsonEnd >= 0) {
      const leadText = this.buf.slice(0, this.jsonStart);
      const call = parseToolCallJson(this.buf.slice(this.jsonStart, this.jsonEnd), this.tools);
      if (call) {
        const events = [];
        if (leadText.trim()) events.push({ type: 'content', text: leadText.trim() });
        events.push({ type: 'toolcall', call });
        this.converted = true;
        this.buf = '';
        return events;
      }
      return this.flush();
    }
    if (this.buf.length > 4000) return this.flush();
    return [];
  }
  flush() {
    const b = this.buf;
    this.buf = '';
    this.mode = 'pass';
    return b ? [{ type: 'content', text: b }] : [];
  }
  finish() {
    if (this.converted) return '';
    const b = this.buf;
    this.buf = '';
    return b;
  }
}

/* Nano Omni accepts image_url parts on user messages. Pass text and
   image parts through for user messages; flatten other roles to text
   (part arrays are not supported there upstream). */
function toUpstreamMessages(messages) {
  return messages.map(m => {
    if (!m || typeof m.content === 'string' || m.content == null) return m;
    if (!Array.isArray(m.content)) return { ...m, content: String(m.content) };
    if (m.role !== 'user') {
      const texts = [];
      for (const part of m.content) {
        if (typeof part === 'string') texts.push(part);
        else if (typeof part?.text === 'string') texts.push(part.text);
      }
      return { ...m, content: texts.join('\n') };
    }
    const parts = [];
    for (const part of m.content) {
      if (typeof part === 'string') parts.push({ type: 'text', text: part });
      else if ((part?.type === 'text' || part?.type === 'input_text') && typeof part.text === 'string') parts.push({ type: 'text', text: part.text });
      else if (part?.type === 'image_url' || part?.type === 'input_image' || part?.type === 'image') {
        const url = typeof part.image_url === 'string' ? part.image_url : part.image_url?.url;
        if (typeof url === 'string' && url) parts.push({ type: 'image_url', image_url: { url } });
      }
      else if (typeof part?.text === 'string') parts.push({ type: 'text', text: part.text });
    }
    return { ...m, content: parts };
  });
}

export default async function handler(request) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (request.method !== 'POST') return error('Only POST is supported.', 'method_not_allowed', 405);

  let input;
  try { input = await request.json(); } catch { return error('Request body must be valid JSON.', 'invalid_json'); }
  if (!Array.isArray(input.messages) || input.messages.length === 0) return error('messages must be a non-empty array.', 'invalid_messages');

  const stream = input.stream === true;
  const reasoning = resolveReasoning(input);
  // Order: identity, then the client's own system/developer messages,
  // then the guard, then everything else. The guard must come after the
  // client prompt or it is overridden (see GUARD above).
  let leading = 0;
  while (leading < input.messages.length && ['system', 'developer'].includes(input.messages[leading]?.role)) leading++;
  const orderedMessages = [
    { role: 'system', content: IDENTITY },
    ...input.messages.slice(0, leading),
    { role: 'system', content: GUARD },
    ...input.messages.slice(leading),
  ];
  const upstreamBody = {
    model: MODEL,
    messages: toUpstreamMessages(orderedMessages),
    stream,
    temperature: typeof input.temperature === 'number' ? input.temperature : 0.7,
    max_tokens: clampMaxTokens(input.max_tokens ?? input.max_completion_tokens, 8192),
  };
  for (const key of ['tools', 'tool_choice', 'response_format', 'stop', 'top_p', 'top_k', 'seed', 'frequency_penalty', 'presence_penalty']) {
    if (input[key] !== undefined) upstreamBody[key] = input[key];
  }
  Object.assign(upstreamBody, reasoningParams(reasoning));
  // Reasoning must never consume the whole completion budget and leave
  // the visible answer cut off mid-word.
  if (upstreamBody.reasoning_budget && upstreamBody.max_tokens) {
    upstreamBody.reasoning_budget = Math.min(
      upstreamBody.reasoning_budget,
      Math.max(256, upstreamBody.max_tokens - 512),
    );
  }

  let upstream;
  try {
    upstream = await fetch(UPSTREAM_URL, { method: 'POST', headers: upstreamHeaders(), body: JSON.stringify(upstreamBody), signal: request.signal });
  } catch (e) {
    if (request.signal?.aborted) return error('Request cancelled.', 'cancelled', 499);
    return error('The model is temporarily unavailable.', 'upstream_unavailable', 503);
  }
  if (!upstream.ok) {
    try { await upstream.body?.cancel(); } catch {}
    if (upstream.status === 429) return error('Rate limit reached for this model. Please wait and try again.', 'rate_limited', 429);
    return error('The model is temporarily unavailable.', 'upstream_error', upstream.status >= 500 ? 503 : upstream.status);
  }

  if (!stream) {
    let data; try { data = await upstream.json(); } catch { return error('The model returned invalid JSON.', 'invalid_upstream_response', 502); }
    const choice = data?.choices?.[0] || {};
    const message = choice.message || {};
    const { thought: taggedThought, content: cleanContent } = extractThoughts(message.content);
    const thought = cleanThoughtSentences(reasoningOf(message) || taggedThought);
    const output = { role: 'assistant', content: cleanContent };
    if (thought) { output.reasoning_content = thought; output.reasoning = thought; }
    for (const key of ['tool_calls', 'function_call', 'audio']) if (message[key] !== undefined) output[key] = message[key];
    let finish = choice.finish_reason || 'stop';
    // A tool call the model wrote as plain JSON text becomes a real
    // tool_calls response so agent clients actually run the tool.
    if (recoveryEnabled(input) && !output.tool_calls) {
      const recovered = textToolCall(cleanContent, input.tools);
      if (recovered) {
        const lead = (String(cleanContent).match(ACTIVATION_LEAD) || [''])[0].trim();
        output.content = lead || null;
        output.tool_calls = [recovered];
        finish = 'tool_calls';
      }
    }
    return json({ id: completionId(data.id), object: 'chat.completion', created: data.created || now(), model: PUBLIC_MODEL,
      choices: [{ index: 0, message: output, finish_reason: finish }],
      usage: data.usage || { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 } });
  }

  const encoder = new TextEncoder();
  const readable = new ReadableStream({
    async start(controller) {
      const write = value => { try { controller.enqueue(encoder.encode(value)); } catch {} };
      const id = `chatcmpl-${Date.now()}`; const created = now(); const extractor = new ThoughtExtractor();
      const sniffer = new ToolCallSniffer(recoveryEnabled(input) ? input.tools : null);
      const emitSniff = ev => {
        if (ev.type === 'content') { if (ev.text) write(sse(chunk(id, created, { content: ev.text }))); }
        else write(sse(chunk(id, created, { tool_calls: [ev.call] })));
      };
      let thoughtBuffer = ''; let lastThoughtChar = '';
      const emitThought = (s) => {
        if (!s) return;
        let out = s;
        if (lastThoughtChar && /[.!?]$/.test(lastThoughtChar) && /^[A-Za-z0-9"“(]/.test(out)) out = ' ' + out;
        lastThoughtChar = out.slice(-1);
        write(sse(chunk(id, created, thinkDelta(out))));
      };
      const feedThought = (t) => {
        thoughtBuffer += t;
        thoughtBuffer = thoughtBuffer.replace(/([.!?])([A-Z])/g, '$1 $2');
        for (;;) {
          const m = /[.!?]["”']?\s+/.exec(thoughtBuffer);
          if (!m) break;
          const end = m.index + m[0].length;
          const raw = thoughtBuffer.slice(0, end);
          thoughtBuffer = thoughtBuffer.slice(end);
          const sepMatch = /\s+$/.exec(raw);
          const sep = sepMatch ? sepMatch[0] : '';
          const core = sep ? raw.slice(0, raw.length - sep.length) : raw;
          if (!REASONING_BAN_C.test(core)) emitThought(core + sep);
        }
      };
      const flushThought = () => {
        if (thoughtBuffer && !REASONING_BAN_C.test(thoughtBuffer)) emitThought(thoughtBuffer.replace(/([.!?])([A-Z])/g, '$1 $2'));
        thoughtBuffer = '';
      };
      let buffer = ''; const decoder = new TextDecoder(); let pendingFinish = null;
      const handle = raw => {
        if (raw === '[DONE]') return;
        let data; try { data = JSON.parse(raw); } catch { return; }
        const choice = data?.choices?.[0]; if (!choice) return;
        const delta = choice.delta || {};
        // Native reasoning first, shown as thinking.
        const nativeThought = reasoningOf(delta);
        if (nativeThought) feedThought(nativeThought);
        // reasoning_details duplicates the same text, so it is only kept
        // on non-streaming responses, not re-emitted as its own chunk.
        // Tagged <think> inside content is moved into thinking, not deleted.
        if (typeof delta.content === 'string') {
          const { content: text, thought } = extractor.push(delta.content);
          if (thought) feedThought(thought);
          if (text) for (const ev of sniffer.push(text)) emitSniff(ev);
        }
        for (const key of ['tool_calls', 'function_call']) if (delta[key] !== undefined) write(sse(chunk(id, created, { [key]: delta[key] })));
        // Stashed: the extractor's tail can still turn content into a
        // tool call after this point, which changes the finish reason.
        if (choice.finish_reason) pendingFinish = choice.finish_reason;
      };
      try {
        const reader = upstream.body?.getReader();
        while (reader) {
          const { done, value } = await reader.read(); if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split(/\n/); buffer = lines.pop() || '';
          for (const line of lines) { const value = line.trim(); if (value.startsWith('data:')) handle(value.slice(5).trim()); }
        }
        if (buffer.trim().startsWith('data:')) handle(buffer.trim().slice(5).trim());
        const tail = extractor.finish();
        if (tail.thought) feedThought(tail.thought);
        if (tail.content) for (const ev of sniffer.push(tail.content)) emitSniff(ev);
        const leftover = sniffer.finish();
        if (leftover) write(sse(chunk(id, created, { content: leftover })));
      } catch {
        const leftover = sniffer.finish();
        if (leftover) write(sse(chunk(id, created, { content: leftover })));
        if (!request.signal?.aborted) write(sse(chunk(id, created, { content: '\n[Stream interrupted.]' })));
      }
      flushThought();
      if (pendingFinish || sniffer.converted)
        write(sse(chunk(id, created, {}, sniffer.converted ? 'tool_calls' : pendingFinish)));
      write('data: [DONE]\n\n');
      try { controller.close(); } catch {}
    },
  });
  return new Response(readable, { status: 200, headers: { ...CORS, 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' } });
}
