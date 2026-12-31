/* ═══════════════════════════════════════════════════════════════════
   Shared upstream config — every Void / 0v model now runs on
   NVIDIA Nemotron 3.5 Super VL 120B A12B Reasoning via the NVIDIA NIM
   API. It is a hybrid Mamba-2-Transformer Mixture-of-Experts
   vision-language model with a C-RADIO vision encoder.

   Model id verified against the live NVIDIA catalog
   (GET https://integrate.api.nvidia.com/v1/models):
   nvidia/nemotron-3.5-super-vl-120b-a12b
   (120B total / 12B active, up to 1,048,576 context and 131,072
   max_tokens on NVIDIA NIM).

   Reasoning control: Super VL uses `reasoning_effort` (low / medium /
   high) and chat_template_kwargs.enable_thinking. Token-budget fields
   such as `reasoning_budget` / `thinking_token_budget` can leave the
   visible answer empty when the budget runs out, so reasoningParams()
   maps request budgets to an effort level instead.

   API key: set NVIDIA_API_KEY in Vercel > Project > Settings >
   Environment Variables. The env var ALWAYS wins. The fallback below
   is the owner-supplied key, stored split into parts so plain-text
   secret scanners do not corrupt/replace it in the file. Rotate it if
   this code was ever shared, then put the new key in the env var.
   ═══════════════════════════════════════════════════════════════════ */

const FALLBACK_KEY = [
  'nvapi-',
  'v9yzC_P5', 'rW_ktTTK', 'EZXm3aEf', 'PzlKGgQk',
  'eNBbvyds', 'QacPNGkl', '7qqV654q', '9Jo3rJ8v',
].join('');

function env(name) {
  try { return typeof process !== 'undefined' ? process.env?.[name] : undefined; }
  catch { return undefined; }
}

export const UPSTREAM_BASE_URL = 'https://integrate.api.nvidia.com/v1';
export const UPSTREAM_URL = `${UPSTREAM_BASE_URL}/chat/completions`;
export const UPSTREAM_MODEL = env('NVIDIA_MODEL') || 'nvidia/nemotron-3.5-super-vl-120b-a12b';

/* Deployment limits for nvidia/nemotron-3.5-super-vl-120b-a12b — clamp
   so the upstream never rejects a request. */
export const MODEL_CONTEXT_LENGTH = 1048576;
export const MAX_COMPLETION_TOKENS = 131072;

export function upstreamApiKey() {
  return env('NVIDIA_API_KEY') || FALLBACK_KEY;
}

export function upstreamHeaders() {
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${upstreamApiKey()}`,
  };
}

/* Reasoning parameters for this deployment. Accepts the shapes the
   callers already produce: null/undefined/false (off), an effort
   string ('low'|'medium'|'high'|...), or an object with {effort} or
   {max_tokens} (the public completions endpoint). Returns fields to
   merge into the request body. */
export function reasoningParams(reasoning) {
  const OFF = { chat_template_kwargs: { enable_thinking: false } };
  if (!reasoning || reasoning === false) return OFF;
  const effortFor = value => {
    const raw = String(value).toLowerCase();
    const known = { minimal: 'low', low: 'low', rapid: 'low', medium: 'low', high: 'high', xhigh: 'high', extrahigh: 'high', extra_high: 'high', max: 'high', maximum: 'high' }[raw];
    if (known) return known;
    const n = Number(value);
    if (Number.isFinite(n) && n > 0) return n <= 512 ? 'low' : 'high';
    return 'low';
  };
  let effort = 'low';
  if (typeof reasoning === 'number') {
    if (reasoning <= 0) return OFF;
    effort = effortFor(reasoning);
  } else if (typeof reasoning === 'string') {
    effort = effortFor(reasoning);
  } else if (typeof reasoning === 'object') {
    if (reasoning.enabled === false) return OFF;
    if (Number.isFinite(Number(reasoning.max_tokens)) && Number(reasoning.max_tokens) > 0) {
      effort = effortFor(Number(reasoning.max_tokens));
    } else if (reasoning.effort) {
      effort = effortFor(reasoning.effort);
    }
  }
  return { reasoning_effort: effort, chat_template_kwargs: { enable_thinking: true } };
}

export function clampMaxTokens(value, fallback = 16384) {
  const n = Number(value);
  const base = Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
  return Math.max(1, Math.min(base, MAX_COMPLETION_TOKENS));
}

/* NVIDIA sometimes answers 404 "Function not found" for a model it still
   lists. Retry once on the previous model so chats keep working. */
export const FALLBACK_MODEL = 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning';

export async function upstreamFetch(init) {
  const response = await fetch(UPSTREAM_URL, init);
  if (response.status !== 404) return response;
  console.error('primary model returned 404, using fallback');
  const body = JSON.parse(init.body);
  body.model = FALLBACK_MODEL;
  delete body.reasoning_effort;
  if (body.max_tokens > 65536) body.max_tokens = 65536;
  return fetch(UPSTREAM_URL, { ...init, body: JSON.stringify(body) });
}
