import test from 'node:test';
import assert from 'node:assert/strict';
import {Rocket,normalize,embeddedJSON,safeName} from './core.mjs';
const credentials={url:'https://chat.example.test',token:'secret-test-token',userId:'me'};
function client(handler){return new Rocket(credentials,async(url,options)=>{assert.equal(options.headers['X-Auth-Token'],credentials.token);return new Response(JSON.stringify(await handler(new URL(url))),{status:200});});}
test('pagination continues when server caps count, even without a total',async()=>{
  const rc=client(url=>{const offset=Number(url.searchParams.get('offset'));return {items:[{_id:'a'},{_id:'b'},{_id:'c'}].slice(offset,offset+1)};});
  assert.equal((await rc.pages('test','items')).length,3);
});
test('stalled pagination fails instead of silently truncating',async()=>{
  await assert.rejects(client(()=>({items:[{_id:'same'}]})).pages('test','items'),/no progress/);
});
test('threads and nested replies are recovered and deduplicated',async()=>{
  const root={_id:'root',rid:'r',ts:'2020-01-01',msg:'root',tcount:1};
  const reply={_id:'reply',rid:'r',ts:'2020-01-02',msg:'reply',tmid:'root',tcount:1};
  const sub={_id:'sub',rid:'r',ts:'2020-01-03',msg:'sub',tmid:'reply'};
  const rc=client(url=>{
    if(Number(url.searchParams.get('offset'))>0)return {messages:[]};
    return {messages:url.pathname.endsWith('history')?[root]:url.searchParams.get('tmid')==='root'?[reply]:[sub],total:1};
  });
  const data=await rc.conversation({_id:'r',t:'c'});
  assert.equal(data.messages.length,3);assert.equal(data.complete,true);assert.equal(data.messages[2].tmid,'reply');
});
test('failed threads leave an explicitly incomplete archive',async()=>{
  const rc=client(url=>{if(url.pathname.endsWith('history'))return {messages:[{_id:'root',tcount:1}],total:1};return {success:false};});
  const data=await rc.conversation({_id:'r',t:'c'});
  assert.equal(data.complete,false);assert.ok(data.warnings.length);
});
test('attachment metadata, quotes, reactions and giphy survive without file secrets',()=>{
  const data=normalize({_id:'m',msg:'hello',reactions:{':smile:':{usernames:['alice']}},file:{name:'private.pdf',type:'application/pdf',token:'no'},
    attachments:[{author_name:'A',text:'quote',message_link:'https://chat.test/msg/a'},{image_url:'https://media.giphy.com/media/abc/giphy.gif',title:'gif'}],
    custom:{authToken:'never-export',keep:true}});
  assert.equal(data.quotes[0].text,'quote');assert.equal(data.omittedAttachments[0].name,'private.pdf');assert.equal(data.giphy.length,1);
  assert.equal(data.custom.authToken,undefined);assert.equal(data.custom.keep,true);
  assert.equal(data.reactions[':smile:'].usernames[0],'alice');
  assert.ok(!JSON.stringify(data).includes('image_url'));assert.ok(!JSON.stringify(data).includes('never-export'));
});
test('embedded archive cannot escape its script element',()=>{
  const raw={msg:'</script><script>alert(1)</script>\u2028'};
  const json=embeddedJSON(raw);assert.ok(!json.includes('<'));assert.deepEqual(JSON.parse(json),raw);
});
test('discovery merges hidden subscriptions and categorizes teams and discussions',async()=>{
  const rc=client(url=>{
    const endpoint=url.pathname.split('/').pop();
    if(endpoint==='me')return {_id:'me',username:'alice'};
    if(endpoint==='subscriptions.get')return {update:[{rid:'hidden',t:'d',name:'Bob'}]};
    if(endpoint==='rooms.get')return {update:[{_id:'team',t:'c',teamId:'t1'},{_id:'discussion',t:'p',prid:'team'}]};
    if(endpoint==='teams.list')return {teams:[{_id:'t1',name:'Team one'}],total:1};
    return {[endpoint==='im.list'?'ims':endpoint==='groups.list'?'groups':'channels']:[],total:0};
  });
  const data=await rc.discover();assert.equal(data.rooms.length,3);
  assert.equal(data.rooms.find(r=>r._id==='team').category,'Team chats');
  assert.equal(data.rooms.find(r=>r._id==='discussion').category,'Discussions');
  assert.equal(data.rooms.find(r=>r._id==='hidden').category,'Direct messages');
});
test('unsafe workspace URLs are rejected and filenames are bounded',()=>{
  assert.throws(()=>new Rocket({...credentials,url:'file:///etc/passwd'}),/HTTP/);
  assert.throws(()=>new Rocket({...credentials,url:'https://user:pass@chat.test'}),/without credentials/);
  assert.ok(!safeName('../../hello').includes('/'));
});
test('invalid parent IDs recover accessible orphan replies using room-message endpoints',async t=>{
  for(const [type,prefix] of [['c','channels'],['p','groups'],['d','im']])await t.test(prefix,async()=>{
    const first={_id:'a',rid:'r',ts:'2020-01-01',tmid:'deleted-parent',msg:'first orphan'};
    const second={_id:'b',rid:'r',ts:'2020-01-02',tmid:'deleted-parent',msg:'recovered orphan'};
    const rc=client(url=>{
      if(url.pathname.endsWith('.history'))return {messages:[first],total:1};
      if(url.pathname.endsWith('/'+prefix+'.messages')){
        assert.equal(JSON.parse(url.searchParams.get('query')).tmid,'deleted-parent');
        return {messages:[first,second],total:2};
      }
      return {success:false,errorType:'error-invalid-message'};
    });
    const data=await rc.conversation({_id:'r',t:type});
    assert.equal(data.complete,true);assert.equal(data.messages.length,2);assert.deepEqual(data.warnings,[]);
    assert.equal(data.threadReport[0].fallbackUsed,true);assert.equal(data.threadReport[0].parentAvailable,false);
    assert.ok(data.notices.some(n=>n.includes('Parent message is unavailable')));
  });
});
test('reply-count mismatch triggers recovery and records stale counts without failing the chat',async()=>{
  const root={_id:'root',rid:'r',ts:'2020-01-01',tcount:5};
  const first={_id:'a',rid:'r',ts:'2020-01-02',tmid:'root'};
  const second={_id:'b',rid:'r',ts:'2020-01-03',tmid:'root'};
  const rc=client(url=>{
    if(url.pathname.endsWith('.history'))return {messages:[root,first],total:2};
    if(url.pathname.endsWith('chat.getThreadMessages'))return {messages:[first],total:1};
    return {messages:[first,second],total:2};
  });
  const data=await rc.conversation({_id:'r',t:'c'});
  assert.equal(data.complete,true);assert.deepEqual(data.warnings,[]);
  assert.equal(data.messages.length,3);assert.equal(data.threadReport[0].exportedReplyCount,2);
  assert.equal(data.threadReport[0].reportedReplyCount,5);
  assert.ok(data.notices.some(n=>n.includes('Deleted, hidden, or stale counts')));
});
test('thread recovery cannot import another room, hidden records, or post-cutoff messages',async()=>{
  const root={_id:'root',rid:'r',ts:'2020-01-01',tcount:2};
  const rc=client(url=>{
    if(url.pathname.endsWith('.history'))return {messages:[root],total:1};
    if(url.pathname.endsWith('chat.getThreadMessages'))return {success:false,errorType:'error-invalid-message'};
    return {messages:[
      {_id:'valid',rid:'r',ts:'2020-01-02',tmid:'root'},
      {_id:'foreign',rid:'another-room',ts:'2020-01-02',tmid:'root'},
      {_id:'hidden',rid:'r',ts:'2020-01-02',tmid:'root',_hidden:true},
      {_id:'future',rid:'r',ts:'2999-01-01',tmid:'root'}
    ],total:4};
  });
  const data=await rc.conversation({_id:'r',t:'c'});
  assert.deepEqual(data.messages.map(m=>m._id),['root','valid']);
});