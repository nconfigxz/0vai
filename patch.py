import re
f='index.html'
s=open(f,encoding='utf-8',newline='').read()
def sub(a,b):
    global s
    assert s.count(a)==1,a; s=s.replace(a,b)
s,n=re.subn(r'[ \t]*<div class="rm-item" id="rm-(medium|rapid|max)"[^\n]*\n[^\n]*\n[ \t]*</div>\r?\n','',s); assert n==3,n
s,n=re.subn(r'[ \t]*<div class="rm-item selected" id="rm-default"[^\n]*\n[^\n]*\n[ \t]*</div>\r?\n','',s); assert n==1
sub('class="rm-item" id="rm-low"','class="rm-item selected" id="rm-low"')
s,n=re.subn(r'[ \t]*(default|medium|rapid|max): *\{ label:[^\n]*\n','',s); assert n==4,n
sub("?.label||'Default';","?.label||'Low';")
sub("?.effort||'medium';","?.effort||'low';")
sub("reasoningLevel:'default'","reasoningLevel:'low'")
sub('<div>string</div><div>medium</div>','<div>string</div><div>low</div>')
sub('<code>low</code> | <code>medium</code> | <code>high</code>.','<code>none</code> | <code>low</code> | <code>high</code>.')
s,n=re.subn(r'<code>medium</code></div><div>Balanced\. Recommended for most tasks\.','<code>none</code></div><div>No thinking. Instant answers.',s); assert n==1
open(f,'w',encoding='utf-8',newline='').write(s)
p='api/v1/chat/model.js'
m=open(p).read(); a="['low', 'medium', 'high', 'xhigh', 'max']"; assert a in m
open(p,'w').write(m.replace(a,"['none', 'low', 'high']"))
