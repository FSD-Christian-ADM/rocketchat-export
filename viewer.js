(() => {
'use strict';
const archive=JSON.parse(document.getElementById('archive').textContent);
const mount=document.getElementById('viewer');
const DEFAULT_LIMIT=2000;
let pageSize=DEFAULT_LIMIT;
let current=null,query='',limit=DEFAULT_LIMIT,threadStack=[],index=new Map(),children=new Map();
const el=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined&&text!==null)e.textContent=String(text);if(cls)e.className=cls;return e;};
const button=(text,fn,cls)=>{const b=el('button',text,cls);b.type='button';b.onclick=fn;return b;};
const emojiGlyph = name => ({
  smile:'😄',smiley:'😃',grin:'😁',joy:'😂',laughing:'😆',sweat_smile:'😅',wink:'😉',blush:'😊',
  heart:'❤️',heart_eyes:'😍',thumbsup:'👍','+1':'👍',thumbsdown:'👎','-1':'👎',wave:'👋',clap:'👏',
  tada:'🎉',rocket:'🚀',fire:'🔥',eyes:'👀',thinking:'🤔',thinking_face:'🤔',white_check_mark:'✅',
  heavy_check_mark:'✔️',x:'❌',warning:'⚠️',pray:'🙏',raised_hands:'🙌',ok_hand:'👌',100:'💯',
  sob:'😭',cry:'😢',sunglasses:'😎',slightly_smiling_face:'🙂',neutral_face:'😐',laugh:'😆',
  open_mouth:'😮',confused:'😕',scream:'😱',angry:'😠',rage:'😡',poop:'💩',laughing_cat:'😹'
}[String(name).replace(/^:|:$/g,'')] || name);
const date=s=>{const d=new Date(s);return Number.isNaN(d.valueOf())?'Unknown time':d.toLocaleString(undefined,{dateStyle:'medium',timeStyle:'medium'});};
const safeURL=s=>{try{const u=new URL(s);return ['https:','http:'].includes(u.protocol)?u.href:null;}catch{return null;}};
function link(text,url) {const a=el('a',text);a.href=url;a.target='_blank';a.rel='noopener noreferrer';return a;}
function highlight(text) {
  const fragment=document.createDocumentFragment(),value=String(text||'');
  if(!query){fragment.append(document.createTextNode(value));return fragment;}
  const lower=value.toLowerCase(),needle=query.toLowerCase();let pos=0,hit;
  while((hit=lower.indexOf(needle,pos))!==-1) {fragment.append(document.createTextNode(value.slice(pos,hit)),el('mark',value.slice(hit,hit+needle.length)));pos=hit+needle.length;}
  fragment.append(document.createTextNode(value.slice(pos)));return fragment;
}
function inline(container,text) {
  // Render a bounded Markdown subset using DOM nodes. No message HTML is interpreted.
  const pattern=/(`[^`\n]+`|\*\*[^*\n]+\*\*|\*[^*\n]+\*|\[[^\]\n]+\]\(https?:\/\/[^\s)]+\)|https?:\/\/[^\s<>]+)/g;
  let start=0;
  for(const hit of text.matchAll(pattern)){
    container.append(highlight(text.slice(start,hit.index)));
    const v=hit[0];let item;
    if(v.startsWith('`'))item=el('code',v.slice(1,-1));
    else if(v.startsWith('**'))item=el('strong',v.slice(2,-2));
    else if(v.startsWith('*'))item=el('em',v.slice(1,-1));
    else {const md=/^\[([^\]]+)\]\((.+)\)$/.exec(v),url=safeURL(md?md[2]:v);item=url?link(md?md[1]:v,url):el('span',v);}
    const t=item.textContent;item.replaceChildren(highlight(t));container.append(item);start=hit.index+v.length;
  }
  container.append(highlight(text.slice(start)));
}
function markdown(text) {
  const body=el('div',null,'body');let code=null;
  for(const line of String(text||'').split('\n')){
    if(line.startsWith('```')){if(code){body.append(code);code=null;}else code=el('pre');continue;}
    if(code){code.append(highlight(line+'\n'));continue;}
    const quote=/^\s*>\s?(.*)$/.exec(line);
    const p=el(quote?'blockquote':'p');inline(p,quote?quote[1]:line);if(!line)p.append(el('br'));body.append(p);
  }
  if(code)body.append(code);return body;
}
function descendants(id) {
  const output=[],seen=new Set([id]),pending=[...(children.get(id)||[])];
  while(pending.length){const m=pending.pop();if(seen.has(m._id))continue;seen.add(m._id);output.push(m);pending.push(...(children.get(m._id)||[]));}
  return output.sort((a,b)=>String(a.ts).localeCompare(String(b.ts)));
}
function topParent(m) {
  const seen=new Set();while(m.tmid&&!seen.has(m._id)){seen.add(m._id);if(!index.has(m.tmid))return m.tmid;m=index.get(m.tmid);}return m._id;
}
function searchable(m) {
  return [m.msg,m.u?.username,m.u?.name,m.t,JSON.stringify(m.quotes),JSON.stringify(m.richContent),JSON.stringify(m.reactions),JSON.stringify(m.omittedAttachments)].join(' ').toLowerCase();
}
function message(m,inThread=false) {
  const own=m.u?._id===archive.me._id,wrapper=el('article',null,'message'+(own?' own':'')+(m.t?' system':''));
  wrapper.dataset.message=m._id;
  const bubble=el('div',null,'bubble'),author=el('div',null,'author');
  const name=m.u?.name||m.u?.username||'System';
  if(current.room.t!=='d'||current.room.uids?.length>2){
    const identity=m.u?._id||m.u?.username||name;
    let hash=2166136261;for(const ch of identity)hash=Math.imul(hash^ch.codePointAt(0),16777619);
    const words=name.trim().split(/[\s._-]+/u).filter(Boolean);
    const initials=(words.length>1?Array.from(words[0])[0]+Array.from(words.at(-1))[0]:Array.from(words[0]||'?').slice(0,2).join('')).toLocaleUpperCase();
    const avatar=el('span',initials,'pseudo-avatar');avatar.style.backgroundColor='hsl('+((hash>>>0)%360)+' 42% 33%)';avatar.title=name;avatar.setAttribute('aria-hidden','true');
    author.append(avatar);
  }
  author.append(el('span',name));bubble.append(author);
  if(m.t)bubble.append(el('small','Type: '+m.t));
  if(m.e2e||m.t==='e2e')bubble.append(el('div','Encrypted message — plaintext may be unavailable.','attachment'));
  for(const q of m.quotes||[]){
    const quote=el('blockquote',null,'quote');quote.append(el('strong',q.author||'Quoted message'),el('br'),highlight(q.text));
    bubble.append(quote);
  }
  bubble.append(markdown(m.msg|| (m.t==='rm'?'Message deleted':'') ));
  for(const a of m.omittedAttachments||[])bubble.append(el('div','Attachment omitted · '+a.name+' · '+a.type,'attachment'));
  for(const [emoji,reaction] of Object.entries(m.reactions||{})){
    const users=reaction.usernames||[];
    const pill=el('span',emojiGlyph(emoji)+' '+(users.length||reaction.count||0),'reaction');pill.title=emoji+' · '+users.join(', ');bubble.append(pill);
  }
  for(const g of m.giphy||[]){
    const url=safeURL(g);if(!url)continue;
    const u=new URL(url);
    if(u.protocol!=='https:'||!(u.hostname==='giphy.com'||u.hostname.endsWith('.giphy.com')))continue;
    if(u.pathname.endsWith('.gif'))bubble.append(button('Load external Giphy GIF',e=>{
      const img=el('img',null,'giphy');img.alt='External Giphy GIF';img.referrerPolicy='no-referrer';img.src=url;e.currentTarget.replaceWith(img);
    },'thread-button'));
    else bubble.append(link('Open external Giphy resource ↗',url));
  }
  const count=descendants(m._id).length;
  if(count&&!(inThread&&threadStack[threadStack.length-1]===m._id))bubble.append(button((inThread?'Open subthread':'Open thread')+' · '+count+' replies',()=>openThread(m._id,inThread),'thread-button'));
  if(m.tmid&&!inThread)bubble.append(button('Reply · view in thread',()=>openThread(topParent(m),false,m._id),'thread-button'));
  // Full metadata remains in JSON; the messenger view shows message content only.
  wrapper.append(bubble,el('div',date(m.ts)+(m.editedAt?' · edited '+date(m.editedAt):'')+(m.pinned?' · pinned':'')+(m.starred?.length?' · starred':''),'message-meta'));
  return wrapper;
}
const layout=el('div',null,'archive'),nav=el('nav',null,'archive-nav'),shell=el('main',null,'chat-shell');
nav.setAttribute('aria-label','Archived conversations');layout.append(nav,shell);mount.append(layout);
function navigation() {
  nav.replaceChildren(el('h2','RC / ARCHIVE'),el('small',archive.chats.length+' conversations · '+date(archive.exportedAt)),button('All conversations',overview,'nav-item'+(!current?' active':'')));
  for(const category of ['Direct messages','Public rooms','Private rooms','Team chats','Discussions']){
    const chats=archive.chats.filter(c=>c.room.category===category);if(!chats.length)continue;
    nav.append(el('div',category,'nav-label'));
    for(const chat of chats){
      const b=button('',()=>choose(chat),'nav-item'+(current===chat?' active':''));b.append(el('span',chat.room.label),el('small',chat.messages.length+' messages'+(!chat.complete?' · incomplete':'')));nav.append(b);
    }
  }
}
function overview() {
  current=null;navigation();shell.replaceChildren();const scroll=el('div',null,'timeline'),body=el('div',null,'overview');
  body.append(el('span','YOUR CONVERSATIONS, PRESERVED.','eyebrow'),el('h1','Your workspace archive.'),el('p','Choose a conversation to browse its messages and threads. Search includes replies and nested threads. All dates display in your local timezone.'));
  const warnings=[...(archive.discoveryWarnings||[]),...archive.results.filter(r=>r.error).map(r=>r.name+': '+r.error)];
  if(warnings.length)body.append(el('div','Export warnings\n'+warnings.join('\n'),'overview-note error'));
  const grid=el('div',null,'overview-grid');
  for(const chat of archive.chats){
    const b=button('',()=>choose(chat),'chat-card');b.append(el('small',chat.room.category),el('strong',chat.room.label),el('small',chat.messages.length+' messages'+(!chat.complete?' · incomplete':'')));grid.append(b);
  }
  body.append(grid,el('div','Attachments and avatars are omitted. External Giphy GIFs load only when requested. Your token is never part of this archive.\nOnly API-visible messages are available; deleted content and earlier edits may be unavailable.','overview-note'));
  if(!archive.chats.length)body.append(el('p','No non-empty conversations were exported. Empty chats are skipped; check any warnings above.'));
  scroll.append(body);shell.append(scroll);
}
let timeline,threadHost,searchSummary;
function choose(chat) {
  current=chat;query='';limit=pageSize;threadStack=[];index=new Map(chat.messages.map(m=>[m._id,m]));children=new Map();
  for(const m of chat.messages)if(m.tmid){if(!children.has(m.tmid))children.set(m.tmid,[]);children.get(m.tmid).push(m);}
  navigation();shell.replaceChildren();
  const head=el('header',null,'chat-head');head.append(button('← Chats',overview,'mobile-home'));
  const title=el('div');title.append(el('h2',chat.room.label),el('small',chat.room.category+' · '+chat.messages.length+' messages'));head.append(title);
  const search=el('input');search.type='search';search.placeholder='Search messages, people, and threads…';search.setAttribute('aria-label','Search entire conversation');
    search.oninput=()=>{query=search.value.trim();limit=pageSize;renderTimeline('bottom');if(threadStack.length)renderThread();};
  const sizeLabel=el('label',null,'display-limit');sizeLabel.append(el('span','Messages'));
  const size=el('select');size.setAttribute('aria-label','Messages displayed at once');
  for(const [value,label] of [[500,'500'],[2000,'2,000'],[10000,'10,000'],['all','All']]){const option=el('option',label);option.value=String(value);size.append(option);}
  size.value=pageSize===Infinity?'all':String(pageSize);
  size.onchange=()=>{pageSize=size.value==='all'?Infinity:Number(size.value);limit=pageSize;renderTimeline('bottom');};
  sizeLabel.append(size);head.append(sizeLabel,search);
  const work=el('div',null,'chat-work');timeline=el('section',null,'timeline');timeline.setAttribute('aria-label','Messages');
  threadHost=el('aside',null,'thread-panel');threadHost.hidden=true;threadHost.setAttribute('aria-label','Thread replies');work.append(timeline,threadHost);shell.append(head,work);renderTimeline('bottom');
}
function renderTimeline(position='preserve') {
  const previousHeight=timeline.scrollHeight,previousTop=timeline.scrollTop;
  timeline.replaceChildren();
  if(!current.complete||(current.warnings||[]).length)timeline.append(el('div','Incomplete conversation: '+(current.warnings||[]).join('; '),'overview-note error'));
  if(current.notices?.length){
    const notes=el('details',null,'overview-note');notes.append(el('summary',current.notices.length+' thread recovery / availability notes'),el('p',current.notices.join('\n')));timeline.append(notes);
  }
  const hits=current.messages.filter(m=>!query||searchable(m).includes(query.toLowerCase()));
  const visible=(query?hits:current.messages.filter(m=>!m.tmid||!index.has(m.tmid))).slice().sort((a,b)=>String(a.ts).localeCompare(String(b.ts))||a._id.localeCompare(b._id));
  const start=Math.max(0,visible.length-limit);
  timeline.append(el('div',(query?hits.length+' matching messages (including thread replies)':visible.length+' top-level messages · replies open in the sidebar')+' · showing '+(visible.length-start).toLocaleString(),'summary-line'));
  if(start>0)timeline.append(button('Load older messages ('+start.toLocaleString()+' remaining)',()=>{limit+=pageSize;renderTimeline('older');},'load-older'));
  if(!visible.length)timeline.append(el('p','No messages found.','empty'));
  for(const m of visible.slice(start))timeline.append(message(m));
  if(position==='bottom')timeline.scrollTop=timeline.scrollHeight;
  else if(position==='older')timeline.scrollTop=previousTop+timeline.scrollHeight-previousHeight;
  else timeline.scrollTop=previousTop;
}
function openThread(id,nested=false,focus=null) {
  if(nested&&threadStack[threadStack.length-1]!==id)threadStack.push(id);else if(!nested)threadStack=[id];
  threadHost.hidden=false;renderThread();
  if(focus)requestAnimationFrame(()=>[...threadHost.querySelectorAll('[data-message]')].find(e=>e.dataset.message===focus)?.scrollIntoView({block:'center'}));
}
function renderThread() {
  threadHost.replaceChildren();const id=threadStack[threadStack.length-1],root=index.get(id),header=el('header');
  if(threadStack.length>1)header.append(button('←',()=>{threadStack.pop();renderThread();}));
  header.append(el('strong',threadStack.length>1?'Subthread':'Thread'),button('Close',()=>{threadHost.hidden=true;threadStack=[];}));threadHost.append(header);
  const body=el('div',null,'thread-content');
  if(root)body.append(message(root,true));else body.append(el('p','Parent message is unavailable.','overview-note'));
  const replies=children.get(id)||[];body.append(el('p',replies.length+' direct replies','summary-line'));
  for(const m of replies)body.append(message(m,true));
  if(!replies.length)body.append(el('p','No replies available.','empty'));
  threadHost.append(body);body.scrollTop=body.scrollHeight;
}
overview();
})();