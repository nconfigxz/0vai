export const config = { runtime: 'edge' };

import handler from './completions.js';

export default async function (request) {
  if (request.method !== 'POST') return handler(request);
  let stream = false;
  try { stream = (await request.clone().json()).stream === true; } catch {}
  if (!stream) return handler(request);

  const encoder = new TextEncoder();
  const body = new ReadableStream({
    async start(controller) {
      const write = (text) => { try { controller.enqueue(encoder.encode(text)); } catch {} };
      write(': ping\n\n');
      const ping = setInterval(() => write(': ping\n\n'), 10000);
      try {
        const response = await handler(request);
        clearInterval(ping);
        if (!response.ok) {
          const error = await response.json();
          write(`data: ${JSON.stringify(error)}\n\ndata: [DONE]\n\n`);
        } else {
          const reader = response.body.getReader();
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            controller.enqueue(value);
          }
        }
      } catch {
        write('data: {"error":{"message":"The model is temporarily unavailable.","code":"upstream_error"}}\n\n');
      }
      clearInterval(ping);
      try { controller.close(); } catch {}
    },
  });
  return new Response(body, { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', 'Access-Control-Allow-Origin': '*' } });
}
