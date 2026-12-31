import re
def edit(f,pat,new,count):
    s=open(f,encoding='utf-8',newline='').read()
    s,n=re.subn(pat,lambda m:new(m),s); assert n==count,(f,n)
    open(f,'w',encoding='utf-8',newline='').write(s)
u='api/_upstream.js'
open(u,'a').write('''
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
''')
for f in ['api/v1/chat/completions.js','api/chat.js','api/reply.js']:
    edit(f,r'fetch\(UPSTREAM_URL, ',lambda m:'upstreamFetch(',1)
    edit(f,r"(import \{ )UPSTREAM_URL, ([^}]*?)( \} from '[./]*_upstream\.js';)",lambda m:m[1]+'upstreamFetch, '+m[2]+m[3],1)
