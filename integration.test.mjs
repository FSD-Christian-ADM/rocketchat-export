import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {readFile,readdir} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root=path.dirname(fileURLToPath(import.meta.url));
test('local server: credentials, selection, archive generation, access controls',async t=>{
  const samples=[
    {_id:'root',rid:'qa-room',ts:'2024-01-01T10:00:00Z',msg:'Hello **archive**\n> Quoted text',u:{_id:'qa-me',username:'alice'},tcount:1,reactions:{':wave:':{usernames:['bob']}}},
    {_id:'reply',rid:'qa-room',ts:'2024-01-01T11:00:00Z',msg:'Thread search needle </script><script>window.injected=true</script>',u:{_id:'qa-bob',username:'bob'},tmid:'root'}
  ];
  const mock=http.createServer((req,res)=>{
    assert.equal(req.headers['x-auth-token'],'qa-only-token');assert.equal(req.headers['x-user-id'],'qa-me');
    const url=new URL(req.url,'http://localhost'),endpoint=url.pathname.split('/').pop();let data;
    if(endpoint==='me')data={_id:'qa-me',username:'alice',name:'Alice'};
    else if(endpoint==='subscriptions.get')data={update:[{rid:'qa-room',t:'c',name:'QA fixture'},{rid:'qa-empty',t:'c',name:'Empty fixture'}]};
    else if(endpoint==='rooms.get')data={update:[{_id:'qa-room',t:'c',name:'QA fixture'},{_id:'qa-empty',t:'c',name:'Empty fixture'}]};
    else if(endpoint==='channels.history')data=url.searchParams.get('roomId')==='qa-empty'?{messages:[],total:0}:{messages:samples,total:2};
    else if(endpoint==='chat.getThreadMessages')data={messages:[samples[1]],total:1};
    else data={[endpoint==='teams.list'?'teams':endpoint==='im.list'?'ims':endpoint==='groups.list'?'groups':'channels']:[],total:0};
    res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({...data,success:true}));
  });
  mock.listen(0,'127.0.0.1');await once(mock,'listening');
  const probe=http.createServer();probe.listen(0,'127.0.0.1');await once(probe,'listening');const port=probe.address().port;await new Promise(r=>probe.close(r));
  const app=spawn(process.execPath,['server.mjs'],{cwd:root,env:{...process.env,RC_EXPORT_PORT:String(port)},stdio:['ignore','pipe','pipe']});
  t.after(()=>{app.kill();mock.close();});
  await Promise.race([once(app.stdout,'data'),once(app,'exit').then(()=>{throw new Error('Server exited before startup');}),new Promise((_,reject)=>{const timer=setTimeout(()=>reject(new Error('Startup timed out')),10000);timer.unref();})]);
  const base='http://127.0.0.1:'+port;
  assert.equal((await fetch(base)).status,200);
  assert.equal((await fetch(base+'/app.js')).status,200);
  assert.equal((await fetch(base+'/api/jobs/abc')).status,401);
  assert.equal((await fetch(base+'/api/connect',{method:'POST',headers:{Origin:'https://untrusted.example'}})).status,403);
  const connected=await fetch(base+'/api/connect',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url:'http://127.0.0.1:'+mock.address().port,token:'qa-only-token',userId:'qa-me'})});
  assert.equal(connected.status,200);
  const cookie=connected.headers.get('set-cookie').split(';')[0],discovery=await connected.json();
  assert.ok(discovery.rooms.some(r=>r._id==='qa-room'));
  assert.ok(!JSON.stringify(discovery).includes('qa-only-token'));
  const started=await fetch(base+'/api/export',{method:'POST',headers:{Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify({ids:['qa-room','qa-empty']})});
  assert.equal(started.status,202);const {id}=await started.json();
  let job;
  for(let i=0;i<100;i++){
    const res=await fetch(base+'/api/jobs/'+id,{headers:{Cookie:cookie}});job=await res.json();
    if(job.state!=='running')break;await new Promise(r=>setTimeout(r,30));
  }
  assert.equal(job.state,'complete');assert.equal(job.results.find(r=>r.name==='QA fixture').count,2);assert.equal(job.results.find(r=>r.name==='Empty fixture').skipped,true);
  assert.ok(job.directory.startsWith(path.join(root,'exports')+path.sep));
  const html=await (await fetch(base+job.url,{headers:{Cookie:cookie}})).text();
  assert.ok(html.includes('Your workspace archive.'));
  assert.ok(!html.includes('qa-only-token'));
  assert.ok(!html.includes('</script><script>window.injected'));
  const json=JSON.parse(await readFile(path.join(job.directory,job.results.find(r=>r.name==='QA fixture').filename),'utf8'));
  assert.equal(json.messages[1].tmid,'root');
  const manifest=JSON.parse(await readFile(path.join(job.directory,'manifest.json'),'utf8'));
  assert.equal(manifest.chats.length,1);
  assert.equal((await readdir(job.directory)).length,3);
  const allEmpty=await fetch(base+'/api/export',{method:'POST',headers:{Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify({ids:['qa-empty']})});
  const emptyId=(await allEmpty.json()).id;
  let emptyJob;
  for(let i=0;i<100;i++){
    emptyJob=await (await fetch(base+'/api/jobs/'+emptyId,{headers:{Cookie:cookie}})).json();
    if(emptyJob.state!=='running')break;await new Promise(r=>setTimeout(r,30));
  }
  assert.equal(emptyJob.state,'complete');assert.equal(emptyJob.results[0].skipped,true);
  assert.deepEqual((await readdir(emptyJob.directory)).sort(),['index.html','manifest.json']);
  assert.equal(JSON.parse(await readFile(path.join(emptyJob.directory,'manifest.json'),'utf8')).chats.length,0);
  assert.equal((await fetch(base+job.url)).status,401);
  console.log('Synthetic QA archive: '+path.join(job.directory,'index.html'));
  const disconnected=await fetch(base+'/api/disconnect',{method:'POST',headers:{Cookie:cookie},body:'{}'});
  assert.equal(disconnected.status,200);
  assert.equal((await fetch(base+'/api/jobs/'+id,{headers:{Cookie:cookie}})).status,401);
});