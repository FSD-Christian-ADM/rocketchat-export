const $ = s => document.querySelector(s);
let rooms = [], selected = new Set(), busy = false;
function node(tag,text,cls) { const e=document.createElement(tag);if(text)e.textContent=text;if(cls)e.className=cls;return e; }
function notice(text,error=false) {$('#notice').textContent=text;$('#notice').className=error?'notice error':'notice';}
async function api(route,data) {
  const res=await fetch(route,data===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
  const json=await res.json();if(!res.ok)throw new Error(json.error || 'Request failed');return json;
}
function draw() {
  const holder=$('#groups');holder.replaceChildren();
  const query=$('#room-filter').value.toLowerCase();
  for(const category of ['Direct messages','Public rooms','Private rooms','Team chats','Discussions']) {
    const all=rooms.filter(r=>r.category===category), shown=all.filter(r=>(r.label+' '+(r.teamName||'')).toLowerCase().includes(query));
    if(!all.length)continue;
    const section=node('section',null,'room-group'),head=node('label',null,'group-heading'),check=node('input');
    check.type='checkbox';check.disabled=busy;check.checked=all.every(r=>selected.has(r._id));check.indeterminate=!check.checked&&all.some(r=>selected.has(r._id));
    check.addEventListener('change',()=>{all.forEach(r=>check.checked?selected.add(r._id):selected.delete(r._id));draw();});
    head.append(check,node('strong',category),node('span',String(all.length),'count'));section.append(head);
    for(const r of shown) {
      const row=node('label',null,'room-row'),input=node('input');input.type='checkbox';input.checked=selected.has(r._id);input.disabled=busy;
      input.addEventListener('change',()=>{input.checked?selected.add(r._id):selected.delete(r._id);draw();});
      const description=node('span');description.append(node('span',r.label),node('small',[r.teamName,r.archived?'Archived':null,r.t==='d'&&r.uids?.length>2?'Group DM':null].filter(Boolean).join(' · ')));
      row.append(input,node('span',r.t==='d'?'◉':r.prid?'↳':'#','room-icon'),description);section.append(row);
    }
    if(!shown.length)section.append(node('p','No matching conversations.','hint'));
    holder.append(section);
  }
  $('#selected-count').textContent=selected.size+' of '+rooms.length+' conversations selected';
  $('#export').disabled=busy||!selected.size;
}
$('#connect-form').addEventListener('submit',async e=>{
  e.preventDefault();const button=$('#connect-button');button.disabled=true;notice('Connecting and finding your conversations…');
  try {
    const form=new FormData(e.target),data=await api('/api/connect',Object.fromEntries(form));
    e.target.elements.token.value='';rooms=data.rooms;selected=new Set();$('#selection').hidden=false;e.target.hidden=true;
    const identity=$('#identity');identity.hidden=false;identity.replaceChildren(node('p','Connected as '+(data.me.name||data.me.username)));
    const disconnect=node('button','Disconnect');disconnect.type='button';
    disconnect.onclick=async()=>{try{await api('/api/disconnect',{});location.reload();}catch(err){notice(err.message,true);}};
    identity.append(disconnect);
    notice(data.warnings.length?'Discovery warnings: '+data.warnings.join('; '):'Connected. Choose what you would like to keep.',!!data.warnings.length);draw();
  }catch(err){notice(err.message,true);}finally{button.disabled=false;}
});
$('#room-filter').oninput=draw;
$('#select-all').onclick=()=>{if(!busy){rooms.forEach(r=>selected.add(r._id));draw();}};
$('#select-none').onclick=()=>{if(!busy){selected.clear();draw();}};
$('#export').onclick=async()=>{
  busy=true;draw();$('#progress').hidden=false;$('#results').replaceChildren();$('#job-title').textContent='Building your archive';
  try {
    const {id}=await api('/api/export',{ids:[...selected]});
    while(true) {
      const job=await api('/api/jobs/'+id);$('#meter').max=job.total;$('#meter').value=job.done;
      $('#job-detail').textContent=job.done+' / '+job.total+' · '+job.current+' · '+job.detail;
      if(job.state!=='running'){
        $('#job-title').textContent=job.state==='complete'?'Your archive is ready':job.state==='failed'?'Export failed':'Archive ready — review warnings';
        const result=$('#results');result.append(node('p',job.directory||''));
        if(job.url){const link=node('a','Open archive ↗','button primary');link.href=job.url;link.target='_blank';link.rel='noopener';result.append(link);}
        for(const r of job.results) {
          const line=node('p',r.name+': '+(r.error||(r.skipped?'Skipped — no messages':r.count+' messages'+(r.complete?'':' · incomplete'))));
          if(r.filename){const link=node('a','Download JSON');link.href='/exports/'+id+'/'+encodeURIComponent(r.filename);link.download=r.filename;line.append(document.createTextNode(' · '),link);}
          result.append(line);if(r.notices?.length)result.append(node('p',r.notices.length+' thread recovery / availability notes included in the archive.','hint'));for(const warning of r.warnings||[])result.append(node('p',warning,'hint error'));
        }
        break;
      }
      await new Promise(resolve=>setTimeout(resolve,900));
    }
  }catch(err){notice(err.message,true);$('#job-title').textContent='Export interrupted';}
  finally{busy=false;draw();}
};