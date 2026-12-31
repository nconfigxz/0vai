export const config = { runtime: 'edge' };

const CORS_HEADERS = {
  'Access-Control-Allow-Origin':  '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, api-key, x-api-key, X-Api-Key, Api-Key',
};

const MODEL = {
  id:           'void-v1-flash',
  object:       'model',
  created:      1777939200,
  owned_by:     '0vai',
  powered_by:   'Void',
  name:         'Void V1 Flash',
  display_name: 'Void V1 Flash',
  description:  '120B hybrid MoE vision-language reasoning model (12B active per token, 1M context) created by 0vai, powered by Void.',
  icon_url:     'https://0vai.vercel.app/ico.webp',
  type:         'chat',

  architecture: {
    modality:          'text+image+video->text',
    tokenizer:         'Other',
    instruct_type:     'none',
    num_parameters:    120000000000,  // 120B total (Nemotron 3.5 Super VL)
    active_parameters: 12000000000,   // ~12B active (MoE)
  },

  // Limits match the real upstream (Nemotron 3.5 Super VL
  // Reasoning on NVIDIA NIM): 1,048,576 context, 131,072 max completion.
  // Name and identity above are unchanged.
  top_provider: {
    context_length:        1048576,
    max_completion_tokens: 131072,
    is_moderated:          false,
  },

  context_length:        1048576,
  context_window:        1048576,
  max_output_tokens:     131072,
  max_completion_tokens: 131072,
  max_tokens:            131072,

  supported_parameters: [
    'reasoning_effort', 'reasoning', 'include_reasoning', 'reasoning_budget', 'max_tokens',
    'temperature', 'top_p', 'stream', 'tools', 'tool_choice', 'response_format',
  ],

  capabilities: {
    reasoning: true, reasoning_effort: true,
    vision: true, video_input: true,
    reasoning_effort_levels: ['low', 'medium', 'high', 'xhigh', 'max'],
    thinking: true, tools: true, streaming: true,
    function_calling: true, parallel_tool_calls: true,
  },

  favicon_url:  'https://0vai.vercel.app/ico.webp',
  logo_url:     'https://0vai.vercel.app/ico.webp',

  pricing: { prompt: '0', completion: '0', image: '0', request: '0' },
  per_request_limits: null,
};

export default function handler(req) {
  if (req.method === 'OPTIONS')
    return new Response(null, { status: 204, headers: CORS_HEADERS });

  if (req.method !== 'GET' && req.method !== 'POST')
    return new Response(
      JSON.stringify({ error: { message: 'Method not allowed', type: 'api_error', code: 405 } }),
      { status: 405, headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' } },
    );

  return new Response(JSON.stringify({ object: 'list', data: [MODEL] }), {
    status:  200,
    headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
  });
}
