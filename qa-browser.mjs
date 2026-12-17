import {readFile,writeFile,mkdir,readdir} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
import path from 'node:path';
import {embeddedJSON} from './core.mjs';
const root=path.dirname(fileURLToPath(import.meta.url)),qa=path.join(root,'.qa');
await mkdir(qa,{recursive:true});
const directories=(await readdir(path.join(root,'exports'))).sort().reverse();
let html;
for(const directory of directories){
  try {const manifest=JSON.parse(await readFile(path.join(root,'exports',directory,'manifest.json'),'utf8'));
    if(manifest.me._id==='qa-me'&&manifest.chats.some(c=>c.room._id==='qa-room')){html=await readFile(path.join(root,'exports',directory,'index.html'),'utf8');break;}
  }catch{}
}
if(!html)throw new Error('Run node --test first to generate the synthetic QA archive.');
const payload=/<script id="archive"[^>]*>([\s\S]*?)<\/script>/.exec(html);
const archive=JSON.parse(payload[1]),chat=archive.chats[0];
chat.messages.forEach(m=>{m.u.name=m.u._id==='qa-me'?'Alice Example':'Bob Person';});
for(let i=0;i<2105;i++)chat.messages.push({
  _id:'qa-bulk-'+i,rid:'qa-room',ts:new Date(Date.UTC(2024,0,2)+i*60000).toISOString(),msg:'Bulk message '+i,
  u:i%2?{_id:'qa-me',username:'alice',name:'Alice Example'}:{_id:'qa-bob',username:'bob',name:'Bob Person'},quotes:[],giphy:[],omittedAttachments:[]
});
html=html.replace(payload[1],()=>embeddedJSON(archive));
const nonce=/nonce="([^"]+)"/.exec(html)[1];
const script=[
'try {',
'const assert=(value,message)=>{if(!value)throw new Error(message);};',
'assert(document.querySelector(".overview-grid"),"Overview missing");',
'[...document.querySelectorAll(".chat-card")][0].click();',
'assert(document.querySelectorAll(".timeline .message").length===2000,"Default message batch is not 2000");',
'const timeline=document.querySelector(".timeline");',
'assert(timeline.scrollHeight-timeline.clientHeight-timeline.scrollTop<5,"Conversation did not open at the bottom");',
'assert([...timeline.querySelectorAll(".message")].at(-1).dataset.message==="qa-bulk-2104","Newest message is not at the bottom");',
'const size=document.querySelector("select");size.value="10000";size.dispatchEvent(new Event("change"));',
'assert(timeline.querySelectorAll(".message").length===2106,"Large message limit failed");',
'size.value="500";size.dispatchEvent(new Event("change"));',
'assert(timeline.querySelectorAll(".message").length===500,"Message limit selector failed");',
'document.querySelector(".load-older").click();',
'assert(timeline.querySelectorAll(".message").length===1000,"Older messages did not load above");',
'assert(timeline.scrollTop>0,"Loading older messages lost the scroll position");',
'size.value="all";size.dispatchEvent(new Event("change"));',
'assert(timeline.querySelectorAll(".message").length===2106,"All-message display failed");',
'assert(timeline.querySelector(".message").dataset.message==="root","Messages are not chronological");',
'const avatar=timeline.querySelector(".message.own .pseudo-avatar");',
'assert(avatar?.textContent==="AE","Author initials are missing");',
'const ownAvatars=[...timeline.querySelectorAll(".message.own .pseudo-avatar")];',
'assert(ownAvatars.every(a=>a.style.backgroundColor===avatar.style.backgroundColor),"Avatar colors are not stable");',
'assert(timeline.querySelector(".message:not(.own) .pseudo-avatar").style.backgroundColor!==avatar.style.backgroundColor,"Different users share the tested avatar color");',
'assert(!timeline.querySelector("details"),"Message details dropdown is still visible");',
'assert(document.querySelector(".message.own"),"Own message alignment missing");',
'assert(document.querySelector("blockquote"),"Quote markup missing");',
'[...document.querySelectorAll(".thread-button")].find(b=>b.textContent.startsWith("Open thread")).click();',
'assert(!document.querySelector(".thread-panel").hidden,"Thread panel did not open");',
'assert(document.querySelector(".thread-panel").textContent.includes("Thread search needle"),"Reply missing");',
'assert(document.querySelector(".thread-panel .message:not(.own)"),"Other author alignment missing");',
'const search=document.querySelector("input[type=search]");',
'search.value="needle";search.dispatchEvent(new Event("input"));',
'assert(document.querySelector(".timeline mark")?.textContent==="needle","Reply search did not highlight match");',
'assert(!window.injected,"Message content executed as HTML");',
'document.title="QA PASS";',
'} catch(e) {document.title="QA FAIL: "+e.message;}'
].join('\n');
html=html.replace('</body>','<script nonce="'+nonce+'">'+script+'</script></body>');
const input=path.join(qa,'viewer-check-'+Date.now()+'.html');await writeFile(input,html,{flag:'wx'});
const browser='C:/Program Files/Google/Chrome/Application/chrome.exe';
const args=['--headless','--disable-gpu','--no-first-run','--no-default-browser-check','--disable-background-networking',
  '--disable-breakpad','--disable-crash-reporter','--user-data-dir='+path.join(qa,'chrome-profile'),
  '--window-size=1440,1000','--virtual-time-budget=2000','--screenshot='+path.join(qa,'viewer.png'),'--dump-dom',pathToFileURL(input).href];
const child=spawn(browser,args,{windowsHide:true,stdio:['ignore','pipe','pipe']});
let stdout='',stderr='';child.stdout.on('data',b=>stdout+=b);child.stderr.on('data',b=>stderr+=b);
const timer=setTimeout(()=>child.kill(),30000);
child.on('error',e=>{clearTimeout(timer);console.error(e.message);process.exitCode=1;});
child.on('exit',code=>{
  clearTimeout(timer);
  const title=/<title>([^<]+)<\/title>/.exec(stdout)?.[1];
  console.log(title||'Browser returned no DOM');console.log('Screenshot: '+path.join(qa,'viewer.png'));
  if(title!=='QA PASS'){console.error(stderr.slice(-2000));process.exitCode=1;}
});